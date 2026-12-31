/**
 * A vehicle that gets a new owner, on a real PostgreSQL
 * (`npm run test:db` with E2E_DATABASE_URL set).
 *
 * The seller keeps the jobs, invoices, quotes and inspections done before the
 * change, on their customer page and in their portal. The buyer sees only what
 * is done after it. The rule is written in the transaction that changes the
 * owner and read back by a dozen queries, so this runs the real actions, the
 * workshop's and the portal's, against a real database.
 *
 * It makes two workshops of its own and removes them again; it empties nothing.
 */
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const url = process.env.E2E_DATABASE_URL ?? ''
const databaseName = url.split('/').pop()?.split('?')[0]?.toLowerCase() ?? ''
if (url && !/test|e2e/.test(databaseName)) {
  throw new Error(
    `Refusing to use database "${databaseName}": its name must say test or e2e, like the rest of this suite.`
  )
}

// Set before the app's modules load, so the client connects to the test database.
process.env.DATABASE_URL = url

/** Who is signed in: the workshop's session, and the customer's in the portal. */
const who = vi.hoisted(() => ({ userId: '', organizationId: '', customerId: '' }))

vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }))
vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, getAll: () => [] }),
}))
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string, values?: Record<string, string>) =>
    `${key} ${Object.values(values ?? {}).join(' ')}`,
  getLocale: async () => 'en',
}))
vi.mock('@/lib/cached-session', () => ({
  getCachedSession: async () => ({ user: { id: who.userId }, session: {} }),
  getCachedMembership: async () => ({
    organizationId: who.organizationId,
    role: 'owner',
    roleId: null,
    customRole: null,
  }),
}))
vi.mock('@/lib/customer-session', () => ({
  getCustomerSession: async () => ({
    customerId: who.customerId,
    organizationId: who.organizationId,
  }),
}))

const stamp = randomUUID().slice(0, 8)

let db: typeof import('@/lib/db')['db']
let vehicles: typeof import('@/features/vehicles/Actions/vehicleActions')
let customers: typeof import('@/features/customers/Actions/customerActions')
let reports: typeof import('@/features/reports/Actions/reportActions')
let portal: typeof import('@/features/portal/Actions/portalActions')
let portalHome: typeof import('@/features/portal/Actions/getPortalHome')
let portalInspection: typeof import('@/features/portal/Actions/getPortalInspection')
let chat: typeof import('@/features/portal/Lib/chat.server')
let shareLink: typeof import('@/lib/share-link.server')
let owners: typeof import('@/features/inspections/Lib/inspectionOwner.server')
let certificate: typeof import('@/features/inspections/Pdf/assembleCertificatePrint')

type Workshop = { userId: string; organizationId: string }
const workshops: Workshop[] = []
let home: Workshop
let other: Workshop

async function makeWorkshop(name: string): Promise<Workshop> {
  const user = await db.user.create({
    data: { name: `${name} ${stamp}`, email: `owner-${name}-${stamp}@example.com` },
  })
  const organization = await db.organization.create({ data: { name: `${name} ${stamp}` } })
  await db.organizationMember.create({
    data: { userId: user.id, organizationId: organization.id, role: 'owner' },
  })
  const workshop = { userId: user.id, organizationId: organization.id }
  workshops.push(workshop)
  return workshop
}

const customer = (name: string, workshop = home) =>
  db.customer.create({ data: { name, ...workshop } })

const car = (customerId: string | null, workshop = home) =>
  db.vehicle.create({
    data: {
      make: 'Volvo',
      model: 'V60',
      year: 2020,
      licensePlate: 'EK 12345',
      customerId,
      ...workshop,
    },
  })

const job = (vehicleId: string, title: string, data: Record<string, unknown> = {}) =>
  db.serviceRecord.create({
    data: {
      title,
      vehicleId,
      organizationId: home.organizationId,
      status: 'completed',
      totalAmount: 100,
      ...data,
    },
  })

let templateId = ''
const inspection = (vehicleId: string, data: Record<string, unknown> = {}) =>
  db.inspection.create({
    data: {
      vehicleId,
      templateId,
      organizationId: home.organizationId,
      status: 'completed',
      completedAt: new Date(),
      ...data,
    },
  })

/** The owner changed on the vehicle form. '' is "No customer". */
async function giveTo(vehicleId: string, customerId: string) {
  const result = await vehicles.updateVehicle({ id: vehicleId, customerId })
  expect(result.error).toBeUndefined()
  expect(result.success).toBe(true)
}

const titles = (rows: { title: string }[] | undefined) => (rows ?? []).map((r) => r.title).sort()

/** The customer page's list. */
const onCustomerPage = async (customerId: string) =>
  titles((await customers.getCustomerInvoices(customerId)).data)

/** What the customer finds signed in to the portal. */
async function inPortal(customerId: string, vehicleId: string) {
  who.customerId = customerId
  const invoices = await portal.getPortalInvoices()
  const cars = await portal.getPortalVehicles()
  const detail = await portal.getPortalVehicleDetail(vehicleId)
  const front = await portalHome.getPortalHome(home.organizationId)
  const inspections = await portal.getPortalInspections()
  const quotes = await portal.getPortalQuotes()
  const events = await chat.getPortalThreadEvents(home.organizationId, customerId, 'x')
  expect(front.error).toBeUndefined()
  return {
    invoices: titles(invoices.data),
    counts: cars.data?.find((c) => c.id === vehicleId)?._count ?? null,
    history: detail.success ? titles(detail.data?.serviceRecords) : null,
    carInspections: detail.data?.inspections.map((i) => i.id).sort() ?? null,
    jobs: front.data?.jobs ?? [],
    owed: (front.data?.toPay ?? []).map((i) => i.id),
    visits: front.data?.cars.find((c) => c.id === vehicleId)?.visits ?? null,
    warranty: front.data?.cars.find((c) => c.id === vehicleId)?.warranty ?? null,
    inspections: (inspections.data ?? []).map((i) => i.id).sort(),
    quotes: titles(quotes.data),
    events: events.map((e) => e.id),
  }
}

beforeAll(async () => {
  if (!url) {
    throw new Error(
      'Set E2E_DATABASE_URL to a throwaway database that every migration has been applied to.'
    )
  }
  ;({ db } = await import('@/lib/db'))
  vehicles = await import('@/features/vehicles/Actions/vehicleActions')
  customers = await import('@/features/customers/Actions/customerActions')
  reports = await import('@/features/reports/Actions/reportActions')
  portal = await import('@/features/portal/Actions/portalActions')
  portalHome = await import('@/features/portal/Actions/getPortalHome')
  portalInspection = await import('@/features/portal/Actions/getPortalInspection')
  chat = await import('@/features/portal/Lib/chat.server')
  shareLink = await import('@/lib/share-link.server')
  owners = await import('@/features/inspections/Lib/inspectionOwner.server')
  certificate = await import('@/features/inspections/Pdf/assembleCertificatePrint')
  home = await makeWorkshop('home')
  other = await makeWorkshop('other')
  await db.appSetting.create({ data: { ...home, key: 'portal.enabled', value: 'true' } })
  const template = await db.inspectionTemplate.create({
    data: { name: 'Yearly check', organizationId: home.organizationId },
  })
  templateId = template.id
})

beforeEach(() => {
  who.userId = home.userId
  who.organizationId = home.organizationId
})

afterAll(async () => {
  if (db) {
    for (const { organizationId, userId } of workshops) {
      await db.inspection.deleteMany({ where: { organizationId } })
      await db.organization.delete({ where: { id: organizationId } }).catch(() => undefined)
      await db.user.delete({ where: { id: userId } }).catch(() => undefined)
    }
    await db.$disconnect()
  }
})

describe('a vehicle sold to another customer', () => {
  it('leaves finished, sent, shared and paid jobs with the seller, for staff and in the portal', async () => {
    const seller = await customer('Seller')
    const buyer = await customer('Buyer')
    const { id } = await car(seller.id)
    const done = await job(id, 'done', {
      warrantyExpiresAt: new Date(Date.now() + 300 * 86_400_000),
      sentAt: new Date(),
    })
    await job(id, 'cancelled', { status: 'cancelled' })
    await job(id, 'sent', { status: 'in-progress', sentAt: new Date() })
    await job(id, 'shared', { status: 'in-progress', publicToken: randomUUID() })
    const deposit = await job(id, 'deposit', { status: 'in-progress' })
    await db.payment.create({
      data: { serviceRecordId: deposit.id, amount: 20, method: 'cash' },
    })
    const told = await job(id, 'told', { status: 'in-progress' })
    await db.statusReport.create({
      data: {
        organizationId: home.organizationId,
        serviceRecordId: told.id,
        title: 'Your brakes',
        publicToken: randomUUID(),
        status: 'sent',
        sentAt: new Date(),
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    })
    await job(id, 'open', { status: 'pending' })

    expect((await inPortal(seller.id, id)).invoices).toEqual(['cancelled', 'done'])

    await giveTo(id, buyer.id)
    await job(id, 'after the sale')

    const kept = ['cancelled', 'deposit', 'done', 'sent', 'shared', 'told']
    expect(await onCustomerPage(seller.id)).toEqual(kept)
    expect(await onCustomerPage(buyer.id)).toEqual(['after the sale', 'open'])
    // The vehicle's own page still has everything.
    const page = await vehicles.getVehicle(id)
    expect(page.data?._count.serviceRecords).toBe(8)

    const buyerSees = await inPortal(buyer.id, id)
    expect(buyerSees.invoices).toEqual(['after the sale'])
    expect(buyerSees.history).toEqual(['after the sale', 'open'])
    expect(buyerSees.counts?.serviceRecords).toBe(2)
    expect(buyerSees.visits).toBe(2)
    expect(buyerSees.warranty).toBeNull()
    expect(buyerSees.owed).not.toContain(done.id)
    expect(buyerSees.jobs.map((j) => j.title)).toEqual(['open'])
    expect(buyerSees.jobs[0].vehicleUrl).toContain(id)
    expect(buyerSees.events).not.toContain(`invoice:${done.id}`)
    who.customerId = buyer.id
    expect((await portal.getPortalInvoiceSheet(done.id)).data).toBeNull()

    const sellerSees = await inPortal(seller.id, id)
    expect(sellerSees.invoices).toEqual(['cancelled', 'done'])
    expect(sellerSees.owed).toContain(done.id)
    expect(sellerSees.events).toContain(`invoice:${done.id}`)
    expect(sellerSees.events.filter((e) => e.startsWith('update:'))).toHaveLength(1)
    // The car itself is no longer theirs, so nothing links to its page.
    expect(sellerSees.history).toBeNull()
    expect(sellerSees.jobs.map((j) => j.vehicleUrl)).toEqual(sellerSees.jobs.map(() => null))
    who.customerId = seller.id
    expect((await portal.getPortalInvoiceSheet(done.id)).data?.title).toBe('done')
  })

  it('counts the spending of each owner in the customer reports, without a job twice', async () => {
    const seller = await customer('Report seller')
    const buyer = await customer('Report buyer')
    const { id } = await car(seller.id)
    await job(id, 'before 1', { totalAmount: 100 })
    await job(id, 'before 2', { totalAmount: 200 })
    await giveTo(id, buyer.id)
    await job(id, 'after', { totalAmount: 50 })

    const range = { from: '2020-01-01', to: '2099-12-31' } as never
    const report = await reports.getCustomerReport(range)
    expect(report.error).toBeUndefined()
    const spent = (name: string) =>
      report.data?.topCustomers.find((c: { name: string }) => c.name === name)
    expect(spent('Report seller')).toMatchObject({ totalSpent: 300, serviceCount: 2 })
    expect(spent('Report buyer')).toMatchObject({ totalSpent: 50, serviceCount: 1 })
    const retention = await reports.getCustomerRetentionReport(range)
    expect(JSON.stringify(retention.data)).toContain('Report seller')
    expect(JSON.stringify(retention.data)).not.toContain('Report buyer')
  })

  it('is found under the seller’s name when searching work orders', async () => {
    const seller = await customer('Findable Seller')
    const buyer = await customer('Findable Buyer')
    const { id } = await car(seller.id)
    await job(id, 'before')
    await giveTo(id, buyer.id)
    await job(id, 'after')
    const { workOrderListWhere } = await import('@/features/vehicles/Lib/workOrderList.server')
    const found = async (search: string) =>
      titles(
        await db.serviceRecord.findMany({
          where: (await workOrderListWhere(home.organizationId, { search })).where,
          select: { title: true },
        })
      )
    expect(await found('Findable Seller')).toEqual(['before'])
    expect(await found('Findable Buyer')).toEqual(['after'])
  })

  it('leaves quotes that went out with the seller; a draft follows the vehicle', async () => {
    const seller = await customer('Quote seller')
    const buyer = await customer('Quote buyer')
    const { id } = await car(seller.id)
    const quote = (title: string, status: string, customerId: string | null) =>
      db.quote.create({ data: { title, status, customerId, vehicleId: id, ...home } })
    await quote('sent to the car', 'sent', null)
    await quote('sent to the seller', 'accepted', seller.id)
    await quote('draft', 'draft', null)
    await giveTo(id, buyer.id)

    const onPage = async (customerId: string) =>
      titles((await customers.getCustomerQuotes(customerId)).data)
    expect(await onPage(seller.id)).toEqual(['sent to the car', 'sent to the seller'])
    expect(await onPage(buyer.id)).toEqual(['draft'])
    expect((await inPortal(buyer.id, id)).quotes).toEqual([])
  })

  it('leaves finished inspections, and the name on the report, with the seller', async () => {
    const seller = await customer('Inspection seller')
    const buyer = await customer('Inspection buyer')
    const { id } = await car(seller.id)
    const token = randomUUID()
    const before = await inspection(id, {
      publicToken: token,
      sharedAt: new Date('2020-01-01'),
      shareExpiresAt: new Date('2020-02-01'),
    })
    const running = await inspection(id, { status: 'in_progress', completedAt: null })
    await giveTo(id, buyer.id)
    const after = await inspection(id)

    const buyerSees = await inPortal(buyer.id, id)
    expect(buyerSees.inspections).toEqual([after.id, running.id].sort())
    expect(buyerSees.carInspections).toEqual([after.id, running.id].sort())
    expect(buyerSees.counts?.inspections).toBe(2)
    expect((await inPortal(seller.id, id)).inspections).toEqual([before.id])

    who.customerId = buyer.id
    expect((await portalInspection.getPortalInspection(before.id)).data).toBeNull()
    // Nor does the buyer's sign-in open a link of the seller's that has closed.
    expect((await shareLink.findSharedDocument('inspection', token))?.open).toBe(false)
    who.customerId = seller.id
    expect((await portalInspection.getPortalInspection(before.id)).data?.id).toBe(before.id)
    expect((await shareLink.findSharedDocument('inspection', token))?.open).toBe(true)

    const nameOn = async (inspectionId: string) =>
      (
        await certificate.assembleCertificatePrint({
          inspectionId,
          organizationId: home.organizationId,
          locale: 'en',
          audience: 'customer',
        })
      )?.inspection.vehicle.customer?.name
    expect(await nameOn(before.id)).toBe('Inspection seller')
    expect(await nameOn(after.id)).toBe('Inspection buyer')
  })

  it('gives the buyer’s invoice no certificate or results of the seller’s inspection', async () => {
    const seller = await customer('Certificate seller')
    const buyer = await customer('Certificate buyer')
    const { id } = await car(seller.id)
    const seen = await inspection(id)
    await db.inspectionItem.create({
      data: { inspectionId: seen.id, name: 'Brakes', section: 'Front', condition: 'fail' },
    })
    const billed = await job(id, 'seller job', { inspectionId: seen.id })
    // Still open at the sale, so it follows the car, with its link to the inspection.
    const open = await job(id, 'buyer job', { inspectionId: seen.id, status: 'pending' })
    await giveTo(id, buyer.id)
    await db.serviceRecord.update({ where: { id: open.id }, data: { status: 'completed' } })

    const certificateFor = async (customerId: string, jobId: string) => {
      who.customerId = customerId
      const sheet = await portal.getPortalInvoiceSheet(jobId)
      expect(sheet.error).toBeUndefined()
      return Boolean(sheet.data?.hasCertificate)
    }
    expect(await certificateFor(seller.id, billed.id)).toBe(true)
    expect(await certificateFor(buyer.id, open.id)).toBe(false)

    const { assembleInvoicePrint } = await import('@/features/invoices/Lib/assembleInvoicePrint')
    const resultsOn = async (jobId: string) =>
      (await assembleInvoicePrint(jobId, { content: 'all' }))?.inspectionResults ?? null
    expect((await resultsOn(billed.id))?.items).toHaveLength(1)
    expect(await resultsOn(open.id)).toBeNull()
  })

  it('names the seller on their inspections wherever the workshop reads them', async () => {
    const seller = await customer('Named Seller')
    const buyer = await customer('Named Buyer')
    const { id } = await car(seller.id)
    const bay = await db.workBay.create({
      data: { name: 'Bay 1', organizationId: home.organizationId },
    })
    const slot = {
      workBayId: bay.id,
      startDateTime: new Date('2030-01-07T09:00:00Z'),
      endDateTime: new Date('2030-01-07T10:00:00Z'),
    }
    const before = await inspection(id, { ...slot, publicToken: randomUUID() })
    const item = await db.inspectionItem.create({
      data: { inspectionId: before.id, name: 'Brakes', section: 'Front', condition: 'fail' },
    })
    await db.inspectionQuoteRequest.create({
      data: {
        inspectionId: before.id,
        organizationId: home.organizationId,
        status: 'pending',
        selectedItemIds: [item.id],
      } as never,
    })
    await db.statusReport.create({
      data: {
        organizationId: home.organizationId,
        inspectionId: before.id,
        title: 'Named report',
        publicToken: randomUUID(),
        status: 'sent',
        sentAt: new Date(),
      } as never,
    })
    await giveTo(id, buyer.id)
    const after = await inspection(id, slot)

    const { listShareLinks } = await import('@/features/share-links/Lib/listShareLinks.server')
    const links = await listShareLinks(home.organizationId, {
      status: 'all',
      kind: 'all',
      search: 'Named',
      page: 1,
      pageSize: 50,
    } as never)
    expect(links.rows.map((row) => [row.kind, row.customer]).sort()).toEqual([
      ['inspection', 'Named Seller'],
      ['statusReport', 'Named Seller'],
    ])

    const { getInspectionRows } = await import('@/features/inspections/Actions/getInspectionRows')
    const found = async (search: string) =>
      (await getInspectionRows({ search })).data?.rows.map((row) => row.id)
    expect(await found('Named Seller')).toEqual([before.id])
    expect(await found('Named Buyer')).toEqual([after.id])

    const { getBoardJobs } = await import('@/features/workboard/Actions/boardActions/assignments')
    const board = (await getBoardJobs('2030-01-07')).data ?? []
    const onBoard = (jobId: string) => board.find((j) => j.id === jobId)?.customerName
    expect(onBoard(before.id)).toBe('Named Seller')
    expect(onBoard(after.id)).toBe('Named Buyer')

    // The quote the seller asked for from their link is the seller's.
    const { getQuoteRequests } = await import('@/features/inspections/Actions/quoteRequestActions')
    const request = (await getQuoteRequests()).data?.find((r) => r.inspectionId === before.id)
    expect(request?.inspection.vehicle.customer?.name).toBe('Named Seller')
    const { createQuoteFromInspection } = await import(
      '@/features/inspections/Actions/inspectionActions'
    )
    const raised = await createQuoteFromInspection(before.id)
    expect(raised.error).toBeUndefined()
    const quote = await db.quote.findUnique({ where: { id: raised.data?.id } })
    expect(quote?.customerId).toBe(seller.id)
  })

  it('does not count what the seller owes as the new owner’s', async () => {
    const seller = await customer('Owing seller')
    const buyer = await customer('Owing buyer')
    const { id } = await car(seller.id)
    const theirs = await job(id, 'seller owes', { totalAmount: 300 })
    await giveTo(id, buyer.id)
    const own = await job(id, 'buyer owes', { totalAmount: 50 })
    const { getVehicleGlance } = await import('@/features/vehicles/Actions/getVehicleGlance')
    const glance = (await getVehicleGlance(id)).data
    expect(glance).toMatchObject({ unpaid: 50, unpaidJobIds: [own.id] })
    // The seller's job is still marked in the vehicle's list.
    expect(Object.keys(glance?.owed ?? {}).sort()).toEqual([theirs.id, own.id].sort())
  })

  it('does not show the buyer tyres the workshop stores for the seller', async () => {
    const seller = await customer('Tyre seller')
    const buyer = await customer('Tyre buyer')
    const { id } = await car(seller.id)
    await db.appSetting.createMany({
      data: [{ ...home, key: 'tireHotel.enabled', value: 'true' }],
      skipDuplicates: true,
    })
    const mine = { organizationId: home.organizationId }
    await db.tireSet.create({
      data: { ...home, vehicleId: id, customerId: seller.id, status: 'stored' } as never,
    })
    await giveTo(id, buyer.id)
    const { ofCustomer } = await import('@/lib/service-record')
    const setsOf = (customerId: string) =>
      db.tireSet.count({ where: { ...mine, ...ofCustomer(customerId) } })
    expect(await setsOf(buyer.id)).toBe(0)
    expect(await setsOf(seller.id)).toBe(1)
    who.customerId = buyer.id
    expect((await portal.getPortalVehicleTires(id)).data).toEqual([])
  })
})

describe('the other ways an owner changes', () => {
  it('keeps the history with the old owner when the owner is taken off', async () => {
    const seller = await customer('Cleared')
    const { id } = await car(seller.id)
    await job(id, 'done')
    await job(id, 'open', { status: 'pending' })
    await giveTo(id, '')
    expect(await onCustomerPage(seller.id)).toEqual(['done'])
  })

  it('gives a vehicle that had no owner its history with its first one', async () => {
    const first = await customer('First owner')
    const { id } = await car(null)
    const done = await job(id, 'done')
    await giveTo(id, first.id)
    expect(await onCustomerPage(first.id)).toEqual(['done'])
    expect((await db.serviceRecord.findUnique({ where: { id: done.id } }))?.customerId).toBeNull()
  })

  it('loses and doubles nothing when the vehicle goes back to the first owner', async () => {
    const a = await customer('A')
    const b = await customer('B')
    const { id } = await car(a.id)
    await job(id, 'for A')
    await job(id, 'open', { status: 'pending' })
    const ofA = await inspection(id)
    await giveTo(id, b.id)
    await job(id, 'for B')
    const ofB = await inspection(id)
    await giveTo(id, a.id)
    await job(id, 'for A again')

    expect(await onCustomerPage(a.id)).toEqual(['for A', 'for A again', 'open'])
    expect(await onCustomerPage(b.id)).toEqual(['for B'])
    expect((await inPortal(a.id, id)).history).toEqual(['for A', 'for A again', 'open'])
    expect((await inPortal(a.id, id)).inspections).toEqual([ofA.id])
    expect((await inPortal(b.id, id)).inspections).toEqual([ofB.id])
  })

  it('leaves the history alone when the vehicle is saved without a new owner', async () => {
    const a = await customer('Unchanged')
    const { id } = await car(a.id)
    const done = await job(id, 'done')
    await vehicles.updateVehicle({ id, customerId: a.id, color: 'Blue' })
    await vehicles.updateVehicle({ id, color: 'Red' })
    expect((await db.serviceRecord.findUnique({ where: { id: done.id } }))?.customerId).toBeNull()
  })
})

describe('other workshops and deleted customers', () => {
  it('cannot be reached from another workshop', async () => {
    const seller = await customer('Isolated seller')
    const intruder = await customer('Intruder', other)
    const { id } = await car(seller.id)
    const done = await job(id, 'done')
    who.userId = other.userId
    who.organizationId = other.organizationId
    const result = await vehicles.updateVehicle({ id, customerId: intruder.id })
    expect(result.success).toBe(false)
    // Not from inside the transaction either.
    const { keepHistoryWithOwner } = await import('@/features/vehicles/Lib/ownerHistory.server')
    await db.$transaction((tx) =>
      keepHistoryWithOwner(tx, { ...other, vehicleId: id, newOwnerId: intruder.id })
    )
    expect((await db.serviceRecord.findUnique({ where: { id: done.id } }))?.customerId).toBeNull()
    expect(await owners.keptInspectionOwner(other.organizationId, 'any', id)).toBeNull()
  })

  it('will not delete a seller whose jobs would then be the buyer’s', async () => {
    const seller = await customer('Deleted seller')
    const buyer = await customer('Deleted buyer')
    const { id } = await car(seller.id)
    await job(id, 'done')
    await giveTo(id, buyer.id)

    const refused = await customers.deleteCustomer(seller.id)
    expect(refused.success).toBe(false)
    expect(refused.error).toContain('Deleted seller')
    expect((await customers.deleteCustomers([seller.id])).success).toBe(false)
    expect(await onCustomerPage(seller.id)).toEqual(['done'])
    // Both at once leaves nobody to hand the jobs to.
    expect((await customers.deleteCustomers([seller.id, buyer.id])).success).toBe(true)
  })

  it('leaves a deleted seller’s inspection with nobody', async () => {
    const seller = await customer('Gone')
    const buyer = await customer('Stays')
    const { id } = await car(seller.id)
    const before = await inspection(id)
    await giveTo(id, buyer.id)
    expect((await customers.deleteCustomer(seller.id)).success).toBe(true)
    expect((await inPortal(buyer.id, id)).inspections).toEqual([])
    expect(
      await owners.inspectionCustomer(
        home.organizationId,
        { id: before.id, vehicleId: id },
        { name: 'Stays' },
        { name: true }
      )
    ).toBeNull()
  })
})
