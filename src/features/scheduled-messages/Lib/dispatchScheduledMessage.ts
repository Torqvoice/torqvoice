import { sendTemplatedMail } from '@/features/email/Lib/sendTemplatedMail'
import { db } from '@/lib/db'
import { notify } from '@/lib/notify'
import { sendOrgSms, getOrgSmsPhoneNumber, normalizeOrgPhone } from '@/lib/sms'
import { sendTelegramMessage } from '@/lib/telegram'
import { sendOrgWhatsapp } from '@/lib/whatsapp'
import { shiftWorkshopTime } from '@/lib/workshop-datetime'
import type { MessageFrequency } from '../Schema/scheduledMessageSchema'

/** Everything a send needs, whether it comes from the cron or a manual push. */
export type DispatchableMessage = {
  id: string
  channel: string
  subject: string | null
  body: string
  recipient: string | null
  organizationId: string
  customerId: string | null
  vehicleId: string | null
}

/**
 * Send one scheduled message through its channel.
 *
 * Throws on anything that stops delivery, so the caller can record the reason
 * against the row. Outbound SMS and Telegram are logged to the same tables the
 * manual send paths write, which is what makes them show up in the customer's
 * conversation afterwards.
 */
export async function dispatchScheduledMessage(message: DispatchableMessage): Promise<void> {
  const { organizationId } = message

  const customer = message.customerId
    ? await db.customer.findFirst({
        where: { id: message.customerId, organizationId },
        select: { id: true, name: true, email: true, phone: true, telegramChatId: true },
      })
    : null

  switch (message.channel) {
    case 'email': {
      const to = message.recipient?.trim() || customer?.email
      if (!to) throw new Error('No email address for this message')
      // A blank subject falls through to the template's own
      await sendTemplatedMail(organizationId, {
        kind: 'message',
        to,
        subject: message.subject?.trim() || undefined,
        context: { message: message.body, customerName: customer?.name },
        // Kept for context, not listed: a reminder campaign mails many
        // customers at once, and the inbox should show the ones who answer.
        thread: {
          customerId: customer?.id,
          kind: 'document',
          relatedEntityType: 'ScheduledMessage',
          relatedEntityId: message.id,
        },
      })
      return
    }

    case 'sms': {
      const rawTo = message.recipient?.trim() || customer?.phone
      if (!rawTo) throw new Error('No phone number for this message')

      const to = await normalizeOrgPhone(organizationId, rawTo)
      if (!to) throw new Error('Phone number is not in a format we can dial')

      const fromNumber = await getOrgSmsPhoneNumber(organizationId)
      if (!fromNumber) throw new Error('SMS phone number is not configured')

      // Logged before the send, so a provider failure still leaves a trace in
      // the customer's thread rather than vanishing
      const logged = await db.smsMessage.create({
        data: {
          direction: 'outbound',
          fromNumber,
          toNumber: to,
          body: message.body,
          status: 'queued',
          organizationId,
          customerId: customer?.id ?? null,
          relatedEntityType: 'ScheduledMessage',
          relatedEntityId: message.id,
        },
      })

      try {
        const result = await sendOrgSms(organizationId, { to, body: message.body })
        await db.smsMessage.update({
          where: { id: logged.id },
          data: { status: 'sent', providerMsgId: result?.providerMsgId ?? null },
        })
      } catch (error) {
        // The plan saying no: nothing was attempted, so no failed text is
        // left in the customer's thread. The reminder itself keeps the reason.
        if (error instanceof Error && error.name === 'FeatureGatedError') {
          await db.smsMessage.delete({ where: { id: logged.id } }).catch(() => null)
          throw error
        }
        const errorMessage = error instanceof Error ? error.message : 'Unknown error'
        await db.smsMessage.update({
          where: { id: logged.id },
          data: { status: 'failed', errorMessage },
        })
        throw error
      }
      return
    }

    case 'whatsapp': {
      const number = message.recipient?.trim() || customer?.phone
      if (!number) throw new Error('No WhatsApp number for this message')

      // Unlike the other channels there is no row to write here first:
      // sendOrgWhatsapp records the attempt either way, and decides on its own
      // whether the 24 hour window allows free text or forces a template.
      await sendOrgWhatsapp(organizationId, {
        to: number,
        body: message.body,
        customerId: customer?.id,
        vehicleId: message.vehicleId ?? undefined,
        relatedEntityType: 'ScheduledMessage',
        relatedEntityId: message.id,
      })
      return
    }

    case 'telegram': {
      const chatId = message.recipient?.trim() || customer?.telegramChatId
      if (!chatId) throw new Error('No Telegram chat linked for this message')

      const logged = await db.telegramMessage.create({
        data: {
          direction: 'outbound',
          chatId,
          body: message.body,
          status: 'queued',
          organizationId,
          customerId: customer?.id ?? null,
          relatedEntityType: 'ScheduledMessage',
          relatedEntityId: message.id,
        },
      })

      try {
        const result = await sendTelegramMessage(organizationId, {
          chatId,
          text: message.body,
        })
        await db.telegramMessage.update({
          where: { id: logged.id },
          data: { status: 'sent', telegramMessageId: String(result.messageId) },
        })
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : 'Unknown error'
        await db.telegramMessage.update({
          where: { id: logged.id },
          data: { status: 'failed', errorMessage },
        })
        throw error
      }
      return
    }

    case 'in_app': {
      // The workshop's own bell, not the customer's inbox
      await notify({
        type: 'scheduled_message',
        title: message.subject?.trim() || message.body.slice(0, 80),
        message: message.body,
        entityType: 'ScheduledMessage',
        entityId: message.id,
        entityUrl: message.customerId
          ? `/customers/${message.customerId}`
          : '/messages?tab=scheduled',
        organizationId,
      })
      return
    }

    default:
      throw new Error(`Unknown message channel: ${message.channel}`)
  }
}

/**
 * When a repeating message goes out next, or null when it is done.
 * Keeps the wall-clock time of day on the workshop's clock, so a daily
 * 18:00 stays 18:00 across a DST change, and stops once past `endDate`.
 */
export function nextSendAt(
  current: Date,
  frequency: MessageFrequency | string,
  endDate: Date | null,
  timeZone: string
): Date | null {
  let next: Date
  switch (frequency) {
    case 'daily':
      next = shiftWorkshopTime(current, { days: 1 }, timeZone)
      break
    case 'weekly':
      next = shiftWorkshopTime(current, { days: 7 }, timeZone)
      break
    case 'biweekly':
      next = shiftWorkshopTime(current, { days: 14 }, timeZone)
      break
    case 'monthly':
      next = shiftWorkshopTime(current, { months: 1 }, timeZone)
      break
    case 'yearly':
      next = shiftWorkshopTime(current, { years: 1 }, timeZone)
      break
    default:
      return null // "once"
  }
  if (endDate && next > endDate) return null
  return next
}
