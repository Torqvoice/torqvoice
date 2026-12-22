/**
 * A workshop whose date format spells the month reads it in the language of
 * the rest of the sheet. Every document said "14 August 2026" under French or
 * Norwegian labels. A sheet in two languages names it in the first, like its
 * other values. Without a language the names stay English.
 */
import { describe, expect, it } from 'vitest'
import { bilingualLabels } from '@/features/invoice-designer/Lib/bilingualLabels'
import { buildInvoicePrintSpec } from '@/features/invoice-designer/Pdf/buildInvoicePrint'
import { buildQuotePrintSpec } from '@/features/invoice-designer/Pdf/buildQuotePrint'
import { buildWorkOrderPrintSpec } from '@/features/invoice-designer/Pdf/buildWorkOrderPrint'
import { buildCertificatePrintSpec } from '@/features/inspections/Pdf/buildCertificatePrint'
import { equipmentForPrint } from '@/features/invoice-designer/Pdf/equipmentPrint'
import { customFieldText } from '@/features/custom-fields/Lib/customFieldText'
import type { InvoiceData } from '@/features/vehicles/Components/invoice-pdf/types'

const DAY = new Date('2026-08-14T10:00:00Z')
const LATER = new Date('2027-02-14T10:00:00Z')
const dateFormat = 'd MMMM yyyy'

const vehicle = {
  make: 'Volvo',
  model: 'V60',
  year: 2020,
  vin: null,
  licensePlate: 'AB 12345',
  mileage: 1000,
  customer: null,
}
const customer = { name: 'Alex', email: null, phone: null, address: null, company: null }

const invoice = {
  id: 'job',
  title: 'Brakes',
  description: null,
  type: 'repair',
  serviceDate: DAY,
  startDateTime: DAY,
  invoiceDate: DAY,
  invoiceDueDate: LATER,
  warrantyStatus: 'included',
  warrantyMonths: 6,
  warrantyExpiresAt: LATER,
  shopName: null,
  techName: null,
  mileage: null,
  diagnosticNotes: null,
  invoiceNotes: null,
  subtotal: 0,
  taxRate: 0,
  taxAmount: 0,
  totalAmount: 0,
  cost: 0,
  invoiceNumber: '1001',
  discountValue: 0,
  partItems: [],
  laborItems: [],
  customFields: [],
  findings: [],
  customer: { ...customer, customerNumber: null },
  vehicle,
} as unknown as InvoiceData

const sheets: Record<string, (locale?: string) => unknown> = {
  invoice: (locale) =>
    buildInvoicePrintSpec({ data: invoice, invoiceSettings: { dateFormat }, locale }),
  quote: (locale) =>
    buildQuotePrintSpec({
      data: {
        quoteNumber: 'Q-1',
        title: 'Brakes',
        description: null,
        validUntil: LATER,
        createdAt: DAY,
        subtotal: 0,
        taxRate: 0,
        taxAmount: 0,
        taxInclusive: false,
        discountType: null,
        discountValue: 0,
        discountAmount: 0,
        totalAmount: 0,
        notes: null,
        partItems: [],
        laborItems: [],
        customer,
        vehicle,
      },
      dateFormat,
      locale,
    }),
  'work order': (locale) =>
    buildWorkOrderPrintSpec({
      data: invoice,
      invoiceSettings: { dateFormat },
      job: {
        orderNumber: '1001',
        statusLabel: '',
        workBay: null,
        helperNames: [],
        promisedAt: LATER,
        concerns: [],
        printedAt: DAY,
      },
      locale,
    } as unknown as Parameters<typeof buildWorkOrderPrintSpec>[0]),
  certificate: (locale) =>
    buildCertificatePrintSpec({
      data: {
        id: 'insp',
        status: 'completed',
        mileage: null,
        notes: null,
        createdAt: DAY,
        completedAt: DAY,
        severityScale: 'eu',
        country: null,
        vehicleCategory: null,
        nextTestDue: LATER,
        certificateNumber: null,
        inspectorName: null,
        testLocation: null,
        template: { name: 'Annual test', severityScale: 'eu', country: null },
        vehicle,
        items: [],
      },
      dateFormat,
      locale,
    } as unknown as Parameters<typeof buildCertificatePrintSpec>[0]),
}

describe.each(Object.keys(sheets))('the dates on a %s', (name) => {
  it('name the month in the language of the sheet', () => {
    const sheet = JSON.stringify(sheets[name]('fr'))
    expect(sheet).toContain('14 août 2026')
    expect(sheet).not.toMatch(/August|February/)
  })

  it('stay English for a caller that knows no language', () => {
    expect(JSON.stringify(sheets[name]())).toContain('14 August 2026')
  })
})

describe('dates inside a document', () => {
  it('follow the document in the equipment table and in a date field', () => {
    const item = {
      type: 'Crane',
      make: null,
      model: null,
      manufactureYear: null,
      serialNumber: null,
      installDate: '2026-08-14',
      ratedCapacity: null,
      lastExaminedAt: null,
      nextExaminationDue: null,
      certificateReference: null,
      meters: [],
      notes: null,
    }
    const rows = equipmentForPrint(
      { job: [item], vehicle: [] } as unknown as Parameters<typeof equipmentForPrint>[0],
      { dateFormat, locale: 'fr' }
    )
    expect(rows?.job[0].install_date).toBe('14 août 2026')
    expect(customFieldText('2026-08-14', 'date', { dateFormat, locale: 'fr' })).toBe('14 août 2026')
  })

  it('are printed once, in the first language, on a sheet in two languages', () => {
    const sheet = JSON.stringify(
      buildInvoicePrintSpec({
        data: invoice,
        labels: bilingualLabels({ vehicle: 'Véhicule' }, { vehicle: 'المركبة' }),
        invoiceSettings: { dateFormat },
        locale: 'fr',
      })
    )
    expect(sheet).toContain('Véhicule / المركبة')
    expect(sheet).toContain('14 août 2026')
    expect(sheet).not.toContain('أغسطس')
  })
})
