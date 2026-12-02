'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import type { AuditEvent } from '@/lib/audit'
import { db } from '@/lib/db'
import { demoGuard } from '@/lib/demo'
import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { withAuth } from '@/lib/with-auth'
import { assertInvoiceHasRequiredReference } from '@/features/customer-reference/Lib/invoiceGuard.server'
import { assertRequiredMetersRead } from '@/features/meters/Lib/requiredMeters.server'
import {
  attachPdfDefault,
  type BuyerStatus,
  customerPeppolStatus,
  findEInvoiceConnection,
  loadEInvoiceSetup,
  resendStored,
  type SentEInvoice,
  sendInvoiceAsEInvoice,
  settleInterruptedSends,
} from '../Lib/einvoice.server'
import { setupProblems } from '../Lib/setup'
import { OUT_STATUSES } from '../Lib/status'
import { type EInvoiceInput, EInvoiceProblem, type EInvoiceProblemCode } from '../Lib/types'

/**
 * The e-invoice row of the Send dialog, the status line on a job, and the
 * lookup on a customer. Refusals come back as a code the screen words; a
 * send the access point refused comes back as a failed send with its words.
 */

export type EInvoiceChannel =
  | { state: 'off' }
  | { state: 'setup'; problem: EInvoiceProblemCode }
  | { state: 'noAccessPoint' }
  | { state: 'noCustomer' }
  | { state: 'noOrgNumber'; buyerName: string }
  | { state: 'notRegistered'; buyerName: string; peppolId: string }
  | { state: 'unavailable'; buyerName: string; peppolId: string }
  | { state: 'sent'; buyerName: string; peppolId: string; status: string; at: string }
  | {
      state: 'ready'
      buyerName: string
      peppolId: string
      reference: string
      attachPdf: boolean
    }

const recordIdSchema = z.string().min(1)

/** Who the job's invoice goes to, as the dialog names them. */
async function jobBuyer(organizationId: string, recordId: string) {
  const record = await db.serviceRecord.findFirst({
    where: { id: recordId, organizationId },
    select: {
      customerReference: true,
      customer: { select: { id: true, name: true, company: true } },
      vehicle: { select: { customer: { select: { id: true, name: true, company: true } } } },
    },
  })
  if (!record) return null
  const customer = record.customer ?? record.vehicle?.customer ?? null
  return {
    reference: record.customerReference ?? '',
    customer: customer ? { id: customer.id, name: customer.company || customer.name } : null,
  }
}

export async function getEInvoiceChannel(recordId: string) {
  return withAuth(
    async ({ organizationId }): Promise<EInvoiceChannel> => {
      const id = recordIdSchema.parse(recordId)
      const setup = await loadEInvoiceSetup(organizationId)
      if (!setup.enabled) return { state: 'off' }
      const problem = setupProblems(setup)[0]
      if (problem) return { state: 'setup', problem }
      const connection = await findEInvoiceConnection(organizationId)
      if (!connection) return { state: 'noAccessPoint' }

      const job = await jobBuyer(organizationId, id)
      if (!job?.customer) return { state: 'noCustomer' }
      const buyerName = job.customer.name

      await settleInterruptedSends(organizationId, id)
      const sent = await db.eInvoice.findFirst({
        where: {
          organizationId,
          serviceRecordId: id,
          kind: 'invoice',
          status: { in: OUT_STATUSES },
        },
        orderBy: { createdAt: 'desc' },
        select: { buyerPeppolId: true, status: true, deliveredAt: true, createdAt: true },
      })
      if (sent) {
        return {
          state: 'sent',
          buyerName,
          peppolId: sent.buyerPeppolId,
          status: sent.status,
          at: (sent.deliveredAt ?? sent.createdAt).toISOString(),
        }
      }

      const buyer: BuyerStatus = await customerPeppolStatus(organizationId, job.customer.id, {
        workshopCountry: setup.countryCode,
      })
      if (buyer.state === 'noOrgNumber') return { state: 'noOrgNumber', buyerName }
      if (buyer.state === 'notRegistered')
        return { state: 'notRegistered', buyerName, peppolId: buyer.peppolId }
      if (buyer.state === 'unavailable')
        return { state: 'unavailable', buyerName, peppolId: buyer.peppolId }
      return {
        state: 'ready',
        buyerName,
        peppolId: buyer.peppolId,
        reference: job.reference,
        attachPdf: await attachPdfDefault(connection.id),
      }
    },
    {
      requiredPermissions: [{ action: PermissionAction.READ, subject: PermissionSubject.SERVICES }],
    }
  )
}

const sendSchema = z.object({
  recordId: z.string().min(1),
  buyerReference: z.string().trim().min(1).max(200),
  attachPdf: z.boolean(),
})

export type SendEInvoiceResult =
  | ({ outcome: 'sent' } & SentEInvoice)
  | { outcome: 'refused'; problem: EInvoiceProblemCode }

export async function sendEInvoice(input: z.input<typeof sendSchema>) {
  return withAuth(
    async ({ organizationId, userId }): Promise<SendEInvoiceResult> => {
      demoGuard()
      const parsed = sendSchema.parse(input)
      // The same holds as for every other way an invoice goes out.
      await assertInvoiceHasRequiredReference(organizationId, parsed.recordId)
      await assertRequiredMetersRead(organizationId, parsed.recordId, 'send')
      try {
        const sent = await sendInvoiceAsEInvoice(organizationId, userId, parsed.recordId, {
          buyerReference: parsed.buyerReference,
          attachPdf: parsed.attachPdf,
        })
        revalidatePath('/vehicles', 'layout')
        revalidatePath('/sales', 'layout')
        return { outcome: 'sent', ...sent }
      } catch (error) {
        if (error instanceof EInvoiceProblem) return { outcome: 'refused', problem: error.code }
        throw error
      }
    },
    {
      requiredPermissions: [
        { action: PermissionAction.UPDATE, subject: PermissionSubject.SERVICES },
        { action: PermissionAction.UPDATE, subject: PermissionSubject.CUSTOMERS },
      ],
      audit: ({ result }): AuditEvent | null =>
        result.outcome === 'sent'
          ? {
              action: 'invoice.einvoice_send',
              entity: 'EInvoice',
              entityId: result.id,
              details: { key: 'einvoice_send', params: {} },
              metadata: { status: result.status, detail: result.detail },
            }
          : null,
    }
  )
}

export type JobEInvoice = {
  id: string
  kind: 'invoice' | 'creditNote'
  number: string
  /** queued shows as sending: the call is under way. */
  status: 'sending' | 'delivered' | 'failed' | 'uncertain'
  detail: string | null
  buyerPeppolId: string
  buyerName: string
  /** What it states as the total, with VAT, and in which currency. */
  amount: number
  currency: string
  at: string
}

/** Every e-invoice of a job, newest first, for the status line on its page. */
export async function getJobEInvoices(recordId: string) {
  return withAuth(
    async ({ organizationId }): Promise<JobEInvoice[]> => {
      await settleInterruptedSends(organizationId, recordIdSchema.parse(recordId))
      const rows = await db.eInvoice.findMany({
        where: { organizationId, serviceRecordId: recordIdSchema.parse(recordId) },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          kind: true,
          number: true,
          status: true,
          statusDetail: true,
          buyerPeppolId: true,
          deliveredAt: true,
          updatedAt: true,
          input: true,
        },
      })
      return rows.map((r) => {
        const input = r.input as unknown as EInvoiceInput
        return {
          id: r.id,
          kind: r.kind === 'creditNote' ? 'creditNote' : 'invoice',
          number: r.number,
          status:
            r.status === 'delivered' || r.status === 'failed' || r.status === 'uncertain'
              ? r.status
              : 'sending',
          detail: r.statusDetail,
          buyerPeppolId: r.buyerPeppolId,
          buyerName: input?.buyer?.name ?? '',
          amount: input?.totals?.taxInclusive ?? 0,
          currency: input?.currency ?? '',
          at: (r.deliveredAt ?? r.updatedAt).toISOString(),
        } satisfies JobEInvoice
      })
    },
    {
      requiredPermissions: [{ action: PermissionAction.READ, subject: PermissionSubject.SERVICES }],
    }
  )
}

/**
 * Sends a stored e-invoice again, exactly as it was: a credit note that did
 * not go, or an invoice whose send is uncertain. The screen asks first,
 * since the access point does not drop a second copy.
 */
export async function resendEInvoice(eInvoiceId: string) {
  return withAuth(
    async ({ organizationId }) => {
      demoGuard()
      try {
        const sent = await resendStored(organizationId, z.string().min(1).parse(eInvoiceId))
        revalidatePath('/vehicles', 'layout')
        revalidatePath('/sales', 'layout')
        return sent ? { outcome: 'sent' as const, ...sent } : null
      } catch (error) {
        if (error instanceof EInvoiceProblem)
          return { outcome: 'refused' as const, problem: error.code }
        throw error
      }
    },
    {
      requiredPermissions: [
        { action: PermissionAction.UPDATE, subject: PermissionSubject.SERVICES },
        { action: PermissionAction.UPDATE, subject: PermissionSubject.CUSTOMERS },
      ],
      audit: ({ result }): AuditEvent | null =>
        result?.outcome === 'sent'
          ? {
              action: 'invoice.einvoice_send',
              entity: 'EInvoice',
              entityId: result.id,
              details: { key: 'einvoice_resend', params: {} },
            }
          : null,
    }
  )
}

/** Whether a customer takes e-invoices, for their page and form. `force` asks again now. */
export async function checkCustomerEInvoice(customerId: string, force = false) {
  return withAuth(
    async ({ organizationId }): Promise<BuyerStatus | { state: 'off' }> => {
      const setup = await loadEInvoiceSetup(organizationId)
      if (!setup.enabled) return { state: 'off' }
      return customerPeppolStatus(organizationId, z.string().min(1).parse(customerId), {
        force,
        workshopCountry: setup.countryCode,
      })
    },
    {
      requiredPermissions: [
        { action: PermissionAction.READ, subject: PermissionSubject.CUSTOMERS },
      ],
    }
  )
}
