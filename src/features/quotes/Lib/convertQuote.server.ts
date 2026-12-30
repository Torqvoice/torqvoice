import 'server-only'

import { equipmentEnabled } from '@/features/equipment/Lib/equipmentGate.server'
import { copyQuoteEquipmentToJob } from '@/features/equipment/Lib/equipmentWorkOn.server'
import { isCustomerReferenceEnabled } from '@/features/customer-reference/Lib/referenceSetting'
import { assertInvoiceEditable } from '@/lib/document-lock.server'
import { OPEN_SERVICE_STATUSES } from '@/lib/service-record'
import { discountAmountFor } from '@/lib/tax'
import { db, type TxClient } from '@/lib/db'
import { Prisma } from '@/generated/prisma/client'
import { taxComponentsForCopy } from '@/features/settings/Lib/workshopTax'
import { loadTaxApplies } from '@/features/settings/Lib/loadTaxApplies'
import {
  isShopFeeLine,
  newShopFeeLine,
  readShopFee,
  SHOP_FEE_SETTING_KEYS,
  shopFeeFor,
} from '@/features/settings/Lib/shopFee'
import { retotalServiceRecord } from '@/features/vehicles/Lib/retotalServiceRecord'
import {
  readWarrantyDefaults,
  WARRANTY_SETTING_KEYS,
  warrantyExpiryFor,
  warrantyFieldsForNewDocument,
} from '@/features/settings/Lib/warrantyDefaults'
import { normalizeWarranty } from '@/lib/warranty'
import {
  copyQuoteAttachmentsToJob,
  copyQuoteLaborToJob,
  copyQuotePartsToJob,
} from '../Lib/copyQuoteToJob'
import {
  type ConversionResolutions,
  conversionConflicts,
  unresolvedConflicts,
} from '../Lib/conversionConflicts'
import { revalidatePath } from 'next/cache'
import { onInventoryChanged } from '@/features/inventory/Lib/onInventoryChanged'
import { clearNextNumberSetting, JOB_NUMBER_SETTING_KEYS, takeJobNumber } from '@/lib/job-number'
import { workshopTimeZone } from '@/lib/workshop-timezone'
import {
  DEFAULT_TECHNICIAN_SETTING_KEYS,
  resolveDefaultTechnician,
} from '@/features/vehicles/Lib/defaultTechnician'
import type { TypedVehicleColumns } from './typedVehicle'

/**
 * A quote becoming work: a new job, or lines on one already open. The actions
 * check who may; these do it, for a quote with a saved vehicle and for one
 * whose vehicle is settled as part of the same transaction.
 */

type Actor = { userId: string; organizationId: string }

/** The quote as the conversion read it, for what settles its vehicle. */
export type ConvertedQuote = TypedVehicleColumns & {
  id: string
  customerId: string | null
  inspectionId: string | null
}

/**
 * Settles which saved vehicle the quote is for, inside the conversion's own
 * transaction: whatever it writes is undone with a conversion that fails.
 */
export type SettleVehicle = (
  tx: TxClient,
  quote: ConvertedQuote
) => Promise<{
  vehicleId: string
  /**
   * The customer a new job is given of its own, for a vehicle with no owner
   * to find it through. Null where the vehicle's owner is the customer.
   */
  customerId: string | null
}>

/**
 * A job on a vehicle is its owner's: the portal lists it for them, whatever
 * customer the job itself names. So a quote for one customer never becomes a
 * job on another customer's vehicle.
 */
const VEHICLE_OF_ANOTHER =
  'This vehicle belongs to another customer. Save the vehicle on the quote as a new one, or change the owner or the quote’s customer first.'
const JOB_OF_ANOTHER = 'That work order is for another customer than the quote'

/**
 * The customer a job for this vehicle has to name itself: the quote's when the
 * vehicle has no owner to find one through, null otherwise. The vehicle's
 * owner is never changed here. Refuses a vehicle that is another customer's.
 */
export function customerForJob(
  quoteCustomerId: string | null,
  ownerId: string | null
): string | null {
  if (quoteCustomerId && ownerId && ownerId !== quoteCustomerId) {
    throw new Error(VEHICLE_OF_ANOTHER)
  }
  return ownerId ? null : quoteCustomerId
}

/**
 * Makes sure the open job a quote is added to is for the quote's customer: one
 * that is nobody's is given them, another customer's is refused.
 */
export async function giveJobToQuoteCustomer(
  tx: TxClient,
  organizationId: string,
  jobId: string,
  quoteCustomerId: string | null
): Promise<void> {
  if (!quoteCustomerId) return
  await tx.serviceRecord.updateMany({
    where: { id: jobId, organizationId, customerId: null, vehicle: { customerId: null } },
    data: { customerId: quoteCustomerId },
  })
  const job = await tx.serviceRecord.findFirst({
    where: { id: jobId, organizationId },
    select: { customerId: true, vehicle: { select: { customerId: true } } },
  })
  const jobCustomer = job?.customerId ?? job?.vehicle?.customerId ?? null
  if (jobCustomer !== quoteCustomerId) throw new Error(JOB_OF_ANOTHER)
}

export const CONFLICT_QUOTE_SELECT = {
  discountAmount: true,
  taxRate: true,
  taxInclusive: true,
  taxComponents: true,
  warrantyStatus: true,
  warrantyMonths: true,
  warrantyMileage: true,
  warrantyNotes: true,
} as const

export const CONFLICT_JOB_SELECT = {
  subtotal: true,
  discountType: true,
  discountValue: true,
  taxRate: true,
  taxInclusive: true,
  taxComponents: true,
  warrantyStatus: true,
  warrantyMonths: true,
  warrantyMileage: true,
  warrantyNotes: true,
} as const

/**
 * Raises a new job from a quote. With an id the job is for that vehicle of the
 * workshop's; without one, `settle` makes the vehicle first.
 */
export async function raiseJobFromQuote(
  { userId, organizationId }: Actor,
  quoteId: string,
  chosen: { id: string; settle?: SettleVehicle } | { id: null; settle: SettleVehicle }
) {
  const quote = await db.quote.findFirst({
    where: { id: quoteId, organizationId },
    include: {
      // Lines reach the job in the order the quote shows them.
      partItems: { orderBy: { sortOrder: 'asc' } },
      laborItems: { orderBy: { sortOrder: 'asc' } },
      attachments: true,
    },
  })
  if (!quote) throw new Error('Quote not found')
  // A second pass would raise a second job and take the parts out of
  // stock twice.
  if (quote.status === 'converted') throw new Error('Quote is already converted')

  let customerId: string | null = null
  if (chosen.id !== null) {
    const vehicle = await db.vehicle.findFirst({
      where: { id: chosen.id, organizationId },
    })
    if (!vehicle) throw new Error('Vehicle not found')
    customerId = customerForJob(quote.customerId, vehicle.customerId)
  }

  // The inspection the quote was raised from goes with it, so the job
  // prints its marks and its invoice carries its certificate. Only when
  // the job is for the car that was inspected.
  const inspection =
    quote.inspectionId && chosen.id !== null
      ? await db.inspection.findFirst({
          where: { id: quote.inspectionId, organizationId, vehicleId: chosen.id },
          select: { id: true },
        })
      : null

  // Get settings for invoice number
  const [settings, org] = await Promise.all([
    db.appSetting.findMany({
      where: {
        organizationId,
        key: {
          in: [
            ...JOB_NUMBER_SETTING_KEYS,
            ...WARRANTY_SETTING_KEYS,
            ...SHOP_FEE_SETTING_KEYS,
            ...DEFAULT_TECHNICIAN_SETTING_KEYS,
          ],
        },
      },
    }),
    db.organization.findUnique({
      where: { id: organizationId },
      select: { name: true },
    }),
  ])
  const settingsMap: Record<string, string> = {}
  for (const s of settings) settingsMap[s.key] = s.value
  const timeZone = await workshopTimeZone(organizationId)
  // The workshop's default technician, as any new job gets one. Without it a
  // converted job was nobody's: it never showed on the dashboard's "My active
  // jobs" or in the technician app, which list only a technician's own jobs.
  const technician = await resolveDefaultTechnician(organizationId, settingsMap)

  // What the customer was told on the quote is what the job carries, "not
  // included" as much as twelve months: they accepted on those words. A
  // quote that never mentioned warranty leaves the job to start like any
  // other, from the workshop's standing answer.
  const serviceDate = new Date()
  const warranty = quote.warrantyStatus
    ? normalizeWarranty(quote)
    : warrantyFieldsForNewDocument(readWarrantyDefaults(settingsMap), 'workOrder')

  const equipmentOn = await equipmentEnabled(organizationId)

  const record = await db.$transaction(async (tx) => {
    // The next number in the workshop's format, like any new job; see
    // src/lib/job-number.ts. It ignored "Next invoice number" before.
    const { invoiceNumber, usesNextNumberSetting } = await takeJobNumber(tx, {
      organizationId,
      settings: settingsMap,
      timeZone,
    })
    const settled = chosen.settle ? await chosen.settle(tx, quote) : null
    const vehicleId = settled?.vehicleId ?? chosen.id
    const jobCustomerId = settled ? settled.customerId : customerId
    const created = await tx.serviceRecord.create({
      data: {
        organizationId,
        createdById: userId,
        title: quote.title,
        description: quote.description,
        type: 'repair',
        status: 'pending',
        vehicleId,
        ...(jobCustomerId ? { customerId: jobCustomerId } : {}),
        // Carried across so a job born from a tire hotel quote still knows
        // which set it is for, and which shelf it sits on. Losing it here
        // would put the technician back to asking.
        tireSetId: quote.tireSetId,
        inspectionId: inspection?.id ?? null,
        // The customer's reference / PO goes with the work it was given for.
        customerReference: quote.customerReference,
        shopName: org?.name || undefined,
        ...(technician ? { technicianId: technician.id, techName: technician.name } : {}),
        invoiceNumber,
        subtotal: quote.subtotal,
        taxComponents: taxComponentsForCopy(quote.taxComponents),
        taxableSubtotal: quote.taxableSubtotal,
        taxRate: quote.taxRate,
        taxAmount: quote.taxAmount,
        taxInclusive: quote.taxInclusive,
        totalAmount: quote.totalAmount,
        cost: quote.totalAmount,
        discountType: quote.discountType,
        discountValue: quote.discountValue,
        discountAmount: quote.discountAmount,
        ...warranty,
        warrantyExpiresAt: warrantyExpiryFor(warranty, serviceDate, timeZone),
        serviceDate,
        startDateTime: serviceDate,
      },
    })
    // Spent only once the job is written, in the same transaction.
    if (usesNextNumberSetting) await clearNextNumberSetting(organizationId, tx)

    const includedParts = await copyQuotePartsToJob(tx, {
      organizationId,
      userId,
      quote,
      partItems: quote.partItems,
      target: created,
    })

    const includedLabor = quote.laborItems.filter((l) => !l.excluded)
    await copyQuoteLaborToJob(tx, created.id, includedLabor)

    // A fee the workshop charges on work orders but not on quotes goes on
    // here, priced for what the customer accepted, and the job re-totalled.
    // A quote that carried the fee already brought it across above.
    const jobFee = shopFeeFor(readShopFee(settingsMap), 'workOrder')
    if (jobFee && !includedLabor.some(isShopFeeLine)) {
      const feeLine = newShopFeeLine(
        jobFee,
        {
          labor: includedLabor.reduce((sum, l) => sum + l.total, 0),
          parts: includedParts.reduce((sum, p) => sum + p.total, 0),
        },
        (await loadTaxApplies(organizationId, tx)).shopFee
      )
      await tx.serviceLabor.create({ data: { ...feeLine, serviceRecordId: created.id } })
      await retotalServiceRecord(created.id, tx)
    }

    // Copy attachments from quote to service record
    await copyQuoteAttachmentsToJob(tx, organizationId, created.id, quote.attachments)
    // And the equipment it is for.
    await copyQuoteEquipmentToJob(tx, {
      organizationId,
      quoteId: quote.id,
      jobId: created.id,
      vehicleId,
      enabled: equipmentOn,
    })

    // Marking it converted is what claims it: two clicks at once cannot
    // both raise a job, since the second finds nothing left to claim and
    // its job is rolled back with it.
    const claimed = await tx.quote.updateMany({
      where: { id: quoteId, organizationId, status: { not: 'converted' } },
      data: { status: 'converted', convertedToId: created.id },
    })
    if (claimed.count === 0) throw new Error('Quote is already converted')

    return created
  })

  revalidatePath('/quotes')
  revalidatePath('/work-orders')
  revalidatePath(`/vehicles/${record.vehicleId ?? chosen.id}`)
  // The dashboard lists the new job among its technician's active ones.
  revalidatePath('/')
  // Conversion consumed stock for any inventory-linked quote lines.
  await onInventoryChanged(organizationId)
  return record
}

/**
 * Puts an accepted quote onto a job that already exists, in place of raising
 * a new one. The quote's lines and files are added after the job's own, which
 * are left as they are, and the job is re-totalled.
 */
export async function addQuoteToJob(
  { userId, organizationId }: Actor,
  quoteId: string,
  vehicleId: string,
  serviceRecordId: string,
  answers: ConversionResolutions,
  settle?: SettleVehicle
) {
  const quote = await db.quote.findFirst({
    where: { id: quoteId, organizationId },
    include: {
      // Lines reach the job in the order the quote shows them.
      partItems: { orderBy: { sortOrder: 'asc' } },
      laborItems: { orderBy: { sortOrder: 'asc' } },
      attachments: true,
    },
  })
  if (!quote) throw new Error('Quote not found')
  // A second pass would put the same lines on the job twice.
  if (quote.status === 'converted') throw new Error('Quote is already converted')

  const vehicle = await db.vehicle.findFirst({
    where: { id: vehicleId, organizationId },
  })
  if (!vehicle) throw new Error('Vehicle not found')
  customerForJob(quote.customerId, vehicle.customerId)

  // Adds part and labor lines and retotals the job, so it is an edit to
  // what the invoice says it is owed and a locked one refuses it.
  await assertInvoiceEditable(serviceRecordId, organizationId)

  const record = await db.serviceRecord.findFirst({
    where: { id: serviceRecordId, organizationId },
    select: {
      id: true,
      title: true,
      invoiceNumber: true,
      vehicleId: true,
      status: true,
      inspectionId: true,
      tireSetId: true,
      serviceDate: true,
      customerReference: true,
      ...CONFLICT_JOB_SELECT,
    },
  })
  if (!record) throw new Error('Work order not found')
  if (record.vehicleId !== vehicleId) {
    throw new Error('That work order is for a different vehicle')
  }
  if (!(OPEN_SERVICE_STATUSES as readonly string[]).includes(record.status)) {
    throw new Error('That work order is no longer open')
  }

  // The job's own Reference / PO stands. One that differs from the
  // quote's is said in the answer, with both, so the quote's is not lost
  // without a word; only while the workshop uses the field.
  const jobReference = record.customerReference?.trim() || null
  const quoteReference = quote.customerReference?.trim() || null
  const referenceKept =
    jobReference &&
    quoteReference &&
    jobReference !== quoteReference &&
    (await isCustomerReferenceEnabled(organizationId))
      ? { job: jobReference, quote: quoteReference }
      : null

  // Every disagreement needs an answer. One the dialog never showed
  // means the job or the quote changed in the meantime; the dialog
  // reads them again rather than this guessing.
  const conflicts = conversionConflicts(quote, record)
  const unanswered = unresolvedConflicts(conflicts, answers)
  if (unanswered.length > 0) {
    throw new Error('The quote and the work order differ; choose what the work order keeps')
  }

  // Only a job with no inspection of its own takes the quote's, and only
  // when it is for the car that was inspected.
  const inspection =
    !record.inspectionId && quote.inspectionId
      ? await db.inspection.findFirst({
          where: { id: quote.inspectionId, organizationId, vehicleId },
          select: { id: true },
        })
      : null

  // The quote's discount was part of what the customer accepted, so it
  // comes across as the amount it came to: a percentage would start
  // applying to the lines the job already had. A job with a fixed
  // discount takes it on top; one with a percentage either keeps its
  // own and drops the quote's, or turns its percentage into the amount
  // it comes to as the job stands and adds the quote's, as answered.
  // A percentage of 0 is no discount: nothing is asked about it (see
  // conversionConflicts), so the quote's comes across as on a job with none.
  const jobDiscount =
    record.discountType === 'fixed' ||
    (record.discountType === 'percentage' && record.discountValue > 0)
      ? record.discountType
      : 'none'
  let carriedDiscount: number | null = null
  if (quote.discountAmount > 0) {
    if (jobDiscount === 'percentage') {
      if (answers.discount === 'combine') {
        carriedDiscount =
          discountAmountFor(record.subtotal, 'percentage', record.discountValue) +
          quote.discountAmount
      }
    } else {
      carriedDiscount = (jobDiscount === 'fixed' ? record.discountValue : 0) + quote.discountAmount
    }
  }

  // The quote's tax basis and warranty, when the job is to take them.
  const taxFromQuote =
    answers.tax === 'useQuote'
      ? {
          taxRate: quote.taxRate,
          taxInclusive: quote.taxInclusive,
          taxComponents: taxComponentsForCopy(quote.taxComponents) ?? Prisma.DbNull,
        }
      : null
  let warrantyFromQuote: Record<string, unknown> | null = null
  if (answers.warranty === 'useQuote') {
    const warranty = normalizeWarranty(quote)
    const timeZone = await workshopTimeZone(organizationId)
    warrantyFromQuote = {
      ...warranty,
      warrantyExpiresAt: warrantyExpiryFor(warranty, record.serviceDate, timeZone),
    }
  }

  const equipmentOn = await equipmentEnabled(organizationId)

  await db.$transaction(async (tx) => {
    // Marking it converted is what claims it: two clicks at once cannot
    // both put the lines on the job.
    const claimed = await tx.quote.updateMany({
      where: { id: quoteId, organizationId, status: { not: 'converted' } },
      data: { status: 'converted', convertedToId: record.id },
    })
    if (claimed.count === 0) throw new Error('Quote is already converted')
    if (settle) await settle(tx, quote)
    else await giveJobToQuoteCustomer(tx, organizationId, record.id, quote.customerId)

    await copyQuotePartsToJob(tx, {
      organizationId,
      userId,
      quote,
      partItems: quote.partItems,
      target: record,
    })

    // A job that already carries the shop fee does not get the quote's as
    // a second one; the re-total below prices the one it has. A job with
    // none takes the fee the customer accepted, and is not given the
    // workshop's default otherwise: that is applied when a job is created.
    const existingLabor = await tx.serviceLabor.findMany({
      where: { serviceRecordId: record.id },
      select: { pricingType: true },
    })
    const hasFee = existingLabor.some(isShopFeeLine)
    await copyQuoteLaborToJob(
      tx,
      record.id,
      quote.laborItems.filter((l) => !l.excluded && !(hasFee && isShopFeeLine(l)))
    )

    await copyQuoteAttachmentsToJob(tx, organizationId, record.id, quote.attachments)
    await copyQuoteEquipmentToJob(tx, {
      organizationId,
      quoteId: quote.id,
      jobId: record.id,
      vehicleId: record.vehicleId,
      enabled: equipmentOn,
    })

    // Links the job did not have, and the answers to the conflicts. A
    // link it has is never rewritten.
    const changes = {
      ...(inspection ? { inspectionId: inspection.id } : {}),
      ...(!record.tireSetId && quote.tireSetId ? { tireSetId: quote.tireSetId } : {}),
      // The job's own reference / PO stands; one it lacks comes from the quote.
      ...(!record.customerReference && quote.customerReference
        ? { customerReference: quote.customerReference }
        : {}),
      ...(carriedDiscount !== null
        ? { discountType: 'fixed', discountValue: carriedDiscount }
        : {}),
      ...(taxFromQuote ?? {}),
      ...(warrantyFromQuote ?? {}),
    }
    if (Object.keys(changes).length > 0) {
      await tx.serviceRecord.update({ where: { id: record.id }, data: changes })
    }

    // Re-totalled from every line under whatever the job now carries:
    // the discount, the tax basis and the amounts are written together.
    await retotalServiceRecord(record.id, tx)
  })

  revalidatePath('/quotes')
  revalidatePath('/work-orders')
  revalidatePath(`/vehicles/${vehicleId}`)
  // Conversion consumed stock for any inventory-linked quote lines.
  await onInventoryChanged(organizationId)
  return {
    id: record.id,
    vehicleId,
    invoiceNumber: record.invoiceNumber,
    convertedFromQuoteId: quoteId,
    quoteRef: quote.quoteNumber ?? quoteId,
    /** Both references, when the job kept its own over a different one on the quote. */
    referenceKept,
  }
}
