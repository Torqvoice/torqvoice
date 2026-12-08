/**
 * The workshop's legal name and address in the payment details, so a design
 * can gather everything a bank transfer needs in one block: who is paid, the
 * registration and VAT numbers, and the account. Opt-in: the letterhead
 * already prints both on every default sheet, so no default, starting point
 * or saved design prints them twice until a design switches them on.
 */
import { describe, expect, it } from 'vitest'
import { buildSampleData } from '@/features/invoice-designer/Components/sample'
import { buildInvoicePrintSpec } from '@/features/invoice-designer/Pdf/buildInvoicePrint'
import { loadPrintLabels } from '@/features/invoice-designer/Pdf/printLabels'
import { sectionFields } from '@/features/invoice-designer/Spec/buildSpec'
import type { DocumentSpec } from '@/features/invoice-designer/Spec/documentSpec'
import {
  getDefaultInvoiceLayout,
  type InvoiceFieldConfig,
  type InvoiceLayoutConfig,
} from '@/features/settings/Schema/invoiceLayoutSchema'
import { buildLayoutFromPreset, layoutPresets } from '@/features/settings/Schema/layoutPresets'
import type { InvoiceData } from '@/features/vehicles/Components/invoice-pdf/types'
import { locales } from '@/i18n/config'

const invoice = {
  id: 'svc_1',
  title: 'Brakes',
  description: null,
  type: 'repair',
  serviceDate: new Date('2026-09-10'),
  invoiceDate: new Date('2026-09-10'),
  invoiceDueDate: new Date('2026-09-24'),
  shopName: 'Sample Garage',
  techName: 'Sam',
  mileage: 1000,
  diagnosticNotes: null,
  invoiceNotes: null,
  subtotal: 100,
  taxRate: 21,
  taxAmount: 21,
  taxInclusive: false,
  totalAmount: 121,
  cost: 121,
  invoiceNumber: 'INV-1',
  discountType: null,
  discountValue: 0,
  discountAmount: 0,
  partItems: [],
  laborItems: [{ description: 'Fit', hours: 1, rate: 100, total: 100 }],
  customFields: [],
  findings: [],
  warrantyMonths: null,
  warrantyMileage: null,
  warrantyExpiresAt: null,
  warrantyNotes: null,
  customer: { name: 'Alex', email: null, phone: null, address: null, company: null },
  vehicle: {
    make: 'Volvo',
    model: 'V60',
    year: 2019,
    vin: null,
    licensePlate: 'AB-1234',
    mileage: 1000,
    customer: null,
  },
} as unknown as InvoiceData

const workshop = {
  name: 'Sample Garage Ltd',
  address: '1 Sample Street, Sample Town',
  phone: '',
  email: '',
}

const invoiceSettings = {
  showOrgNumber: true,
  currencyCode: 'EUR',
  orgNumber: '40003012345',
  vatNumber: 'DE123456789',
  bankAccount: 'DE89370400440532013000',
}

function textsOf(spec: DocumentSpec): string[] {
  const seen: string[] = []
  const walk = (node: unknown) => {
    if (Array.isArray(node)) return node.forEach(walk)
    if (node && typeof node === 'object') {
      for (const [key, value] of Object.entries(node)) {
        if (key === 'text' && typeof value === 'string') seen.push(value)
        else walk(value)
      }
    }
  }
  walk(spec)
  return seen
}

/** The default layout with one section's field list replaced and the section on. */
function layoutWith(sectionId: string, fields: InvoiceFieldConfig[]): InvoiceLayoutConfig {
  const layout = getDefaultInvoiceLayout()
  return {
    ...layout,
    sections: layout.sections.map((section) =>
      section.id === sectionId ? { ...section, visible: true, fields } : section
    ),
  }
}

async function print(layoutConfig?: InvoiceLayoutConfig, locale = 'en') {
  const labels = await loadPrintLabels(locale, {})
  return textsOf(
    buildInvoicePrintSpec({
      data: invoice,
      labels,
      invoiceSettings,
      workshop,
      template: layoutConfig ? { layoutConfig } : undefined,
    } as Parameters<typeof buildInvoicePrintSpec>[0])
  ).join('\n')
}

const supplierBlock = [
  { id: 'company_name', visible: true },
  { id: 'company_address', visible: true },
  { id: 'org_number', visible: true },
  { id: 'vat_number', visible: true },
  { id: 'bank_account', visible: true },
]

describe('the company name and address in the payment details', () => {
  it('stay off in the default block, every starting point and a design saved before them', () => {
    const block = getDefaultInvoiceLayout().sections.find((s) => s.id === 'bank_account')
    expect(sectionFields(block!)).not.toContain('company_name')
    expect(sectionFields(block!)).not.toContain('company_address')
    // The bank transfer arrangement is the one that switches them on.
    for (const preset of layoutPresets.filter((p) => p.id !== 'supplier')) {
      const section = buildLayoutFromPreset(preset).sections.find((s) => s.id === 'bank_account')
      if (!section) continue
      expect(sectionFields(section)).not.toContain('company_name')
      expect(sectionFields(section)).not.toContain('company_address')
    }
    const saved = {
      id: 'bank_account',
      visible: true,
      fields: [{ id: 'bank_account', visible: true }],
    }
    expect(sectionFields(saved as never)).not.toContain('company_name')
    expect(sectionFields({ id: 'bank_account', visible: true } as never)).not.toContain(
      'company_address'
    )
  })

  it('are not printed in the payment details by the default layout', async () => {
    const text = await print()
    expect(text).not.toContain('Company')
  })

  it('print with the numbers and the account once switched on, in the order given', async () => {
    const text = await print(layoutWith('bank_account', supplierBlock))
    // Each one found after the one before it, starting from the block's first line.
    let at = text.indexOf('Company')
    for (const value of [
      'Sample Garage Ltd',
      'Address',
      '1 Sample Street, Sample Town',
      '40003012345',
      'DE123456789',
      'DE89370400440532013000',
    ]) {
      const next = text.indexOf(value, at)
      expect(next, value).toBeGreaterThan(at)
      at = next
    }
  })

  it('print no address line for a workshop without an address', async () => {
    const labels = await loadPrintLabels('en', {})
    const text = textsOf(
      buildInvoicePrintSpec({
        data: invoice,
        labels,
        invoiceSettings,
        workshop: { ...workshop, address: '' },
        template: { layoutConfig: layoutWith('bank_account', supplierBlock) },
      } as Parameters<typeof buildInvoicePrintSpec>[0])
    ).join('\n')
    expect(text).toContain('Sample Garage Ltd')
    expect(text).not.toContain('Address')
  })

  it('are captioned in every language', async () => {
    for (const locale of locales) {
      const labels = await loadPrintLabels(locale, {})
      expect(labels.companyNameLabel, locale).toBeTruthy()
      expect(labels.addressLabel, locale).toBeTruthy()
    }
  })

  it("show in the designer's sample with the workshop's own name and address", () => {
    const t = ((key: string) => key) as never
    const sample = buildSampleData(
      { ...workshop, slogan: '', orgNumber: '', paymentTerms: '', logoUrl: '' },
      [],
      t,
      {},
      'invoice'
    )
    expect(sample.payment.find((p) => p.id === 'company_name')?.value).toBe('Sample Garage Ltd')
    expect(sample.payment.find((p) => p.id === 'company_address')?.value).toBe(
      '1 Sample Street, Sample Town'
    )
  })
})

describe('the payment block for a bank transfer', () => {
  it('prints the invoice number as the payment reference once switched on', async () => {
    expect(await print()).not.toContain('Payment Reference')
    const text = await print(
      layoutWith('bank_account', [...supplierBlock, { id: 'payment_reference', visible: true }])
    )
    expect(text).toContain('Payment Reference')
    expect(text.indexOf('INV-1', text.indexOf('Payment Reference'))).toBeGreaterThan(0)
  })

  it("prints the workshop's own heading, or the default when none is written", async () => {
    const layout = layoutWith('bank_account', supplierBlock)
    expect(await print(layout)).toContain('Payment Information')
    const worded = await print({
      ...layout,
      sections: layout.sections.map((s) =>
        s.id === 'bank_account' ? { ...s, text: 'Supplier / payment recipient' } : s
      ),
    })
    expect(worded).toContain('Supplier / payment recipient')
    expect(worded).not.toContain('Payment Information')
  })

  it('has its new captions in every language', async () => {
    for (const locale of locales) {
      const labels = await loadPrintLabels(locale, {})
      expect(labels.paymentReferenceLabel, locale).toBeTruthy()
    }
  })
})

describe('the bank transfer starting point', () => {
  const preset = layoutPresets.find((p) => p.id === 'supplier')

  it('sets the payment details out as a supplier block beside the customer', () => {
    const layout = buildLayoutFromPreset(preset!)
    const block = layout.sections.find((s) => s.id === 'bank_account')
    const customer = layout.sections.find((s) => s.id === 'customer')
    expect(block?.variant).toBe('supplier')
    expect(block?.column).toBe('left')
    expect(customer?.column).toBe('right')
    expect(sectionFields(block!)).toEqual([
      'company_name',
      'org_number',
      'vat_number',
      'company_address',
      'bank_account',
      'payment_reference',
    ])
    // No panel is boxed in it.
    for (const id of ['customer', 'vehicle', 'notes', 'warranty']) {
      expect(layout.sections.find((s) => s.id === id)?.boxed, id).toBe(false)
    }
  })

  it('prints the name on its own, then each detail in its own row, IBAN apart from the bank', async () => {
    const labels = await loadPrintLabels('en', {})
    const spec = buildInvoicePrintSpec({
      data: invoice,
      labels,
      invoiceSettings: { ...invoiceSettings, bankAccount: 'Sample Bank\nIBAN XX00 1111 2222' },
      workshop,
      template: { layoutConfig: buildLayoutFromPreset(preset!) },
    } as Parameters<typeof buildInvoicePrintSpec>[0])
    const text = textsOf(spec)
    expect(text).toContain('Supplier / Payment Recipient')
    expect(text).toContain('Sample Garage Ltd')
    expect(text).not.toContain('Company')
    const at = text.indexOf('Bank Account')
    expect(text.slice(at, at + 4)).toEqual([
      'Bank Account',
      'Sample Bank',
      'IBAN',
      'XX00 1111 2222',
    ])
  })

  it('reads a caption written with a colon and no space', async () => {
    const labels = await loadPrintLabels('en', {})
    const text = textsOf(
      buildInvoicePrintSpec({
        data: invoice,
        labels,
        invoiceSettings: { ...invoiceSettings, bankAccount: 'Sample Bank\nBIC:SAMPXX22' },
        workshop,
        template: { layoutConfig: buildLayoutFromPreset(preset!) },
      } as Parameters<typeof buildInvoicePrintSpec>[0])
    )
    const at = text.indexOf('BIC')
    expect(text[at + 1]).toBe('SAMPXX22')
  })

  it('still prints the title, number and dates', async () => {
    const text = await print(buildLayoutFromPreset(preset!))
    expect(text).toContain('INVOICE')
    expect(text).toContain('INV-1')
  })
})

describe('the vehicle on one line', () => {
  it('sets the vehicle lines side by side in one row, as the bank transfer arrangement does', async () => {
    const preset = layoutPresets.find((p) => p.id === 'supplier')
    const layout = buildLayoutFromPreset(preset!)
    expect(layout.sections.find((s) => s.id === 'vehicle')?.variant).toBe('line')
    const labels = await loadPrintLabels('en', {})
    const spec = buildInvoicePrintSpec({
      data: invoice,
      labels,
      invoiceSettings,
      workshop,
      template: { layoutConfig: layout },
    } as Parameters<typeof buildInvoicePrintSpec>[0])
    // The vehicle's name, plate and VIN share one row node.
    const rows: unknown[] = []
    const walk = (node: unknown) => {
      if (Array.isArray(node)) return node.forEach(walk)
      if (node && typeof node === 'object') {
        const n = node as { kind?: string; children?: unknown }
        if (n.kind === 'row') rows.push(node)
        for (const value of Object.values(node)) walk(value)
      }
    }
    walk(spec)
    const vehicleRow = rows.find((row) => {
      const texts = textsOf(row as never)
      return texts.some((t) => t.includes('Volvo')) && texts.some((t) => t.includes('AB-1234'))
    })
    expect(vehicleRow).toBeDefined()
  })
})

describe('the bank transfer arrangement saved from the designer', () => {
  it('prints the title and its numbers under the letterhead', () => {
    const preset = layoutPresets.find((p) => p.id === 'supplier')!
    const layout = buildLayoutFromPreset(preset)
    const visible = layout.sections
      .filter((s) => s.visible)
      .sort((a, b) => a.order - b.order)
      .map((s) => s.id)
    expect(visible.slice(0, 3)).toEqual(['header', 'document_title', 'bank_account'])
    const title = layout.sections.find((s) => s.id === 'document_title')
    expect(title?.fields?.filter((f) => f.visible).map((f) => f.id)).toEqual([
      'title',
      'invoice_number',
      'date',
      'due_date',
    ])
  })
})
