/**
 * The supplier block on a quote and on a work order: the workshop's name,
 * numbers and address beside the customer, the way the bank transfer invoice
 * prints them. A quote leaves the account off until the workshop switches it
 * on; a work order never carries one, because nothing is owed yet.
 */
import { describe, expect, it } from 'vitest'
import {
  buildQuotePrintSpec,
  quoteSupplierFrom,
} from '@/features/invoice-designer/Pdf/buildQuotePrint'
import { buildWorkOrderPrintSpec } from '@/features/invoice-designer/Pdf/buildWorkOrderPrint'
import {
  getDefaultLayout,
  type InvoiceLayoutConfig,
} from '@/features/settings/Schema/invoiceLayoutSchema'
import {
  buildLayoutFromPreset,
  layoutPresets,
  workOrderPresets,
} from '@/features/settings/Schema/layoutPresets'
import type { InvoiceData } from '@/features/vehicles/Components/invoice-pdf/types'

/* eslint-disable @typescript-eslint/no-explicit-any */

const supplierPreset = layoutPresets.find((p) => p.id === 'supplier')!
const workOrderPreset = workOrderPresets.find((p) => p.id === 'work-order-supplier')!

const visibleFields = (layout: InvoiceLayoutConfig, id: string) =>
  layout.sections
    .find((s) => s.id === id)
    ?.fields?.filter((f) => f.visible)
    .map((f) => f.id) ?? []

function texts(spec: any): string[] {
  const out: string[] = []
  const walk = (n: any) => {
    if (!n || typeof n !== 'object') return
    if (n.kind === 'text' && n.text) out.push(String(n.text))
    for (const child of n.children ?? []) walk(child.node ?? child)
  }
  for (const block of spec.blocks) walk(block.content)
  return out
}

const blockOf = (spec: any, id: string) =>
  spec.blocks.find((b: any) => b.id === id)?.content ?? null

const quote = {
  quoteNumber: 'Q-7',
  title: 'Brakes',
  description: null,
  validUntil: null,
  createdAt: new Date('2026-09-24T09:00:00Z'),
  subtotal: 100,
  taxRate: 0,
  taxAmount: 0,
  discountType: null,
  discountValue: 0,
  discountAmount: 0,
  totalAmount: 100,
  notes: null,
  partItems: [],
  laborItems: [{ description: 'Replace front pads', hours: 1, rate: 100, total: 100 }],
  customer: { name: 'Alex Carter', email: null, phone: null, address: null, company: null },
  vehicle: null,
} as any

const workshop = {
  name: 'Sample Garage Ltd',
  address: '1 Example Street, Example Town',
  phone: '',
  email: '',
}

const settings = {
  'invoice.orgNumber': '123 456 789',
  'einvoice.vatNumber': 'XX123456789',
  'invoice.bankAccount': 'IBAN XX00 1234 5678 9012\nBIC EXAMPLEXX',
}

describe('the bank transfer template on a quote', () => {
  it('leaves the account and the payment reference off a quote', () => {
    const layout = buildLayoutFromPreset(supplierPreset, 'quote')
    expect(visibleFields(layout, 'bank_account')).toEqual([
      'company_name',
      'org_number',
      'vat_number',
      'company_address',
    ])
  })

  it('keeps them on the invoice', () => {
    const layout = buildLayoutFromPreset(supplierPreset, 'invoice')
    expect(visibleFields(layout, 'bank_account')).toContain('bank_account')
    expect(visibleFields(layout, 'bank_account')).toContain('payment_reference')
  })

  it('prints who the quote is from, with the workshop numbers and no account', () => {
    const spec = buildQuotePrintSpec({
      data: quote,
      workshop,
      supplier: quoteSupplierFrom(settings),
      layoutConfig: buildLayoutFromPreset(supplierPreset, 'quote'),
    }) as any
    const block = texts({ blocks: [{ content: blockOf(spec, 'bank_account') }] })
    expect(block).toContain('Sample Garage Ltd')
    expect(block).toContain('123 456 789')
    expect(block).toContain('XX123456789')
    expect(block).toContain('1 Example Street, Example Town')
    expect(block.join(' ')).not.toContain('IBAN')
  })

  it('prints the account on a quote whose design switches it on', () => {
    const layout = buildLayoutFromPreset(supplierPreset, 'quote')
    const withBank = {
      ...layout,
      sections: layout.sections.map((s) =>
        s.id === 'bank_account'
          ? {
              ...s,
              fields: s.fields?.map((f) => (f.id === 'bank_account' ? { ...f, visible: true } : f)),
            }
          : s
      ),
    }
    const spec = buildQuotePrintSpec({
      data: quote,
      workshop,
      supplier: quoteSupplierFrom(settings),
      layoutConfig: withBank,
    }) as any
    expect(texts(spec).join(' ')).toContain('XX00 1234 5678 9012')
  })

  it('prints nothing new on a quote with the default design', () => {
    const spec = buildQuotePrintSpec({
      data: quote,
      workshop,
      supplier: quoteSupplierFrom(settings),
    }) as any
    expect(blockOf(spec, 'bank_account')).toBeNull()
  })

  it('reads nothing for a workshop that has not filled the fields in', () => {
    expect(quoteSupplierFrom({ 'invoice.orgNumber': '  ' })).toEqual({
      orgNumber: undefined,
      vatNumber: undefined,
      bankAccount: undefined,
    })
  })
})

const job = () =>
  ({
    id: 'svc_1',
    title: 'Brakes',
    description: null,
    type: 'repair',
    serviceDate: new Date('2026-09-24T09:00:00Z'),
    shopName: null,
    techName: 'Kari',
    mileage: 84120,
    diagnosticNotes: null,
    invoiceNotes: null,
    subtotal: 100,
    taxRate: 0,
    taxAmount: 0,
    totalAmount: 100,
    cost: 100,
    invoiceNumber: '2026-0042',
    discountValue: 0,
    partItems: [],
    laborItems: [{ description: 'Replace front pads', hours: 1, rate: 100, total: 100 }],
    customFields: [],
    findings: [],
    customer: { name: 'Alex Carter', email: null, phone: null, address: null, company: null },
    vehicle: {
      make: 'Volvo',
      model: 'V60',
      year: 2020,
      vin: 'YV1',
      licensePlate: 'AB 12345',
      mileage: 84120,
      customer: null,
    },
  }) as unknown as InvoiceData

function printWorkOrder(layout?: InvoiceLayoutConfig) {
  return buildWorkOrderPrintSpec({
    data: job(),
    job: {
      orderNumber: '2026-0042',
      concerns: [],
      helperNames: [],
      printedAt: new Date('2026-09-25T10:00:00Z'),
    } as any,
    workshop,
    template: layout ? ({ layoutConfig: { ...layout, version: 3 } } as any) : undefined,
    invoiceSettings: {
      currencyCode: 'EUR',
      dateFormat: 'yyyy-MM-dd',
      orgNumber: '123 456 789',
      vatNumber: 'XX123456789',
      bankAccount: 'IBAN XX00 1234 5678 9012',
    },
  }) as any
}

describe('the supplier details work order template', () => {
  it('sets the supplier block beside the customer, with the car as one band', () => {
    const layout = buildLayoutFromPreset(workOrderPreset)
    const section = (id: string) => layout.sections.find((s) => s.id === id)
    expect(section('bank_account')).toMatchObject({
      visible: true,
      column: 'left',
      variant: 'supplier',
    })
    expect(section('customer')).toMatchObject({ visible: true, column: 'right' })
    expect(section('vehicle')).toMatchObject({ visible: true, variant: 'line' })
  })

  it('prints the workshop name and numbers, and never an account or reference', () => {
    const spec = printWorkOrder(buildLayoutFromPreset(workOrderPreset))
    const block = texts({ blocks: [{ content: blockOf(spec, 'bank_account') }] })
    expect(block).toContain('Sample Garage Ltd')
    expect(block).toContain('123 456 789')
    expect(block).toContain('XX123456789')
    expect(texts(spec).join(' ')).not.toContain('IBAN')
  })

  it('leaves every other work order without the block', () => {
    expect(
      getDefaultLayout('work_order').sections.find((s) => s.id === 'bank_account')?.visible
    ).toBe(false)
    expect(printWorkOrder().blocks.map((b: any) => b.id)).not.toContain('bank_account')
    for (const preset of workOrderPresets.filter((p) => p.id !== 'work-order-supplier')) {
      const spec = printWorkOrder(buildLayoutFromPreset(preset))
      expect(blockOf(spec, 'bank_account')).toBeNull()
    }
  })
})

describe('the payment reference on a quote', () => {
  it('prints the quote number where the design switches it on', () => {
    const layout = buildLayoutFromPreset(supplierPreset, 'quote')
    const withReference = {
      ...layout,
      sections: layout.sections.map((s) =>
        s.id === 'bank_account'
          ? {
              ...s,
              fields: s.fields?.map((f) =>
                f.id === 'payment_reference' ? { ...f, visible: true } : f
              ),
            }
          : s
      ),
    }
    const spec = buildQuotePrintSpec({
      data: quote,
      workshop,
      supplier: quoteSupplierFrom(settings),
      layoutConfig: withReference,
    }) as any
    const block = texts({ blocks: [{ content: blockOf(spec, 'bank_account') }] })
    expect(block).toContain('Q-7')
  })
})
