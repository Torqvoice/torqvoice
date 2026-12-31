/**
 * @vitest-environment node
 *
 * The payments on an invoice name their month in the invoice's language, on
 * the workshop's day. They read "1 April 2026" under Norwegian labels while
 * every other date on the sheet was in Norwegian.
 */
import { describe, expect, it, vi } from 'vitest'
import { buildInvoicePrintSpec } from '@/features/invoice-designer/Pdf/buildInvoicePrint'
import { loadPrintLabels } from '@/features/invoice-designer/Pdf/printLabels'

const db = {
  serviceRecord: { findUnique: vi.fn() },
  appSetting: {
    findMany: vi.fn(async () => [
      { key: 'workshop.dateFormat', value: 'd MMMM yyyy' },
      { key: 'workshop.timezone', value: 'Pacific/Auckland' },
    ]),
  },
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
vi.mock('@/features/inspections/Lib/linkedInspectionResults.server', () => ({
  inspectionResultsFor: async () => null,
}))

const { assembleInvoicePrint } = await import('@/features/invoices/Lib/assembleInvoicePrint')

const PAID_AT = new Date('2026-03-31T20:00:00Z')
const record = {
  id: 'rec-1',
  organizationId: 'org-1',
  vehicleId: 'veh-1',
  customerId: null,
  inspectionId: 'insp-1',
  designId: null,
  title: 'Service',
  type: 'repair',
  serviceDate: PAID_AT,
  invoiceNumber: '2026-0042',
  totalAmount: 100,
  cost: 100,
  manuallyPaid: false,
  partItems: [],
  laborItems: [],
  attachments: [],
  payments: [
    { amount: 60, date: PAID_AT, method: 'card' },
    { amount: -10, date: PAID_AT, method: 'cash' },
  ],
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
}

async function printed(locale: string) {
  db.serviceRecord.findUnique.mockResolvedValue(record)
  const assembly = await assembleInvoicePrint('rec-1')
  if (!assembly) throw new Error('no assembly')
  return JSON.stringify(
    buildInvoicePrintSpec({
      data: assembly.data,
      invoiceSettings: assembly.invoiceSettings,
      paymentSummary: assembly.paymentSummary,
      labels: await loadPrintLabels(locale, assembly.labelSettings),
      locale,
    })
  )
}

describe('the payments listed on an invoice', () => {
  // Paid at 20:00 UTC on 31 March, which is 1 April at the workshop.
  it.each([
    ['nb', '1 april 2026 (Kort)', '1 april 2026 (Kontant)'],
    ['fr', '1 avril 2026', '1 avril 2026'],
    ['en', '1 April 2026 (Card)', 'Refund 1 April 2026 (Cash)'],
  ])('name the month in the language of the invoice: %s', async (locale, payment, refund) => {
    const text = await printed(locale)
    expect(text).toContain(payment)
    expect(text).toContain(refund)
    if (locale !== 'en') expect(text).not.toContain('April')
  })
})
