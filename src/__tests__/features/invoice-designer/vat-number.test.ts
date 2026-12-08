/**
 * The workshop's VAT number on paper, beside its registration number. A
 * workshop may need both on paper, each with its own caption. Opt-in in every
 * section: no default, starting point or saved design prints it until a
 * design switches its line on, because many workshops already print their
 * VAT number as the registration number.
 */
import { describe, expect, it } from 'vitest'
import { buildSampleData } from '@/features/invoice-designer/Components/sample'
import { withVatNumberLabel } from '@/features/invoice-designer/Lib/labelOverrides'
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

async function print(layoutConfig?: InvoiceLayoutConfig, settings = {}) {
  const labels = await loadPrintLabels('en', settings)
  return textsOf(
    buildInvoicePrintSpec({
      data: invoice,
      labels,
      invoiceSettings,
      template: layoutConfig ? { layoutConfig } : undefined,
    } as Parameters<typeof buildInvoicePrintSpec>[0])
  ).join('\n')
}

describe('the VAT number on an invoice', () => {
  it('is not printed by the default layout, which still prints the registration number', async () => {
    const text = await print()
    expect(text).toContain('40003012345')
    expect(text).not.toContain('DE123456789')
  })

  it('stays off in every default section and every starting point', () => {
    const layout = getDefaultInvoiceLayout()
    for (const id of ['header', 'footer', 'bank_account']) {
      const section = layout.sections.find((s) => s.id === id)
      if (!section) continue
      expect(sectionFields(section)).not.toContain('company_vat_number')
      expect(sectionFields(section)).not.toContain('vat_number')
    }
    // Except the bank transfer arrangement, which sets the payment details
    // out with every number a transfer needs.
    for (const preset of layoutPresets.filter((p) => p.id !== 'supplier')) {
      for (const section of buildLayoutFromPreset(preset).sections) {
        expect(sectionFields(section)).not.toContain('company_vat_number')
        expect(sectionFields(section)).not.toContain('vat_number')
      }
    }
  })

  it('stays off in a design saved before it existed', () => {
    const header = {
      id: 'header',
      visible: true,
      fields: [{ id: 'company_org_number', visible: true }],
    }
    expect(sectionFields(header as never)).toEqual(['company_org_number'])
    expect(sectionFields({ id: 'header', visible: true } as never)).not.toContain(
      'company_vat_number'
    )
  })

  it('prints beside the registration number in the header once switched on', async () => {
    const text = await print(
      layoutWith('header', [
        { id: 'company_name', visible: true },
        { id: 'company_org_number', visible: true },
        { id: 'company_vat_number', visible: true },
      ])
    )
    expect(text).toContain('Org: 40003012345')
    expect(text).toContain('VAT: DE123456789')
  })

  it('prints in the footer and in the payment details once switched on', async () => {
    const footer = await print(
      layoutWith('footer', [
        { id: 'company_org_number', visible: true },
        { id: 'company_vat_number', visible: true },
      ])
    )
    expect(footer).toContain('VAT: DE123456789')

    const payment = await print(
      layoutWith('bank_account', [
        { id: 'org_number', visible: true },
        { id: 'vat_number', visible: true },
      ])
    )
    expect(payment).toContain('VAT Number')
    expect(payment).toContain('DE123456789')
  })

  it("uses the workshop's own caption", async () => {
    const text = await print(layoutWith('header', [{ id: 'company_vat_number', visible: true }]), {
      'workshop.vatNumberLabel': 'USt-IdNr.',
    })
    expect(text).toContain('USt-IdNr.: DE123456789')
  })

  it('prints nothing for a workshop without a VAT number, even when switched on', async () => {
    const labels = await loadPrintLabels('en', {})
    const text = textsOf(
      buildInvoicePrintSpec({
        data: invoice,
        labels,
        invoiceSettings: { ...invoiceSettings, vatNumber: '' },
        template: {
          layoutConfig: layoutWith('header', [{ id: 'company_vat_number', visible: true }]),
        },
      } as Parameters<typeof buildInvoicePrintSpec>[0])
    ).join('\n')
    expect(text).not.toContain('VAT')
  })
})

describe('the VAT number caption', () => {
  it('leaves the translated caption alone when the workshop has not named it', () => {
    const labels = { vatNumberLabel: 'VAT Number', vat: 'VAT: {vat}' }
    expect(withVatNumberLabel(labels, '  ')).toEqual(labels)
    expect(withVatNumberLabel(labels, undefined)).toEqual(labels)
  })

  it('is translated in every language', async () => {
    for (const locale of locales) {
      const labels = await loadPrintLabels(locale, {})
      expect(labels.vatNumberLabel, locale).toBeTruthy()
      expect(labels.vat, locale).toContain('{vat}')
    }
  })
})

describe('the designer sample', () => {
  it("shows the workshop's VAT number, or a stand-in so a line switched on can be seen", () => {
    const workshop = {
      name: 'Sample Garage',
      address: '',
      phone: '',
      email: '',
      slogan: '',
      orgNumber: '40003012345',
      paymentTerms: '',
      logoUrl: '',
    }
    const t = ((key: string) => key) as never
    const own = buildSampleData({ ...workshop, vatNumber: 'DE123456789' }, [], t, {}, 'invoice')
    expect(own.fields.company_vat_number).toBe('VAT: DE123456789')
    expect(own.payment.find((p) => p.id === 'vat_number')?.value).toBe('DE123456789')
    const none = buildSampleData(workshop, [], t, {}, 'invoice')
    expect(none.fields.company_vat_number).toContain('VAT: ')
    // Neither prints it, so the canvas does not promise the line.
    for (const docType of ['quote', 'certificate'] as const) {
      const sheet = buildSampleData({ ...workshop, vatNumber: 'DE123456789' }, [], t, {}, docType)
      expect(sheet.fields.company_vat_number, docType).toBe('')
    }
  })
})
