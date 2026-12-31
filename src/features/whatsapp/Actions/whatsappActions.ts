'use server'

import { db } from '@/lib/db'
import { customersByPhone, idMatch } from '@/lib/plate-phone-search.server'
import { withAuth } from '@/lib/with-auth'
import { getFeatures, requireFeature } from '@/lib/features'
import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { demoGuard } from '@/lib/demo'
import { normalizeOrgPhone } from '@/lib/sms'
import { releaseFiles } from '@/lib/files/manager'
import {
  getWhatsappConfig,
  isWhatsappConfigured,
  isWithinServiceWindow,
  lastInboundAt,
  sendOrgWhatsapp,
  WhatsappWindowClosedError,
  type WhatsappMediaType,
} from '@/lib/whatsapp'

/**
 * Whether the workshop can write to this customer right now, and freely or
 * only through a template.
 *
 * The conversation view asks before showing a compose box, because "your
 * message will arrive as a template" is something the mechanic needs to know
 * while typing, not after sending.
 */
export async function getWhatsappWindowState(customerId: string) {
  return withAuth(
    async ({ organizationId }) => {
      const customer = await db.customer.findFirst({
        where: { id: customerId, organizationId },
        select: { phone: true },
      })
      if (!customer?.phone) {
        return {
          configured: false,
          open: false,
          hasTemplate: false,
          templateCarriesMessage: false,
          hasMediaTemplate: false,
          lastInboundAt: null,
        }
      }

      // Inbound messages are stored under the number as WhatsApp reports it,
      // so the customer's number is put in that shape before looking: one
      // saved as a local number would otherwise never match its own replies.
      const phone = (await normalizeOrgPhone(organizationId, customer.phone)) ?? customer.phone
      const [config, open, last] = await Promise.all([
        getWhatsappConfig(organizationId),
        isWithinServiceWindow(organizationId, phone),
        lastInboundAt(organizationId, phone),
      ])

      // Whether a template exists decides what the compose box may promise: a
      // closed window with no template means nothing can be sent at all, and
      // saying so before someone types is the whole point of asking.
      return {
        configured: config !== null,
        open,
        hasTemplate: config?.template != null,
        // Whether that template has room for words of the workshop's own,
        // which is where a document's link travels.
        templateCarriesMessage: config?.template?.tokens.includes('message') ?? false,
        hasMediaTemplate: config?.mediaTemplate != null,
        lastInboundAt: last,
      }
    },
    {
      requiredPermissions: [
        { action: PermissionAction.READ, subject: PermissionSubject.CUSTOMERS },
      ],
    }
  )
}

/**
 * Whether this workshop can send on WhatsApp at all.
 *
 * Asked by anything that wants to offer a "send to customer" action without
 * its own page having to know about messaging setup.
 */
export async function isWhatsappReady() {
  return withAuth(
    async ({ organizationId }) => {
      const features = await getFeatures(organizationId)
      if (!features.whatsapp) return false
      return isWhatsappConfigured(organizationId)
    },
    {
      requiredPermissions: [
        { action: PermissionAction.READ, subject: PermissionSubject.CUSTOMERS },
      ],
    }
  )
}

/**
 * Which approved templates exist.
 *
 * Asked before scheduling: a scheduled message almost always fires outside the
 * 24 hour window, so without a text template it would fail days later with
 * nobody watching.
 */
export async function getWhatsappTemplateState() {
  return withAuth(
    async ({ organizationId }) => {
      const config = await getWhatsappConfig(organizationId)
      return {
        hasTextTemplate: config?.template != null,
        hasMediaTemplate: config?.mediaTemplate != null,
      }
    },
    {
      requiredPermissions: [
        { action: PermissionAction.READ, subject: PermissionSubject.CUSTOMERS },
      ],
    }
  )
}

export interface SendWhatsappToCustomerInput {
  customerId: string
  body?: string
  /** Must be publicly reachable: the provider fetches it at send time. */
  mediaUrl?: string
  mediaType?: WhatsappMediaType
  mediaFilename?: string
  relatedEntityType?: string
  relatedEntityId?: string
}

export async function sendWhatsappToCustomer(input: SendWhatsappToCustomerInput) {
  return withAuth(
    async ({ organizationId }) => {
      demoGuard()
      await requireFeature(organizationId, 'whatsapp')

      if (!input.body && !input.mediaUrl) {
        throw new Error('Write a message or attach a photo.')
      }

      const customer = await db.customer.findFirst({
        where: { id: input.customerId, organizationId },
        select: { id: true, name: true, phone: true },
      })
      if (!customer) throw new Error('Customer not found')
      if (!customer.phone) {
        throw new Error(`${customer.name} has no phone number to reach on WhatsApp.`)
      }

      try {
        const result = await sendOrgWhatsapp(organizationId, {
          to: customer.phone,
          body: input.body,
          mediaUrl: input.mediaUrl,
          mediaType: input.mediaType,
          mediaFilename: input.mediaFilename,
          customerId: customer.id,
          relatedEntityType: input.relatedEntityType,
          relatedEntityId: input.relatedEntityId,
        })

        return {
          id: result.messageId,
          usedTemplate: result.usedTemplate,
          customerName: customer.name,
        }
      } catch (error) {
        // The window rule is a WhatsApp policy, not a fault of the workshop,
        // so it keeps its own wording rather than becoming a send failure.
        if (error instanceof WhatsappWindowClosedError) throw error
        const message = error instanceof Error ? error.message : 'Unknown error'
        throw new Error(`Could not send WhatsApp message: ${message}`)
      }
    },
    {
      requiredPermissions: [
        { action: PermissionAction.UPDATE, subject: PermissionSubject.CUSTOMERS },
      ],
      audit: ({ result }) => ({
        action: 'whatsapp.send',
        entity: 'WhatsappMessage',
        entityId: result.id,
        details: { key: 'whatsapp_send', params: { name: result.customerName } },
        metadata: { messageId: result.id, usedTemplate: result.usedTemplate },
      }),
    }
  )
}

/**
 * Customers reachable on WhatsApp, which means anyone with a phone number.
 *
 * Kept separate from the SMS search of the same shape: the two channels only
 * happen to share a requirement today, and a WhatsApp-specific one is where a
 * future opt-in flag would live.
 */
export async function searchWhatsappRecipients(search?: string, limit = 30) {
  return withAuth(
    async ({ organizationId }) => {
      const term = search?.trim()
      return db.customer.findMany({
        where: {
          organizationId,
          phone: { not: null },
          ...(term
            ? {
                OR: [
                  { name: { contains: term, mode: 'insensitive' as const } },
                  { phone: { contains: term, mode: 'insensitive' as const } },
                  ...idMatch((await customersByPhone(organizationId, term)).whole),
                  { company: { contains: term, mode: 'insensitive' as const } },
                ],
              }
            : {}),
        },
        select: { id: true, name: true, company: true, phone: true },
        orderBy: { name: 'asc' },
        take: limit,
      })
    },
    {
      requiredPermissions: [
        { action: PermissionAction.READ, subject: PermissionSubject.CUSTOMERS },
      ],
    }
  )
}

export async function getWhatsappConversation(customerId: string, limit = 100) {
  return withAuth(
    async ({ organizationId }) => {
      // The newest messages, turned round to read top to bottom.
      const messages = await db.whatsappMessage.findMany({
        where: { organizationId, customerId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit,
        select: {
          id: true,
          direction: true,
          body: true,
          mediaType: true,
          mediaFilename: true,
          mediaUrl: true,
          templateName: true,
          status: true,
          errorMessage: true,
          createdAt: true,
        },
      })
      return messages.reverse()
    },
    {
      requiredPermissions: [
        { action: PermissionAction.READ, subject: PermissionSubject.CUSTOMERS },
      ],
    }
  )
}

/**
 * The same history for a number we could not match to a customer.
 *
 * A first enquiry from a stranger is exactly the message a workshop must not
 * miss, and it arrives before anyone has had a chance to create the customer.
 * Those messages are stored against the number alone, so they are read back
 * that way too.
 */
export async function getWhatsappConversationByPhone(phone: string, limit = 100) {
  return withAuth(
    async ({ organizationId }) => {
      // The newest messages, turned round to read top to bottom.
      const messages = await db.whatsappMessage.findMany({
        where: {
          organizationId,
          customerId: null,
          OR: [{ fromNumber: phone }, { toNumber: phone }],
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit,
        select: {
          id: true,
          direction: true,
          body: true,
          mediaType: true,
          mediaFilename: true,
          mediaUrl: true,
          templateName: true,
          status: true,
          errorMessage: true,
          createdAt: true,
        },
      })
      return messages.reverse()
    },
    {
      requiredPermissions: [
        { action: PermissionAction.READ, subject: PermissionSubject.CUSTOMERS },
      ],
    }
  )
}

/**
 * Conversations with something in them, most recent first.
 *
 * Messages from a number we could not match to a customer are grouped by that
 * number instead, so a first-time enquiry is not invisible.
 */
export async function getRecentWhatsappThreads(limit = 30) {
  return withAuth(
    async ({ organizationId }) => {
      const messages = await db.whatsappMessage.findMany({
        where: { organizationId },
        orderBy: { createdAt: 'desc' },
        take: 500,
        select: {
          id: true,
          direction: true,
          body: true,
          mediaType: true,
          status: true,
          createdAt: true,
          fromNumber: true,
          toNumber: true,
          customerId: true,
          customer: { select: { id: true, name: true } },
        },
      })

      const threads = new Map<
        string,
        {
          key: string
          customerId: string | null
          name: string
          phone: string
          lastMessage: string
          lastDirection: string
          lastAt: Date
          unread: boolean
        }
      >()

      for (const message of messages) {
        const phone = message.direction === 'inbound' ? message.fromNumber : message.toNumber
        const key = message.customerId ?? phone
        if (threads.has(key)) continue

        threads.set(key, {
          key,
          customerId: message.customerId,
          name: message.customer?.name ?? phone,
          phone,
          lastMessage: message.body ?? (message.mediaType ? `[${message.mediaType}]` : ''),
          lastDirection: message.direction,
          lastAt: message.createdAt,
          unread: message.direction === 'inbound',
        })
      }

      return Array.from(threads.values()).slice(0, limit)
    },
    {
      requiredPermissions: [
        { action: PermissionAction.READ, subject: PermissionSubject.CUSTOMERS },
      ],
    }
  )
}

/** Clears our copy of a whole conversation; the customer keeps theirs. */
export async function deleteWhatsappConversation(customerId: string) {
  return withAuth(
    async ({ organizationId }) => {
      demoGuard()
      const where = { organizationId, customerId }
      const media = await db.whatsappMessage.findMany({ where, select: { mediaUrl: true } })
      const { count } = await db.whatsappMessage.deleteMany({ where })
      // Pictures sent from here, unless they are a job's photos still in use.
      await releaseFiles(
        media.map((m) => m.mediaUrl),
        { organizationId, reason: 'WhatsApp conversation deleted' }
      )
      return { deleted: count }
    },
    {
      requiredPermissions: [
        { action: PermissionAction.DELETE, subject: PermissionSubject.CUSTOMERS },
      ],
    }
  )
}

/**
 * The same, for a conversation held under a bare number.
 *
 * Test sends and first enquiries arrive without a customer, and a thread that
 * cannot be tidied away is one that stays in the way forever.
 */
export async function deleteWhatsappConversationByPhone(phone: string) {
  return withAuth(
    async ({ organizationId }) => {
      demoGuard()
      const where = {
        organizationId,
        customerId: null,
        OR: [{ fromNumber: phone }, { toNumber: phone }],
      }
      const media = await db.whatsappMessage.findMany({ where, select: { mediaUrl: true } })
      const { count } = await db.whatsappMessage.deleteMany({ where })
      await releaseFiles(
        media.map((m) => m.mediaUrl),
        { organizationId, reason: 'WhatsApp conversation deleted' }
      )
      return { deleted: count }
    },
    {
      requiredPermissions: [
        { action: PermissionAction.DELETE, subject: PermissionSubject.CUSTOMERS },
      ],
    }
  )
}

export async function deleteWhatsappMessage(messageId: string) {
  return withAuth(
    async ({ organizationId }) => {
      demoGuard()
      const message = await db.whatsappMessage.findFirst({
        where: { id: messageId, organizationId },
        select: { id: true, mediaUrl: true },
      })
      if (!message) throw new Error('Message not found')

      // Deleting here only clears our copy: WhatsApp itself keeps what was
      // already delivered to the customer's phone.
      await db.whatsappMessage.delete({ where: { id: message.id } })
      await releaseFiles([message.mediaUrl], { organizationId, reason: 'WhatsApp message deleted' })
      return { deleted: true }
    },
    {
      requiredPermissions: [
        { action: PermissionAction.DELETE, subject: PermissionSubject.CUSTOMERS },
      ],
    }
  )
}
