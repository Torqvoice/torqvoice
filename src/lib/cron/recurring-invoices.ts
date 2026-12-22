import { CronJob } from 'cron'
import type { Prisma } from '@/generated/prisma/client'
import { db } from '@/lib/db'
import { clearNextNumberSetting, JOB_NUMBER_SETTING_KEYS, takeJobNumber } from '@/lib/job-number'
import { documentTotals } from '@/features/settings/Lib/workshopTax'
import { loadTaxApplies } from '@/features/settings/Lib/loadTaxApplies'
import { laborTaxable, recurringTaxableSubtotal, type TaxApplies } from '@/lib/taxable-lines'
import { lineTotal } from '@/features/inventory/Lib/partPricing'
import { shiftWorkshopTime } from '@/lib/workshop-datetime'
import { workshopTimeZone } from '@/lib/workshop-timezone'
import { isRestoring } from '@/lib/backup/freeze'
import { createLogger } from '@/lib/logger'
import { createTickSummary } from './tick-summary'

const log = createLogger('cron')

export { recurringTaxableSubtotal }

/** One period on from `current`, at the same time on the workshop's clock. */
export function calculateNextRunDate(current: Date, frequency: string, timeZone: string): Date {
  switch (frequency) {
    case 'weekly':
      return shiftWorkshopTime(current, { days: 7 }, timeZone)
    case 'biweekly':
      return shiftWorkshopTime(current, { days: 14 }, timeZone)
    case 'monthly':
      return shiftWorkshopTime(current, { months: 1 }, timeZone)
    case 'quarterly':
      return shiftWorkshopTime(current, { months: 3 }, timeZone)
    case 'yearly':
      return shiftWorkshopTime(current, { years: 1 }, timeZone)
    default:
      return current
  }
}

/** What a template needs loaded for `billRecurringInvoice`. */
export type RecurringTemplate = Prisma.RecurringInvoiceGetPayload<{
  include: { templateParts: true; templateLabor: true }
}>

/**
 * Bills the period a template is due for: writes the job and moves the
 * template on to its next period. For the hourly run and for "Process now".
 *
 * Null when there was nothing left to bill: another run got to this period
 * first, or the template was paused meanwhile.
 */
export async function billRecurringInvoice(
  ri: RecurringTemplate,
  {
    organizationId,
    timeZone,
    taxApplies,
    now,
  }: { organizationId: string; timeZone: string; taxApplies: TaxApplies; now: Date }
): Promise<{ id: string } | null> {
  const settings = await db.appSetting.findMany({
    where: { organizationId, key: { in: [...JOB_NUMBER_SETTING_KEYS] } },
  })

  const partsSubtotal = ri.templateParts.reduce((s, p) => s + p.quantity * p.unitPrice, 0)
  const laborSubtotal = ri.templateLabor.reduce((s, l) => s + l.hours * l.rate, 0)
  const subtotal = ri.cost + partsSubtotal + laborSubtotal
  // A template's lines carry no tax choice of their own, so each
  // invoice it generates follows the workshop's rule on the day.
  const { taxAmount, totalAmount, taxComponents, taxableSubtotal } = documentTotals({
    subtotal,
    discountAmount: 0,
    taxRate: ri.taxRate,
    taxInclusive: ri.taxInclusive,
    taxComponents: ri.taxComponents,
    taxableSubtotal: recurringTaxableSubtotal(ri, taxApplies),
  })

  return db.$transaction(async (tx) => {
    // Moving the template on is what claims the period: a run that overlaps
    // this one waits here, then finds nothing left to claim. In the job's own
    // transaction, so a job that cannot be written leaves the period due.
    const period = { id: ri.id, nextRunDate: ri.nextRunDate, isActive: true }
    const nextRunDate = calculateNextRunDate(ri.nextRunDate, ri.frequency, timeZone)
    const shouldDeactivate = ri.endDate && nextRunDate > ri.endDate
    const claimed = await tx.recurringInvoice.updateMany({
      where: period,
      data: {
        lastRunAt: now,
        runCount: { increment: 1 },
        nextRunDate,
        ...(shouldDeactivate && { isActive: false }),
      },
    })
    if (claimed.count === 0) return null

    // The next number in the workshop's format; see src/lib/job-number.ts.
    const { invoiceNumber, usesNextNumberSetting } = await takeJobNumber(tx, {
      organizationId,
      settings: Object.fromEntries(settings.map((s) => [s.key, s.value])),
      timeZone,
    })
    const created = await tx.serviceRecord.create({
      data: {
        organizationId,
        title: ri.title,
        description: ri.description,
        type: ri.type,
        status: 'completed',
        cost: ri.cost,
        serviceDate: now,
        startDateTime: now,
        invoiceNotes: ri.invoiceNotes,
        subtotal,
        taxRate: ri.taxRate,
        taxInclusive: ri.taxInclusive,
        taxComponents,
        taxableSubtotal,
        taxAmount,
        totalAmount,
        invoiceNumber,
        vehicleId: ri.vehicleId,
        partItems: {
          create: ri.templateParts.map((p) => ({
            name: p.name,
            partNumber: p.partNumber,
            quantity: p.quantity,
            unitPrice: p.unitPrice,
            total: lineTotal(p.quantity, p.unitPrice),
            taxable: taxApplies.parts,
          })),
        },
        laborItems: {
          create: [
            // The base cost is a line like the rest. Without one it was only in
            // the total, and gone from it the first time the job was edited.
            // Always taxed, as recurringTaxableSubtotal counts it.
            ...(ri.cost > 0
              ? [
                  {
                    description: ri.title,
                    hours: 1,
                    rate: ri.cost,
                    total: ri.cost,
                    pricingType: 'service',
                    taxable: true,
                  },
                ]
              : []),
            ...ri.templateLabor.map((l) => ({
              description: l.description,
              hours: l.hours,
              rate: l.rate,
              total: l.hours * l.rate,
              // The kind goes with the line, so a shop fee stays a shop fee
              // and is taxed as one.
              pricingType: l.pricingType || 'hourly',
              taxable: laborTaxable(l, taxApplies),
            })),
          ],
        },
      },
      select: { id: true },
    })
    // Spent only once the job is written, in the same transaction.
    if (usesNextNumberSetting) await clearNextNumberSetting(organizationId, tx)
    return created
  })
}

/** Generates invoices from recurring templates every hour */
export function processRecurringInvoices() {
  const summary = createTickSummary('Recurring invoices processed')
  const job = new CronJob('0 * * * *', async () => {
    try {
      const now = new Date()

      const dueInvoices = await db.recurringInvoice.findMany({
        where: { isActive: true, nextRunDate: { lte: now } },
        include: {
          templateParts: true,
          templateLabor: true,
          vehicle: { select: { organizationId: true } },
        },
      })

      let processed = 0
      // One settings read per workshop, however many of its invoices are due
      const zones = new Map<string, string>()
      const applies = new Map<string, TaxApplies>()

      for (const ri of dueInvoices) {
        const organizationId = ri.vehicle.organizationId
        if (!organizationId) continue
        // Left due while the workshop is being restored; the next hourly run picks it up.
        if (isRestoring(organizationId)) continue

        try {
          let timeZone = zones.get(organizationId)
          if (!timeZone) {
            timeZone = await workshopTimeZone(organizationId)
            zones.set(organizationId, timeZone)
          }
          let taxApplies = applies.get(organizationId)
          if (!taxApplies) {
            taxApplies = await loadTaxApplies(organizationId)
            applies.set(organizationId, taxApplies)
          }

          const billed = await billRecurringInvoice(ri, {
            organizationId,
            timeZone,
            taxApplies,
            now,
          })
          if (billed) processed++
        } catch (error) {
          log.error('Recurring invoice failed', {
            organizationId: ri.vehicle.organizationId,
            recurringInvoiceId: ri.id,
            err: error,
          })
        }
      }

      summary.add(processed)
    } catch (error) {
      log.error('Recurring invoice processing failed', { err: error })
    }
  })

  job.start()
}
