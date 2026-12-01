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

import { mayReadDesignerRecord } from '@/features/invoice-designer/Lib/designerAccess'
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

  it('goes back to the document in the app, never to the page the customer sees', async () => {
    expect((await loadDesignerRecord('invoice', 'rec-1', admin))?.backPath).toBe(
      '/vehicles/veh-1/service/rec-1'
    )
    assembleInvoicePrint.mockResolvedValue(assembly({ vehicleId: null }))
    expect((await loadDesignerRecord('invoice', 'rec-1', admin))?.backPath).toBe('/sales/rec-1')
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

describe('who may open a document', () => {
  const role = (permissions: { action: string; subject: string }[], isAdmin = false) => ({
    customRole: { isAdmin, permissions },
  })

  it('takes a member with no role for one with no permissions, as withAuth does', () => {
    expect(mayReadDesignerRecord('member', { customRole: null }, 'invoice')).toBe(false)
    expect(mayReadDesignerRecord('member', null, 'quote')).toBe(false)
  })

  it('lets in owners, admins, admin roles and a role that may read it', () => {
    expect(mayReadDesignerRecord('owner', { customRole: null }, 'invoice')).toBe(true)
    expect(mayReadDesignerRecord('super_admin', null, 'invoice')).toBe(true)
    expect(mayReadDesignerRecord('member', role([], true), 'invoice')).toBe(true)
    const quotes = role([{ action: 'read', subject: 'quotes' }])
    expect(mayReadDesignerRecord('member', quotes, 'quote')).toBe(true)
    expect(mayReadDesignerRecord('member', quotes, 'invoice')).toBe(false)
  })
})

describe('a certificate’s photos', () => {
  it('gives the defects theirs before the checks that passed', async () => {
    const check = (id: string, condition: string, sortOrder: number) => ({
      id,
      name: id,
      section: 'Brakes',
      condition,
      notes: null,
      sortOrder,
      imageUrls: [1, 2, 3].map((n) => `/api/protected/files/org-1/services/${id}-${n}.jpg`),
    })
    const items = [
      ...Array.from({ length: 14 }, (_, i) => check(`ok-${i}`, 'pass', i)),
      check('worn', 'fail', 99),
    ]
    assembleCertificatePrint.mockResolvedValue({
      inspection: {
        id: 'insp-1',
        certificateNumber: 'C-1',
        publicToken: 'tok',
        vehicle: { customer: null },
        attachments: [],
        items,
      },
      settingsMap: {},
      source: null,
      input: { data: { items }, workshop: { name: 'Workshop' } },
    })
    const record = await loadDesignerRecord('certificate', 'insp-1', admin)
    const input = record?.content.type === 'certificate' ? record.content.input : null
    expect(input?.itemPhotos?.worn).toHaveLength(3)
    expect(Object.values(input?.itemPhotos ?? {}).flat()).toHaveLength(40)
    expect(input?.itemPhotos?.['ok-13']).toBeUndefined()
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
      backPath: '/inspections/insp-0001',
    })
  })
})
