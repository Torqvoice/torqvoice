/**
 * The title strip's Plate cell. Off on an invoice and a quote until a design
 * switches it on, and then it prints the job's plate on the paper, not only
 * on the designer's canvas.
 */
import { describe, expect, it } from 'vitest'
import pdfEn from '../../../../messages/en/pdf.json'
import pdfNb from '../../../../messages/nb/pdf.json'
import { invoiceLabels } from '@/features/invoice-designer/Lib/invoiceLabels'
import { withMarineDocumentLabels } from '@/features/invoice-designer/Lib/marineLabels'
import { buildInvoicePrintSpec } from '@/features/invoice-designer/Pdf/buildInvoicePrint'
import { buildQuotePrintSpec } from '@/features/invoice-designer/Pdf/buildQuotePrint'
import type { DocumentSpec } from '@/features/invoice-designer/Spec/documentSpec'
import {
  getDefaultInvoiceLayout,
  type InvoiceLayoutConfig,
} from '@/features/settings/Schema/invoiceLayoutSchema'
import type { InvoiceData } from '@/features/vehicles/Components/invoice-pdf/types'

const vehicle = { make: 'Volvo', model: 'V60', year: 2021, licensePlate: 'AB 12345', vin: null }

const invoice = {
  id: 'svc_1',
  title: 'Brakes',
  type: 'repair',
  serviceDate: new Date('2026-09-10'),
  invoiceDate: new Date('2026-09-10'),
  shopName: 'Sample Garage',
  subtotal: 100,
  taxRate: 0,
  taxAmount: 0,
  totalAmount: 100,
  cost: 100,
  invoiceNumber: 'INV-1',
  discountValue: 0,
  discountAmount: 0,
  partItems: [],
  laborItems: [{ description: 'Fit', hours: 1, rate: 100, total: 100 }],
  customFields: [],
  findings: [],
  customer: { name: 'Alex', email: null, phone: null, address: null, company: null },
  vehicle: { ...vehicle, mileage: 1000, customer: null },
} as unknown as InvoiceData

const quote = {
  id: 'q_1',
  quoteNumber: 'Q-1',
  title: 'Brakes',
  status: 'sent',
  validUntil: null,
  createdAt: new Date('2026-09-10'),
  subtotal: 100,
  taxRate: 0,
  taxAmount: 0,
  discountValue: 0,
  discountAmount: 0,
  totalAmount: 100,
  partItems: [],
  laborItems: [{ description: 'Fit', hours: 1, rate: 100, total: 100 }],
  customer: { name: 'Alex', email: null, phone: null, address: null },
  vehicle,
  notes: null,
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

/** The default layout with the title strip's Plate cell switched on, or left as it is. */
function layout(plateOn: boolean): InvoiceLayoutConfig {
  // A layout saved in the designer: the classic sheet has no title strip.
  const base = { ...getDefaultInvoiceLayout(), version: 2 }
  if (!plateOn) return base
  return {
    ...base,
    sections: base.sections.map((section) =>
      section.id === 'document_title'
        ? {
            ...section,
            visible: true,
            fields: [
              { id: 'title', visible: true },
              { id: 'invoice_number', visible: true },
              { id: 'date', visible: true },
              { id: 'license_plate', visible: true },
            ],
          }
        : section
    ),
  }
}

const labels = { plateLabel: 'Plate', plate: 'Plate: {plate}' }

describe("the title strip's Plate cell", () => {
  it('prints the plate on an invoice once switched on', () => {
    const on = textsOf(
      buildInvoicePrintSpec({
        data: invoice,
        labels,
        invoiceSettings: { currencyCode: 'EUR' },
        template: { layoutConfig: layout(true) },
      } as Parameters<typeof buildInvoicePrintSpec>[0])
    )
    // The cell prints the bare plate under its caption, apart from the
    // vehicle panel's "Plate: AB 12345" line.
    expect(on).toContain('AB 12345')
    const off = textsOf(
      buildInvoicePrintSpec({
        data: invoice,
        labels,
        invoiceSettings: { currencyCode: 'EUR' },
        template: { layoutConfig: layout(false) },
      } as Parameters<typeof buildInvoicePrintSpec>[0])
    )
    expect(off).not.toContain('AB 12345')
  })

  it('prints the plate on a quote once switched on', () => {
    const on = textsOf(
      buildQuotePrintSpec({
        data: quote as unknown as Parameters<typeof buildQuotePrintSpec>[0]['data'],
        labels,
        currencyCode: 'EUR',
        layoutConfig: layout(true),
      } as Parameters<typeof buildQuotePrintSpec>[0])
    )
    expect(on).toContain('AB 12345')
  })
})

describe("the Plate cell's caption", () => {
  it('is in the workshop language on an invoice and a quote', () => {
    const nb = pdfNb as unknown as Record<string, Record<string, string>>
    expect(invoiceLabels(nb).plateLabel).toBe(nb.workOrder.plateLabel)
    expect(invoiceLabels(nb, 'quote').plateLabel).toBe(nb.workOrder.plateLabel)
  })

  it('says registration on a boat yard document', () => {
    const en = pdfEn as unknown as Record<string, Record<string, string>>
    expect(withMarineDocumentLabels(invoiceLabels(en), en).plateLabel).toBe('Registration')
    expect(withMarineDocumentLabels(invoiceLabels(en, 'quote'), en, 'quote').plateLabel).toBe(
      'Registration'
    )
  })
})
