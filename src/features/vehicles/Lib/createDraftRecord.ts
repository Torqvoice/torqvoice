import { db, type TxClient } from '@/lib/db'
import {
  documentTotals,
  readWorkshopTax,
  taxFieldsForNewDocument,
  WORKSHOP_TAX_SETTING_KEYS,
} from '@/features/settings/Lib/workshopTax'
import {
  newShopFeeLine,
  readShopFee,
  SHOP_FEE_SETTING_KEYS,
  shopFeeFor,
} from '@/features/settings/Lib/shopFee'
import {
  readWarrantyDefaults,
  WARRANTY_SETTING_KEYS,
  warrantyExpiryFor,
  warrantyFieldsForNewDocument,
} from '@/features/settings/Lib/warrantyDefaults'
import { EMPTY_WARRANTY } from '@/lib/warranty'
import { nextAvailableSlot } from '@/features/workboard/Lib/availability'
import { loadBookingContext } from '@/features/workboard/Lib/bookings'
import { workshopTimeZone } from '@/lib/workshop-timezone'
import { atZonedTime, startOfZonedDay, zonedParts } from '@/lib/timezone'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'
import { clearNextNumberSetting, JOB_NUMBER_SETTING_KEYS, takeJobNumber } from '@/lib/job-number'
import { DEFAULT_TECHNICIAN_SETTING_KEYS, resolveDefaultTechnician } from './defaultTechnician'
import {
  resolveWorkOrderTitle,
  workOrderTitleTemplateFrom,
  workOrderTitleValues,
} from './workOrderTitle'

/**
 * Shared draft-record creation for both work orders (with a vehicle) and
 * counter sales (no vehicle, direct customer link). Resolves invoice number,
 * default technician, tax settings and schedule times identically.
 */
/** How long a job is assumed to take until somebody says otherwise. */
const DEFAULT_JOB_MINUTES = 60

export async function createDraftRecord(
  {
    organizationId,
    userId,
  }: {
    organizationId: string
    /** Who opened the job; null when nobody at the workshop did (an online booking). */
    userId: string | null
  },
  opts: {
    vehicleId: string | null
    customerId: string | null
    customerExempt: boolean
    /**
     * The job's title, or null to name it from the workshop's title template
     * once its number is known (see workOrderTitle.ts).
     */
    title: string | null
    /** The kind of work, when the caller knows it; maintenance otherwise. */
    type?: 'repair'
    startDateTime?: Date
    endDateTime?: Date
    /**
     * Who does the job. Left out, it goes to the workshop's default
     * technician; null leaves it to nobody, for a caller that has seen that
     * the default technician is taken at that time.
     */
    technicianId?: string | null
    /** Bay the job was booked into, when it was created from the work board. */
    workBayId?: string
    /**
     * The day the job is wanted, when a day was asked for but no time: a
     * customer's preferred date on a portal request. The first free slot is
     * looked for from that day on, rather than from now. A day already past is
     * ignored. Passing the day itself as startDateTime booked the job at
     * midnight.
     */
    bookFrom?: Date
    /**
     * Whether this is work on a car, which takes the shop fee and the
     * workshop's warranty. Follows the vehicle when left out: a job without
     * one is a sale over the counter. Set for an appointment booked for a
     * customer whose car is not on file yet; the car is added when it arrives.
     */
    shopWork?: boolean
    /**
     * The transaction the record is written in, when the caller has more to
     * write that must land with it or not at all. Everything is read through
     * it too, so a job being made holds one connection and never waits for a
     * second.
     */
    tx?: TxClient
  }
) {
  const client = opts.tx ?? db
  const [settings, org, currentUser, timeZone] = await Promise.all([
    client.appSetting.findMany({
      where: {
        organizationId,
        key: {
          in: [
            ...JOB_NUMBER_SETTING_KEYS,
            ...DEFAULT_TECHNICIAN_SETTING_KEYS,
            SETTING_KEYS.WORK_ORDER_TITLE_TEMPLATE,
            ...WORKSHOP_TAX_SETTING_KEYS,
            ...WARRANTY_SETTING_KEYS,
            ...SHOP_FEE_SETTING_KEYS,
            'workboard.workDayStart',
          ],
        },
      },
    }),
    client.organization.findUnique({
      where: { id: organizationId },
      select: { name: true },
    }),
    userId
      ? client.user.findUnique({
          where: { id: userId },
          select: { name: true },
        })
      : null,
    workshopTimeZone(organizationId, client),
  ])
  const settingsMap: Record<string, string> = {}
  for (const s of settings) settingsMap[s.key] = s.value

  const shopName = org?.name || undefined
  let techName = currentUser?.name || undefined

  // Resolve technician: explicit param > default setting by ID > legacy default by name
  let resolvedTechId = opts.technicianId ?? undefined
  if (resolvedTechId) {
    // Named by the caller, so it has to be one of this workshop's. Before
    // this, a lookup that found nothing still wrote the id, and the row
    // then pointed at another workshop's technician: their board showed the
    // job, and renaming their technician rewrote its name.
    const own = await client.technician.findFirst({
      where: { id: resolvedTechId, organizationId },
      select: { name: true },
    })
    if (!own) throw new Error('Technician not found')
    techName = own.name
  }
  if (opts.workBayId) {
    const bay = await client.workBay.findFirst({
      where: { id: opts.workBayId, organizationId },
      select: { id: true },
    })
    if (!bay) throw new Error('Work bay not found')
  }
  // Left to nobody on purpose: whoever opened it is not doing it either.
  if (opts.technicianId === null) techName = undefined
  if (opts.technicianId !== null && !resolvedTechId) {
    const defaultTech = await resolveDefaultTechnician(organizationId, settingsMap, client)
    if (defaultTech) {
      resolvedTechId = defaultTech.id
      techName = defaultTech.name
    }
  }

  const now = new Date()
  const today = zonedParts(now, timeZone)

  // The workshop's default tax, components included when it splits its tax.
  // Tax-exempt customers always get a 0% rate regardless of org default.
  const workshopTax = readWorkshopTax(settingsMap)
  const taxFields = taxFieldsForNewDocument(workshopTax, {
    customerExempt: opts.customerExempt,
  })

  /**
   * When a job with no stated time gets booked in.
   *
   * The first slot the shop can actually take it, rather than this morning at
   * opening time: that hour is usually already gone by the time anybody books
   * anything, and it was handed out again to every job created that day, so
   * a busy Tuesday quietly stacked its whole intake on one moment. Respects
   * whoever or whatever the job is assigned to, so booking against a
   * technician does not land on top of their morning.
   */
  let defaultStart: Date
  let defaultEnd = opts.endDateTime
  // A parts sale over the counter holds no bay and no technician, so there is
  // no slot to find and nothing to search past. Only work on a vehicle is
  // scheduled around what the shop already has booked.
  const isShopWork = opts.shopWork ?? !!opts.vehicleId
  // A day the job was asked for: a customer's preferred date, still ahead.
  const askedFrom = opts.bookFrom && opts.bookFrom.getTime() > now.getTime() ? opts.bookFrom : null
  if (opts.startDateTime || !isShopWork) {
    defaultStart =
      opts.startDateTime ??
      atZonedTime(now, settingsMap['workboard.workDayStart'] || '07:00', timeZone)
  } else {
    const from = askedFrom ?? now
    const { bookings, hours } = await loadBookingContext(organizationId, from, { client })
    const slot = nextAvailableSlot({
      from,
      durationMinutes: DEFAULT_JOB_MINUTES,
      bookings,
      hours,
      // Whoever the job will be assigned to, the default technician included:
      // searching only for one passed in let a default technician's day be
      // double-booked.
      technicianId: resolvedTechId || undefined,
      workBayId: opts.workBayId,
    })
    if (slot) {
      defaultStart = slot.start
      if (!defaultEnd) defaultEnd = slot.end
    } else {
      // Booked solid for weeks. Falling back to opening time keeps the job on
      // the board rather than refusing to create it over a scheduling detail.
      defaultStart = atZonedTime(from, hours.start || '07:00', timeZone)
    }
  }
  // The job is dated the day it is opened, on the workshop's calendar, even
  // when the first free slot is tomorrow: a car taken in after closing time
  // was otherwise dated the next morning. A time or a day somebody chose (a
  // booking, the board, a customer's preferred date) still dates it. The
  // slot itself stays where it was found. Date-only: the workshop's midnight.
  const serviceDate = startOfZonedDay(
    opts.startDateTime || askedFrom ? defaultStart : now,
    timeZone
  )

  // What the title template can mention of the car and its owner.
  const subject =
    opts.title === null
      ? await titleSubject(client, organizationId, opts.vehicleId, opts.customerId)
      : null

  // The workshop's standing warranty, for work on a vehicle. A sale over the
  // counter is not a repair, and terms written for one would misdescribe it;
  // its warranty panel is still there for whoever wants to fill it in.
  const warranty = isShopWork
    ? warrantyFieldsForNewDocument(readWarrantyDefaults(settingsMap), 'workOrder')
    : EMPTY_WARRANTY

  // The workshop's shop fee, on work done to a vehicle. A counter sale is
  // parts over the desk and uses none of the supplies the fee pays for.
  const shopFee = isShopWork ? shopFeeFor(readShopFee(settingsMap), 'workOrder') : null
  const feeLine = shopFee
    ? newShopFeeLine(shopFee, { labor: 0, parts: 0 }, workshopTax.applies.shopFee)
    : null
  const feeTotals =
    feeLine && feeLine.total > 0
      ? {
          subtotal: feeLine.total,
          ...documentTotals({
            subtotal: feeLine.total,
            discountAmount: 0,
            taxRate: taxFields.taxRate,
            taxInclusive: taxFields.taxInclusive,
            taxComponents: taxFields.taxComponents,
            // The fee is the job's only line so far.
            taxableSubtotal: feeLine.taxable ? null : 0,
          }),
        }
      : null

  const write = async (tx: TxClient) => {
    const { invoiceNumber, usesNextNumberSetting } = await takeJobNumber(tx, {
      organizationId,
      settings: settingsMap,
      timeZone,
      now,
    })
    // Named from the template once everything it can mention is known: the
    // number just allocated, the car, its owner, the technician and the day.
    const title =
      opts.title ??
      resolveWorkOrderTitle(
        workOrderTitleTemplateFrom(settingsMap, SETTING_KEYS.WORK_ORDER_TITLE_TEMPLATE),
        workOrderTitleValues({
          orderNumber: invoiceNumber,
          vehicle: subject?.vehicle ?? null,
          customerName: subject?.customerName ?? null,
          technicianName: techName,
          date: `${today.year}-${String(today.month).padStart(2, '0')}-${String(today.day).padStart(2, '0')}`,
        })
      )

    const created = await tx.serviceRecord.create({
      data: {
        organizationId,
        createdById: userId,
        title,
        type: opts.type ?? 'maintenance',
        status: 'pending',
        vehicleId: opts.vehicleId,
        customerId: opts.customerId,
        shopName,
        techName,
        technicianId: resolvedTechId || undefined,
        workBayId: opts.workBayId || undefined,
        invoiceNumber,
        ...taxFields,
        ...(feeTotals ?? {}),
        ...(feeLine ? { laborItems: { create: [feeLine] } } : {}),
        ...warranty,
        warrantyExpiresAt: warrantyExpiryFor(warranty, serviceDate, timeZone),
        serviceDate,
        // No invoice date: the invoice is dated the day it is issued
        // (invoiceDateAtIssue), not the day the job was opened.
        startDateTime: defaultStart,
        endDateTime: defaultEnd ?? new Date(defaultStart.getTime() + 3600000),
      },
    })
    // Spent only once the job is written, in the same transaction.
    if (usesNextNumberSetting) await clearNextNumberSetting(organizationId, tx)
    return created
  }
  return opts.tx ? write(opts.tx) : db.$transaction(write)
}

/** The car and the customer a job is for, as far as the title template cares. */
async function titleSubject(
  client: Pick<TxClient, 'vehicle' | 'customer'>,
  organizationId: string,
  vehicleId: string | null,
  customerId: string | null
): Promise<{
  vehicle: {
    licensePlate: string | null
    make: string
    model: string
    year: number
    vin: string | null
  } | null
  customerName: string | null
}> {
  if (vehicleId) {
    const vehicle = await client.vehicle.findFirst({
      where: { id: vehicleId, organizationId },
      select: {
        licensePlate: true,
        make: true,
        model: true,
        year: true,
        vin: true,
        customer: { select: { name: true } },
      },
    })
    return { vehicle, customerName: vehicle?.customer?.name ?? null }
  }
  if (customerId) {
    const customer = await client.customer.findFirst({
      where: { id: customerId, organizationId },
      select: { name: true },
    })
    return { vehicle: null, customerName: customer?.name ?? null }
  }
  return { vehicle: null, customerName: null }
}
