'use server'

import { revalidatePath } from 'next/cache'
import { getTranslations } from 'next-intl/server'
import { db } from '@/lib/db'
import { withAuth } from '@/lib/with-auth'
import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { roundAsPrinted, roundMoney } from '@/lib/money'
import { workshopTimeZone } from '@/lib/workshop-timezone'
import { toSafeWorkshopDate } from '@/lib/workshop-datetime'
import { workshopCurrencySettings, workshopMoneyFormatter } from '@/lib/workshop-currency'
import { assertInvoiceEditable } from '@/lib/document-lock.server'
import { issueInvoice } from '@/features/invoices/Lib/issueInvoice'
import { serviceRecordLineSums } from '@/features/vehicles/Lib/lineSums'
import { isCancelled } from '@/features/work-order-statuses/Lib/stages'
import { CancelledInvoiceError } from '@/features/invoices/Lib/cancelInvoice'
import { acceptLessSchema } from '../Schema/paymentSchema'
import { acceptLessTotals } from '../Lib/acceptLess'
import { notifyIntegrations } from '@/features/integrations/Lib/events'

/**
 * Settles an invoice for less than it says: the customer was invoiced 1800
 * and the workshop agreed to take 1700.
 *
 * The difference becomes a fixed discount on the job (see acceptLessTotals),
 * so the invoice's total is the amount accepted and its tax is worked out on
 * that, in either tax mode. Whatever of it has not been paid yet is recorded
 * as a payment, so the invoice is then paid in full. The discount is part of
 * what a locked invoice freezes, so a locked one is refused like any other
 * edit to it.
 */
export async function acceptLessPayment(input: unknown) {
  return withAuth(
    async ({ organizationId }) => {
      const data = acceptLessSchema.parse(input)

      const record = await db.serviceRecord.findFirst({
        where: { id: data.serviceRecordId, organizationId },
        select: { id: true, vehicleId: true, status: true, invoiceNumber: true, title: true },
      })
      if (!record) throw new Error('Service record not found')
      if (isCancelled(record.status)) throw new CancelledInvoiceError()
      await assertInvoiceEditable(record.id, organizationId)

      const date =
        toSafeWorkshopDate(data.date, await workshopTimeZone(organizationId)) ?? new Date()
      const accepted = roundMoney(data.amount)

      // Under the job's row lock, as createPayment reads it, so a payment
      // taken at the same moment is counted before the new total is set.
      const outcome = await db.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<
          {
            status: string
            totalAmount: number
            taxRate: number
            taxInclusive: boolean
            taxComponents: unknown
            discountAmount: number
          }[]
        >`
          SELECT "status", "totalAmount", "taxRate", "taxInclusive", "taxComponents", "discountAmount"
          FROM "public"."service_records"
          WHERE "id" = ${record.id} AND "organizationId" = ${organizationId}
          FOR UPDATE`
        const job = locked[0]
        if (!job) throw new Error('Service record not found')
        // Asked again now the row is held: a cancel, a send or an unlock that
        // landed since the check above decides, not the state before it.
        if (isCancelled(job.status)) throw new CancelledInvoiceError()
        await assertInvoiceEditable(record.id, organizationId)
        const paidSum = await tx.payment.aggregate({
          where: { serviceRecordId: record.id },
          _sum: { amount: true },
        })
        const paid = roundMoney(paidSum._sum.amount ?? 0)
        const total = roundAsPrinted(job.totalAmount)

        if (accepted >= total) return { refused: 'notLess' as const, total, paid }
        if (accepted < paid) return { refused: 'belowPaid' as const, total, paid }

        const sums = await serviceRecordLineSums(tx, record.id)
        const found = acceptLessTotals({
          subtotal: sums.subtotal,
          taxableSubtotal: sums.taxableSubtotal,
          taxRate: job.taxRate,
          taxInclusive: job.taxInclusive,
          taxComponents: job.taxComponents,
          accepted,
        })
        if (!found) return { refused: 'notLess' as const, total, paid }
        // An amount the tax rounding skips over is refused, never settled for
        // a cent off what the customer paid; the nearest amounts are offered.
        if ('unreachable' in found) {
          return { refused: 'unreachable' as const, total, paid, nearest: found.unreachable }
        }

        await tx.serviceRecord.update({
          where: { id: record.id },
          data: {
            subtotal: sums.subtotal,
            discountType: 'fixed',
            discountValue: found.totals.discountAmount,
            discountAmount: found.totals.discountAmount,
            taxAmount: found.totals.taxAmount,
            totalAmount: found.totals.totalAmount,
            taxComponents: found.totals.taxComponents,
            taxableSubtotal: found.totals.taxableSubtotal,
          },
        })

        const remaining = roundMoney(found.totals.totalAmount - paid)
        const payment =
          remaining > 0
            ? await tx.payment.create({
                data: {
                  serviceRecordId: record.id,
                  amount: remaining,
                  date,
                  method: data.method,
                  note: data.note || null,
                },
              })
            : null
        return {
          refused: null,
          payment,
          previousTotal: total,
          totalAmount: found.totals.totalAmount,
          writtenOff: roundMoney(total - found.totals.totalAmount),
        }
      })

      if (outcome.refused) {
        const t = await getTranslations('service.payments.acceptLess')
        const format = await workshopMoneyFormatter(organizationId)
        if (outcome.refused === 'unreachable' && outcome.nearest) {
          throw new Error(
            t('unreachable', {
              amount: format(accepted),
              below: format(outcome.nearest.below),
              above: format(outcome.nearest.above),
            })
          )
        }
        throw new Error(
          outcome.refused === 'belowPaid'
            ? t('belowPaid', { amount: format(outcome.paid) })
            : t('notLess', { amount: format(outcome.total) })
        )
      }

      // Money against it makes the invoice the customer's document.
      await issueInvoice(record.id, organizationId, 'paid')
      // Accounting connectors listen for a changed invoice and a new payment,
      // not for this action: an invoice already issued is not captured again
      // above, and the ledger would miss both the discount and the money.
      // Jobs are keyed by entity, so one also queued by issueInvoice is not
      // queued twice.
      await notifyIntegrations({
        event: 'service.update',
        organizationId,
        entity: 'ServiceRecord',
        entityId: record.id,
      }).catch((err) => console.error('[integrations] accept less notify failed:', err))
      if (outcome.payment) {
        await notifyIntegrations({
          event: 'payment.create',
          organizationId,
          entity: 'Payment',
          entityId: outcome.payment.id,
        }).catch((err) => console.error('[integrations] accept less notify failed:', err))
      }

      revalidatePath(
        record.vehicleId
          ? `/vehicles/${record.vehicleId}/service/${record.id}`
          : `/sales/${record.id}`
      )
      const { currencyCode } = await workshopCurrencySettings(organizationId)
      return {
        serviceRecordId: record.id,
        paymentId: outcome.payment?.id ?? null,
        amount: outcome.payment?.amount ?? 0,
        previousTotal: outcome.previousTotal,
        totalAmount: outcome.totalAmount,
        writtenOff: outcome.writtenOff,
        jobRef: record.invoiceNumber || record.title || record.id,
        currencyCode,
      }
    },
    {
      // More than recording a payment (createPayment): it writes off part of
      // the invoice, so it takes the billing right as well as the job's.
      requiredPermissions: [
        { action: PermissionAction.CREATE, subject: PermissionSubject.BILLING },
        { action: PermissionAction.UPDATE, subject: PermissionSubject.SERVICES },
      ],
      audit: ({ result }) => ({
        action: 'payment.accept_less',
        entity: 'ServiceRecord',
        entityId: result.serviceRecordId,
        details: {
          key: 'payment_accept_less',
          // An amount stored with its currency reads as money (summaryParams).
          params: { amount: result.totalAmount, currency: result.currencyCode, ref: result.jobRef },
        },
        metadata: {
          serviceRecordId: result.serviceRecordId,
          paymentId: result.paymentId,
          amount: result.amount,
          previousTotal: result.previousTotal,
          totalAmount: result.totalAmount,
          writtenOff: result.writtenOff,
        },
      }),
    }
  )
}
