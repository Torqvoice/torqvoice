// @vitest-environment node
/**
 * What an invoice shows of a job that goes on after the link was shared.
 *
 * It follows the job, observations and all, until it is paid or locked. Then
 * it stays as it was, except that observations written on a paid job still
 * join it for as long as the invoice is not locked.
 */
import { beforeEach, expect, it, vi } from 'vitest'

const db = {
  serviceRecord: { findUnique: vi.fn() },
  appSetting: { findMany: vi.fn<(...args: any[]) => Promise<any[]>>() },
  organization: { findUnique: vi.fn() },
  vehicleFinding: { findMany: vi.fn() },
  documentDesign: { findFirst: vi.fn() },
}
vi.mock('@/features/meters/Lib/meters.server', () => ({
  printableMeterReadings: async () => [],
  activeMeterTypes: async () => [],
}))
vi.mock('@/features/equipment/Lib/equipmentPrint.server', () => ({
  NO_EQUIPMENT: { job: [], vehicle: [] },
  printableEquipment: async () => ({ job: [], vehicle: [] }),
}))
vi.mock('@/lib/db', () => ({ db }))
vi.mock('@/features/custom-fields/Lib/getCustomFieldsForPrint', () => ({
  getCustomFieldsForPrint: async () => [],
  getRecordCustomFieldsForPrint: async () => [],
}))
vi.mock('@/features/invoice-designer/Lib/designRules.server', () => ({
  designRuleSubjectOf: () => ({}),
  findRuleDesign: async () => null,
}))
vi.mock('@/features/signatures/Lib/memberSignature.server', () => ({
  memberSignatureDataUri: async () => undefined,
}))
vi.mock('@/features/condition-map/Lib/loadMarks.server', () => ({
  loadVisitConditionMap: async () => null,
  loadMarkTypeRows: async () => [],
}))

const { assembleInvoicePrint } = await import('@/features/invoices/Lib/assembleInvoicePrint')
const { buildIssuedInvoiceData } = await import('@/features/invoices/Lib/issueInvoice')

const SHARED_AT = new Date('2026-09-25T10:00:00Z')
const BEFORE = new Date('2026-09-25T09:00:00Z')
const LATER = new Date('2026-09-25T15:00:00Z')

const finding = (description: string, createdAt: Date, over: Record<string, unknown> = {}) => ({
  description,
  severity: 'needs_work',
  notes: null,
  faultCode: null,
  faultMeaning: null,
  createdAt,
  ...over,
})

const record = (over: Record<string, unknown> = {}): any => ({
  id: 'rec-1',
  organizationId: 'org-1',
  vehicleId: 'veh-1',
  status: 'in_progress',
  title: 'Service',
  totalAmount: 100,
  cost: 100,
  manuallyPaid: false,
  issuedAt: null,
  issuedData: null,
  editUnlockedAt: null,
  partItems: [],
  laborItems: [],
  attachments: [],
  payments: [],
  customer: { name: 'Alex Carter', invoiceDesignId: null },
  vehicle: null,
  createdBy: { id: 'user-1', name: 'Kari' },
  ...over,
})

/** What is on the job now, answered the way the database would: by date, newest first. */
let onJob: ReturnType<typeof finding>[] = []

/** Shares the job with these observations, and returns the record that leaves behind. */
async function share(sent: ReturnType<typeof finding>[], over: Record<string, unknown> = {}) {
  onJob = sent
  db.serviceRecord.findUnique.mockResolvedValue(record())
  const live = await assembleInvoicePrint('rec-1', { mode: 'live', inspectionResults: 'rows' })
  // Through JSON, as the column stores it.
  return record({
    issuedAt: SHARED_AT,
    sentAt: SHARED_AT,
    issuedData: JSON.parse(JSON.stringify(buildIssuedInvoiceData(live!))),
    ...over,
  })
}

const LOCK_WHEN_SENT = [
  { key: 'invoice.lockEnabled', value: 'true' },
  { key: 'invoice.lockTrigger', value: 'sent' },
]

const printed = async (job: any) => {
  db.serviceRecord.findUnique.mockResolvedValue(job)
  return (await assembleInvoicePrint('rec-1'))?.data.findings?.map((f) => f.description)
}

beforeEach(() => {
  vi.clearAllMocks()
  onJob = []
  db.organization.findUnique.mockResolvedValue({ name: 'Shop', portalSlug: null })
  db.documentDesign.findFirst.mockResolvedValue(null)
  db.appSetting.findMany.mockResolvedValue([])
  db.vehicleFinding.findMany.mockImplementation(async ({ where }: any) =>
    onJob
      .filter((f) => !where.createdAt || f.createdAt > where.createdAt.gt)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map(({ createdAt: _createdAt, ...row }) => row)
  )
})

it('follows a shared job: observations added, reworded and removed, and the customer', async () => {
  const shared = await share([finding('Worn pads', BEFORE), finding('Loose cap', BEFORE)])

  onJob = [
    finding('Worn front pads', BEFORE),
    finding('Oil leak', LATER),
    finding('Catalyst', LATER, { faultCode: 'P0420', faultMeaning: 'Efficiency low' }),
  ]
  const moved = {
    ...shared,
    // Part paid is still open.
    payments: [{ amount: 40, date: LATER, method: 'cash' }],
    customer: { name: 'Alex Carter', address: 'New street 2', invoiceDesignId: null },
  }
  const lines = await printed(moved)

  expect(lines).toHaveLength(3)
  expect(lines).toEqual(expect.arrayContaining(['Worn front pads', 'Oil leak']))
  expect(lines?.some((line) => line.includes('P0420'))).toBe(true)
  expect((await assembleInvoicePrint('rec-1'))?.data.customer?.address).toBe('New street 2')
})

it('keeps what it said when it was paid, and takes observations added since', async () => {
  const paid = await share([finding('Worn pads', BEFORE), finding('Oil leak', BEFORE)], {
    manuallyPaid: true,
  })

  // One was reworded and one was deleted from the vehicle.
  onJob = [finding('Worn pads, reworded', BEFORE), finding('Cracked belt', LATER)]

  expect(await printed(paid)).toEqual(['Cracked belt', 'Worn pads', 'Oil leak'])
})

it('keeps an observation that was put on another work order', async () => {
  onJob = [finding('Worn pads', BEFORE)]
  await printed(record())

  // Open, or on a job other than this one.
  expect(db.vehicleFinding.findMany.mock.lastCall?.[0].where).toMatchObject({
    serviceRecordId: 'rec-1',
    OR: [{ status: { not: 'resolved' } }, { resolvedServiceRecordId: { not: 'rec-1' } }],
  })
})

it('takes nothing new once the invoice is locked or cancelled', async () => {
  const pads = finding('Worn pads', BEFORE)
  const shared = await share([pads])
  onJob = [pads, finding('Oil leak', LATER)]

  expect(await printed({ ...shared, status: 'cancelled' })).toEqual(['Worn pads'])
  expect(await printed({ ...shared, eInvoices: [{ id: 'e1' }] })).toEqual(['Worn pads'])

  db.appSetting.findMany.mockResolvedValue(LOCK_WHEN_SENT)
  expect(await printed(shared)).toEqual(['Worn pads'])
})

it('follows the job again while a locked invoice is reopened', async () => {
  const pads = finding('Worn pads', BEFORE)
  const shared = await share([pads])
  onJob = [pads, finding('Oil leak', LATER)]
  db.appSetting.findMany.mockResolvedValue(LOCK_WHEN_SENT)

  const lines = await printed({ ...shared, editUnlockedAt: LATER })
  expect(lines).toEqual(expect.arrayContaining(['Worn pads', 'Oil leak']))
})

it('prints an observation once when an old invoice was frozen after it was dated', async () => {
  // Freezing an older invoice dates it to when it was sent, so an observation
  // it kept can be newer than the date it carries.
  const paid = await share([finding('Worn pads', LATER)], { manuallyPaid: true })

  expect(await printed(paid)).toEqual(['Worn pads'])
})
