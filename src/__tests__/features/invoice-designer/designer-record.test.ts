/**
 * The document the designer is opened with: only this workshop's own, read
 * with everything it could print, its design the one it resolves to today,
 * and nothing in it that no document prints.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  serviceRecord: { findFirst: vi.fn() },
  organization: { findUnique: vi.fn() },
  documentDesign: { findFirst: vi.fn(), findMany: vi.fn() },
}))
vi.mock('@/lib/db', () => ({ db }))
vi.mock('@/i18n/locale-from-request', () => ({ resolveDocumentLocale: async () => 'en' }))
vi.mock('@/lib/features', () => ({ getFeatures: async () => ({ brandingRemoved: true }) }))
vi.mock('@/features/condition-map/Lib/loadMarks.server', () => ({
  visitConditionMapIn: async () => undefined,
}))
vi.mock('@/features/invoices/Lib/telegramQr', () => ({
  documentCustomerId: () => null,
  telegramQrForPrint: async () => null,
}))
const assembleInvoicePrint = vi.hoisted(() => vi.fn())
vi.mock('@/features/invoices/Lib/assembleInvoicePrint', async (original) => ({
  ...(await original<typeof import('@/features/invoices/Lib/assembleInvoicePrint')>()),
  assembleInvoicePrint,
}))
const assembleQuotePrint = vi.hoisted(() => vi.fn())
vi.mock('@/features/quotes/Pdf/assembleQuotePrint', () => ({
  assembleQuotePrint,
  quoteNumberOf: (q: { quoteNumber: string }) => q.quoteNumber,
}))
const assembleCertificatePrint = vi.hoisted(() => vi.fn())
vi.mock('@/features/inspections/Pdf/assembleCertificatePrint', () => ({ assembleCertificatePrint }))
vi.mock('@/features/inspections/Pdf/certificateDesign', () => ({
  certificateDesignFrozen: async () => true,
}))

import { loadDesignerRecord } from '@/features/invoice-designer/Lib/designerRecord.server'
import { resolveLiveDesign } from '@/features/invoices/Lib/assembleInvoicePrint'

const ORG = 'org-1'
const admin = { organizationId: ORG, isAdmin: true }

const line = {
  partNumber: 'BP-1',
  name: 'Brake pads',
  quantity: 1,
  unitPrice: 100,
  total: 100,
  unitCost: 'SECRET cost',
}

function assembly(record: Record<string, unknown> = {}, over: Record<string, unknown> = {}) {
  const full = {
    id: 'rec-1',
    organizationId: ORG,
    invoiceNumber: '2026-1099',
    publicToken: 'tok',
    designId: null,
    vehicleId: 'veh-1',
    status: 'completed',
    attachments: [],
    customer: { name: 'Nordvik', invoiceDesignId: null },
    vehicle: null,
    internalNotes: 'SECRET notes',
    issuedData: { secret: 'SECRET issue' },
    ...record,
  }
  return {
    record: full,
    organizationId: ORG,
    org: { name: 'Workshop', portalSlug: null },
    settingsMap: {},
    designFrozen: true,
    data: {
      ...full,
      partItems: [line],
      laborItems: [],
      diagnosticNotes: 'SECRET diagnosis',
      customer: { name: 'Nordvik' },
    },
    workshop: { name: 'Workshop' },
    invoiceSettings: {},
    signer: { name: '' },
    labelSettings: {},
    inspectionResults: null,
    ...over,
  }
}

const design = (id: string, name: string) => ({ id, name, layout: {}, template: {} })

beforeEach(() => {
  vi.clearAllMocks()
  db.serviceRecord.findFirst.mockImplementation(async ({ where }) =>
    where.id === 'rec-1' && where.organizationId === ORG ? { id: 'rec-1' } : null
  )
  db.documentDesign.findFirst.mockResolvedValue(null)
  db.documentDesign.findMany.mockResolvedValue([])
  db.organization.findUnique.mockResolvedValue({ portalSlug: null })
  assembleInvoicePrint.mockResolvedValue(assembly())
})

describe('which record opens', () => {
  it('asks for an invoice by its id and the workshop’s', async () => {
    expect((await loadDesignerRecord('invoice', 'rec-1', admin))?.number).toBe('2026-1099')
    expect(db.serviceRecord.findFirst.mock.calls[0][0].where).toEqual({
      id: 'rec-1',
      organizationId: ORG,
    })
  })

  it('is no record when the invoice is another workshop’s or does not exist', async () => {
    const other = { organizationId: 'org-2', isAdmin: true }
    expect(await loadDesignerRecord('invoice', 'rec-1', other)).toBeNull()
    expect(await loadDesignerRecord('invoice', 'nope', admin)).toBeNull()
    expect(assembleInvoicePrint).not.toHaveBeenCalled()
  })

  it('looks quotes and inspections up inside the workshop too', async () => {
    assembleQuotePrint.mockResolvedValue(null)
    assembleCertificatePrint.mockResolvedValue(null)
    expect(await loadDesignerRecord('quote', 'q-1', admin)).toBeNull()
    expect(await loadDesignerRecord('certificate', 'i-1', admin)).toBeNull()
    expect(assembleQuotePrint).toHaveBeenCalledWith('q-1', ORG, 'en', { content: 'all' })
    expect(assembleCertificatePrint).toHaveBeenCalledWith(
      expect.objectContaining({ inspectionId: 'i-1', organizationId: ORG })
    )
  })

  it('reads everything the document could print, not only what its design prints', async () => {
    await loadDesignerRecord('invoice', 'rec-1', admin)
    expect(assembleInvoicePrint).toHaveBeenCalledWith('rec-1', {
      content: 'all',
      inspectionResults: 'rows',
    })
  })

  it('builds the way back itself, and has none for a document that is not shared', async () => {
    expect((await loadDesignerRecord('invoice', 'rec-1', admin))?.backPath).toBe(
      '/share/invoice/org-1/tok'
    )
    assembleInvoicePrint.mockResolvedValue(assembly({ publicToken: null }))
    expect((await loadDesignerRecord('invoice', 'rec-1', admin))?.backPath).toBeNull()
  })

  it('sends nothing the sheet does not print', async () => {
    expect(JSON.stringify(await loadDesignerRecord('invoice', 'rec-1', admin))).not.toContain(
      'SECRET'
    )
  })

  it('shows a defect’s photos by address, and only this workshop’s own', async () => {
    const item = (id: string, condition: string, imageUrls: string[]) => ({
      id,
      name: id,
      section: 'Brakes',
      condition,
      notes: null,
      sortOrder: 1,
      imageUrls,
    })
    const own = '/api/protected/files/org-1/services/a.jpg'
    assembleInvoicePrint.mockResolvedValue(
      assembly(
        {},
        {
          inspectionResults: {
            severityScale: 'eu',
            country: null,
            items: [
              item('bad', 'fail', [own, '/api/protected/files/org-2/services/b.jpg']),
              item('fine', 'pass', [own]),
            ],
          },
        }
      )
    )
    const record = await loadDesignerRecord('invoice', 'rec-1', admin)
    const input = record?.content.type === 'invoice' ? record.content.input : null
    expect(input?.inspectionResults?.itemPhotos).toEqual({ bad: [{ dataUri: own }] })
  })
})

describe('which design it resolves to', () => {
  const resolve = (designId: string | null, customer: string | null, vehicleId: string | null) =>
    resolveLiveDesign(ORG, {}, { designId, vehicleId }, customer)

  it('takes the invoice’s own, then the customer’s, then the rule’s, then the default', async () => {
    db.documentDesign.findFirst.mockImplementation(async ({ where }) =>
      where.organizationId === ORG && where.documentType === 'invoice'
        ? design(where.id, `Design ${where.id}`)
        : null
    )
    expect(await resolve('own', 'cust', 'veh')).toMatchObject({ id: 'own', name: 'Design own' })
    expect(await resolve(null, 'cust', 'veh')).toMatchObject({ id: 'cust', name: 'Design cust' })
    db.documentDesign.findMany.mockResolvedValue([
      { ...design('rule', 'Counter sales'), autoRule: 'parts_sale' },
    ])
    expect(await resolve(null, null, null)).toMatchObject({ id: 'rule', name: 'Counter sales' })
    expect(await resolve(null, null, 'veh')).toMatchObject({ id: null, name: null })
  })

  it('does not trust a design that is not this workshop’s', async () => {
    expect(await resolve('foreign', null, 'veh')).toMatchObject({ id: null })
  })
})

describe('updating a locked invoice’s look', () => {
  it('hands back no choice for one that follows its customer, rule or default', async () => {
    db.documentDesign.findFirst.mockResolvedValue(design('cust', 'Fleet'))
    assembleInvoicePrint.mockResolvedValue(
      assembly({ customer: { name: 'Nordvik', invoiceDesignId: 'cust' } })
    )
    const record = await loadDesignerRecord('invoice', 'rec-1', admin)
    expect(record?.design).toEqual({ id: 'cust', name: 'Fleet' })
    expect(record?.update).toEqual({ designId: null })
  })

  it('hands back the invoice’s own choice for one that is pinned', async () => {
    db.documentDesign.findFirst.mockResolvedValue(design('own', 'Own'))
    assembleInvoicePrint.mockResolvedValue(assembly({ designId: 'own' }))
    expect((await loadDesignerRecord('invoice', 'rec-1', admin))?.update).toEqual({
      designId: 'own',
    })
  })

  it('is not offered for a choice the invoice does not resolve to', async () => {
    assembleInvoicePrint.mockResolvedValue(assembly({ designId: 'unreadable' }))
    expect((await loadDesignerRecord('invoice', 'rec-1', admin))?.update).toBeNull()
  })

  it.each([
    ['a member who is no admin', {}, {}, { ...admin, isAdmin: false }],
    ['a cancelled invoice', { status: 'cancelled' }, {}, admin],
    ['an invoice that prints live', {}, { designFrozen: false }, admin],
  ])('is not offered to or for %s', async (_what, record, over, viewer) => {
    assembleInvoicePrint.mockResolvedValue(assembly(record, over))
    expect((await loadDesignerRecord('invoice', 'rec-1', viewer))?.update).toBeNull()
  })

  it('is never offered for a certificate, which stays as completed', async () => {
    assembleCertificatePrint.mockResolvedValue({
      inspection: {
        id: 'insp-0001',
        certificateNumber: 'CERT-1',
        publicToken: 't',
        items: [],
        attachments: [],
        vehicle: { customer: { name: 'Nordvik' } },
      },
      settingsMap: {},
      source: null,
      input: { data: { id: 'insp-0001', items: [] } },
    })
    expect(await loadDesignerRecord('certificate', 'insp-0001', admin)).toMatchObject({
      locked: true,
      update: null,
      design: null,
      number: 'CERT-1',
      backPath: '/share/inspection/org-1/t',
    })
  })
})
