/**
 * @vitest-environment node
 *
 * An invoice read for the designer: which ones are really locked, and what
 * is read beyond what today's design prints. A locked invoice is its issued
 * content, so nothing of today's vehicle or inspection is ever lent to it.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = {
  serviceRecord: { findUnique: vi.fn() },
  appSetting: { findMany: vi.fn(async () => []) },
  organization: { findUnique: vi.fn(async () => ({ name: 'Shop', portalSlug: null })) },
  vehicleFinding: { findMany: vi.fn(async () => []) },
  documentDesign: { findFirst: vi.fn(async () => null) },
}
vi.mock('@/lib/db', () => ({ db }))
vi.mock('@/lib/features', () => ({ getFeatures: async () => ({ customFields: true }) }))
vi.mock('@/features/meters/Lib/meters.server', () => ({ printableMeterReadings: async () => [] }))
vi.mock('@/features/equipment/Lib/equipmentPrint.server', () => ({
  NO_EQUIPMENT: { job: [], vehicle: [] },
  printableEquipment: async () => ({ job: [], vehicle: [] }),
}))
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
const results = {
  severityScale: 'eu' as const,
  country: null,
  items: [
    { id: 'c1', name: 'Hose', section: 'Brakes', condition: 'fail', notes: null, sortOrder: 1 },
  ],
}
const loadLinkedInspectionResults = vi.fn(async () => results)
const inspectionResultsFor = vi.fn(async () => null)
vi.mock('@/features/inspections/Lib/linkedInspectionResults.server', () => ({
  inspectionResultsFor: (...args: unknown[]) => inspectionResultsFor(...(args as [])),
  loadLinkedInspectionResults: (...args: unknown[]) => loadLinkedInspectionResults(...(args as [])),
  loadDefectPhotos: async () => undefined,
}))
const PHOTO = { beside: { src: 'data:image/jpeg;base64,AAA', aspect: 1.5 } }
const vehiclePhotoForDesigner = vi.fn(async () => PHOTO)
const vehiclePhotoForDesign = vi.fn(async () => ({}))
vi.mock('@/features/invoice-designer/Lib/vehiclePhoto.server', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  vehiclePhotoForDesigner: (...args: unknown[]) => vehiclePhotoForDesigner(...(args as [])),
  vehiclePhotoForDesign: (...args: unknown[]) => vehiclePhotoForDesign(...(args as [])),
}))

const { assembleInvoicePrint } = await import('@/features/invoices/Lib/assembleInvoicePrint')
const { getDefaultInvoiceLayout } = await import('@/features/settings/Schema/invoiceLayoutSchema')

const ISSUED_AT = new Date('2026-11-24T10:00:00Z')
const record = (over: Record<string, unknown> = {}) => ({
  id: 'rec-1',
  organizationId: 'org-1',
  vehicleId: 'veh-1',
  customerId: null,
  inspectionId: 'insp-1',
  designId: null,
  title: 'Service',
  type: 'repair',
  serviceDate: ISSUED_AT,
  invoiceNumber: '2026-0042',
  totalAmount: 100,
  cost: 100,
  manuallyPaid: false,
  partItems: [],
  laborItems: [],
  attachments: [],
  payments: [],
  technician: null,
  customer: { name: 'Alex Carter today', invoiceDesignId: null },
  vehicle: { make: 'Volvo', model: 'FH', year: 2020, mileage: 1, customer: null },
  issuedAt: null,
  issuedData: null,
  editUnlockedAt: null,
  sentAt: null,
  issuedDesignSnapshot: null,
  issuedLogoSnapshot: null,
  issuedSignatureSnapshot: null,
  issuedVehiclePhotoSnapshot: null,
  createdBy: null,
  ...over,
})

const issued = (over: Record<string, unknown> = {}) =>
  record({
    manuallyPaid: true,
    issuedAt: ISSUED_AT,
    issuedData: {
      version: 1,
      workshop: { name: 'Shop', address: '', phone: '', email: '' },
      invoiceSettings: {},
      serviceType: 'automotive',
      customer: { name: 'Alex Carter as sent' },
      vehicle: { make: 'Volvo', model: 'FH', year: 2020 },
    },
    issuedDesignSnapshot: { layout: getDefaultInvoiceLayout(), template: {} },
    ...over,
  })

const open = async (row: unknown, content?: 'all') => {
  db.serviceRecord.findUnique.mockResolvedValue(row)
  const assembly = await assembleInvoicePrint('rec-1', {
    content,
    inspectionResults: content ? 'rows' : 'print',
  })
  if (!assembly) throw new Error('no assembly')
  return assembly
}

beforeEach(() => vi.clearAllMocks())

describe('which invoices are locked to their look', () => {
  it('is one that was issued with a design', async () => {
    const assembly = await open(issued())
    expect(assembly.issuedAt).toEqual(ISSUED_AT)
    expect(assembly.designFrozen).toBe(true)
    expect(assembly.data.customer?.name).toBe('Alex Carter as sent')
  })

  it.each([
    ['a draft', record()],
    ['one sent before issuing existed, which prints live', record({ sentAt: ISSUED_AT })],
    ['one an owner reopened', issued({ editUnlockedAt: new Date('2026-11-25T10:00:00Z') })],
    ['one whose frozen design is gone', issued({ issuedDesignSnapshot: null })],
  ])('is not %s', async (_what, row) => {
    expect((await open(row)).designFrozen).toBe(false)
  })
})

describe('what is read for the designer', () => {
  it('reads an open invoice’s inspection and photo although its design prints neither', async () => {
    const assembly = await open(record(), 'all')
    expect(assembly.inspectionResults).toEqual(results)
    expect(assembly.data.vehiclePhoto).toEqual(PHOTO)
    expect(loadLinkedInspectionResults).toHaveBeenCalledWith('org-1', 'veh-1', 'insp-1', {
      photos: false,
      customerId: null,
    })
  })

  it('reads them only there: a print asks the design first', async () => {
    await open(record())
    expect(loadLinkedInspectionResults).not.toHaveBeenCalled()
    expect(vehiclePhotoForDesigner).not.toHaveBeenCalled()
    expect(inspectionResultsFor).toHaveBeenCalled()
    expect(vehiclePhotoForDesign).toHaveBeenCalled()
  })

  it('lends a locked invoice none of today’s inspection or photo', async () => {
    const assembly = await open(issued(), 'all')
    expect(assembly.inspectionResults ?? null).toBeNull()
    expect(assembly.data.vehiclePhoto).toBeUndefined()
    expect(loadLinkedInspectionResults).not.toHaveBeenCalled()
    expect(vehiclePhotoForDesigner).not.toHaveBeenCalled()
  })
})
