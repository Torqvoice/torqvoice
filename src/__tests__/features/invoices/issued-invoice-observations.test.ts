// @vitest-environment node
/**
 * Observations written on a job after its invoice went out.
 *
 * Sharing the link issues the invoice, often while the work is still going
 * on. The sheet keeps the observations it went out with, and the ones added
 * to the job afterwards join them for as long as the invoice can be edited.
 */
import { beforeEach, expect, it, vi } from 'vitest'

const db = {
  serviceRecord: { findUnique: vi.fn() },
  appSetting: { findMany: vi.fn() },
  organization: { findUnique: vi.fn() },
  vehicleFinding: { findMany: vi.fn() },
  documentDesign: { findFirst: vi.fn() },
}
const getInvoiceLockState = vi.fn()
vi.mock('@/lib/document-lock.server', () => ({ getInvoiceLockState }))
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

/* eslint-disable @typescript-eslint/no-explicit-any */

const ISSUED_AT = new Date('2026-09-25T10:00:00Z')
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

/** Issues the job with these observations, and returns the record that leaves behind. */
async function issue(sent: ReturnType<typeof finding>[]) {
  onJob = sent
  db.serviceRecord.findUnique.mockResolvedValue(record())
  const live = await assembleInvoicePrint('rec-1', { mode: 'live', inspectionResults: 'rows' })
  // Through JSON, as the column stores it.
  return record({
    issuedAt: ISSUED_AT,
    issuedData: JSON.parse(JSON.stringify(buildIssuedInvoiceData(live!))),
  })
}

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
  getInvoiceLockState.mockResolvedValue({ locked: false, reason: null, unlockedAt: null })
  db.vehicleFinding.findMany.mockImplementation(async ({ where }: any) =>
    onJob
      .filter((f) => !where.createdAt || f.createdAt > where.createdAt.gt)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map(({ createdAt: _createdAt, ...row }) => row)
  )
})

it('prints the observations added to the job after the link was shared', async () => {
  const pads = finding('Worn pads', BEFORE)
  const issued = await issue([pads])

  onJob = [
    pads,
    finding('Oil leak', LATER),
    finding('Catalyst', LATER, { faultCode: 'P0420', faultMeaning: 'Efficiency low' }),
  ]
  const lines = await printed(issued)

  expect(lines).toHaveLength(3)
  expect(lines).toEqual(expect.arrayContaining(['Worn pads', 'Oil leak']))
  expect(lines?.some((line) => line.includes('P0420'))).toBe(true)
})

it('keeps an observation it went out with after that is changed or removed on the vehicle', async () => {
  const issued = await issue([finding('Worn pads', BEFORE), finding('Oil leak', BEFORE)])

  onJob = [finding('Worn pads, reworded', BEFORE)]

  expect(await printed(issued)).toEqual(['Worn pads', 'Oil leak'])
})

it('takes nothing new once the invoice is locked or cancelled', async () => {
  const pads = finding('Worn pads', BEFORE)
  const issued = await issue([pads])
  onJob = [pads, finding('Oil leak', LATER)]

  getInvoiceLockState.mockResolvedValue({ locked: true, reason: 'sent', unlockedAt: null })
  expect(await printed(issued)).toEqual(['Worn pads'])

  getInvoiceLockState.mockResolvedValue({ locked: false, reason: null, unlockedAt: null })
  expect(await printed({ ...issued, status: 'cancelled' })).toEqual(['Worn pads'])
})

it('prints an observation once when an old invoice was frozen after it was dated', async () => {
  // Freezing an older invoice dates it to when it was sent, so an observation
  // it kept can be newer than the date it carries.
  const issued = await issue([finding('Worn pads', LATER)])

  expect(await printed(issued)).toEqual(['Worn pads'])
})
