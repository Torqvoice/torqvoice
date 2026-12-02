import { describe, expect, it } from 'vitest'
import type { SourceDocument, SourceLine } from '@/features/einvoice/Lib/amounts'
import { buildUbl } from '@/features/einvoice/Lib/buildUbl'
import { buildEInvoiceInput, creditNoteFrom, type InputArgs } from '@/features/einvoice/Lib/input'

/**
 * One fixture per case the e-invoice builder has to get right. Each file is
 * what a buyer would receive; `scripts/einvoice/validate.sh` runs every one
 * through the official Peppol BIS Billing 3.0 validator, and CI fails if any
 * has an error. `npx vitest run -u` rewrites them after a deliberate change.
 *
 * The parties are made up: the org numbers pass the mod 11 check and belong
 * to nobody we know of.
 */

const fixture = (name: string) => `./fixtures/${name}.xml`

const part = (
  name: string,
  quantity: number,
  unitPrice: number,
  extra: Partial<SourceLine> = {}
): SourceLine => ({
  kind: 'part',
  name,
  partNumber: `P-${name.length}${quantity}`,
  quantity,
  unit: null,
  total: Math.round(quantity * unitPrice * 100) / 100,
  taxable: true,
  ...extra,
})

const labor = (
  name: string,
  hours: number,
  rate: number,
  extra: Partial<SourceLine> = {}
): SourceLine => ({
  kind: 'labor',
  name,
  quantity: hours,
  pricingType: 'hourly',
  total: Math.round(hours * rate * 100) / 100,
  taxable: true,
  ...extra,
})

function document(
  lines: SourceLine[],
  opts: Partial<SourceDocument> & { rate?: number } = {}
): SourceDocument {
  const rate = opts.rate ?? 25
  const subtotal = Math.round(lines.reduce((s, l) => s + l.total, 0) * 100) / 100
  const discount = opts.discountAmount ?? 0
  const taxable = lines.filter((l) => l.taxable).reduce((s, l) => s + l.total, 0)
  const base = subtotal - discount
  const taxedBase = subtotal > 0 ? (base * taxable) / subtotal : 0
  const inclusive = opts.taxInclusive ?? false
  const tax = inclusive
    ? Math.round((taxedBase - taxedBase / (1 + rate / 100)) * 100) / 100
    : Math.round(taxedBase * rate) / 100
  return {
    lines,
    subtotal,
    discountAmount: discount,
    taxRate: rate,
    taxInclusive: inclusive,
    taxComponents: null,
    totalAmount: Math.round((inclusive ? base : base + tax) * 100) / 100,
    paid: 0,
    manuallyPaid: false,
    ...opts,
  }
}

const SERVICE = [
  labor('Periodic service, 60 000 km', 2.5, 1095),
  part('Oil filter', 1, 189),
  part('Engine oil 5W-30', 4.5, 159, { unit: 'l' }),
  part('Wiper blades, pair', 1, 349.5),
]

function args(overrides: Partial<InputArgs> = {}): InputArgs {
  return {
    kind: 'invoice',
    number: '2027-1043',
    issueDate: '2027-01-14',
    dueDate: '2027-01-28',
    deliveryDate: '2027-01-13',
    currency: 'NOK',
    buyerReference: 'PO 77812',
    note: 'AB 12345 · Toyota Hilux 2019 · 60 112 km',
    paymentTerms: '14 dager netto',
    invoiceReference: null,
    seller: {
      name: 'Verksted Demo AS',
      countryCode: 'NO',
      orgNumber: '910 079 190',
      vatNumber: null,
      vatRegistered: true,
      foretaksregisteret: true,
      address: 'Industriveien 4\n1337 Sandvika',
      email: 'post@verksted.example',
      phone: '+47 67 00 00 00',
      bankAccount: 'DNB 1503.00.00169',
    },
    buyer: {
      name: 'Fjordflåten Transport AS',
      countryCode: 'NO',
      orgNumber: '910142542',
      peppolId: null,
      address: 'Havnegata 12\n5003 Bergen',
      contactName: 'Kari Hansen',
      email: 'faktura@fjordflaten.example',
      phone: null,
    },
    document: document(SERVICE),
    untaxedCategory: 'E',
    texts: {
      exempt: 'Unntatt merverdiavgift',
      notSubject: 'Ikke merverdiavgiftspliktig',
      discount: 'Rabatt',
    },
    ...overrides,
  }
}

const xmlOf = (a: InputArgs) => buildUbl(buildEInvoiceInput(a))

describe('e-invoice fixtures (validated by scripts/einvoice/validate.sh)', () => {
  it('a plain invoice at 25 %', async () => {
    await expect(xmlOf(args())).toMatchFileSnapshot(fixture('invoice-standard'))
  })

  it('a disposal fee left out of VAT, as exempt (E)', async () => {
    const lines = [...SERVICE, part('Tyre disposal fee', 4, 25, { taxable: false })]
    await expect(xmlOf(args({ document: document(lines) }))).toMatchFileSnapshot(
      fixture('invoice-untaxed-exempt')
    )
  })

  it('an untaxed line as zero-rated (Z)', async () => {
    const lines = [...SERVICE, part('Export parts', 1, 1200, { taxable: false })]
    await expect(
      xmlOf(args({ document: document(lines), untaxedCategory: 'Z' }))
    ).toMatchFileSnapshot(fixture('invoice-untaxed-zero-rated'))
  })

  it('a tax-exempt customer: no rate on the document', async () => {
    await expect(xmlOf(args({ document: document(SERVICE, { rate: 0 }) }))).toMatchFileSnapshot(
      fixture('invoice-exempt-customer')
    )
  })

  it('a workshop not registered for VAT (O)', async () => {
    const a = args({ document: document(SERVICE, { rate: 0 }), untaxedCategory: null })
    await expect(
      xmlOf({ ...a, seller: { ...a.seller, vatRegistered: false, foretaksregisteret: false } })
    ).toMatchFileSnapshot(fixture('invoice-not-vat-registered'))
  })

  it('prices entered with VAT included', async () => {
    const lines = [
      labor('Brake job', 1.75, 1368.75),
      part('Brake pads', 1, 1249),
      part('Brake disc', 2, 873.4),
    ]
    await expect(
      xmlOf(args({ document: document(lines, { taxInclusive: true }) }))
    ).toMatchFileSnapshot(fixture('invoice-tax-inclusive'))
  })

  it('prices with VAT included, a discount and an untaxed line', async () => {
    const lines = [
      labor('Brake job', 1.75, 1368.75),
      part('Brake pads', 1, 1249),
      part('Disposal fee', 1, 99, { taxable: false }),
    ]
    await expect(
      xmlOf(args({ document: document(lines, { taxInclusive: true, discountAmount: 333.33 }) }))
    ).toMatchFileSnapshot(fixture('invoice-tax-inclusive-discount-mixed'))
  })

  it('a discount spread over taxed and untaxed lines', async () => {
    const lines = [...SERVICE, part('Disposal fee', 1, 99, { taxable: false })]
    await expect(
      xmlOf(args({ document: document(lines, { discountAmount: 250 }) }))
    ).toMatchFileSnapshot(fixture('invoice-discount'))
  })

  it('a shop fee, fractional hours and a flat-priced job', async () => {
    const lines = [
      labor('Diagnostics', 0.33, 1095),
      labor('Wheel alignment (fixed price)', 0, 0, { pricingType: 'flat', total: 990 }),
      { kind: 'shopFee' as const, name: 'Shop supplies', quantity: 1, total: 89.9, taxable: true },
    ]
    await expect(xmlOf(args({ document: document(lines) }))).toMatchFileSnapshot(
      fixture('invoice-shop-fee')
    )
  })

  it('part units: litres, kilograms, metres and pieces', async () => {
    const lines = [
      part('Coolant', 2.5, 89, { unit: 'l' }),
      part('Wheel weights', 0.25, 380, { unit: 'kg' }),
      part('Brake line', 1.2, 145, { unit: 'm' }),
      part('Bolts', 12, 4.5, { unit: 'Stk' }),
      part('A part sold by thousands', 1000, 0.137),
    ]
    await expect(xmlOf(args({ document: document(lines) }))).toMatchFileSnapshot(
      fixture('invoice-units')
    )
  })

  it('partly paid already', async () => {
    const doc = document(SERVICE)
    await expect(xmlOf(args({ document: { ...doc, paid: 2000 } }))).toMatchFileSnapshot(
      fixture('invoice-partly-paid')
    )
  })

  it('paid in full, marked by hand', async () => {
    const doc = document(SERVICE)
    await expect(xmlOf(args({ document: { ...doc, manuallyPaid: true } }))).toMatchFileSnapshot(
      fixture('invoice-paid')
    )
  })

  it('an IBAN with a BIC, and no Foretaksregisteret (a sole proprietor)', async () => {
    const a = args()
    await expect(
      xmlOf({
        ...a,
        seller: {
          ...a.seller,
          name: 'Ola Bilservice',
          foretaksregisteret: false,
          bankAccount: 'IBAN: NO93 8601 1117 947\nBIC: DNBANOKK',
        },
      })
    ).toMatchFileSnapshot(fixture('invoice-iban'))
  })

  it('with the PDF attached', async () => {
    const pdf = Buffer.from('%PDF-1.4\n% fixture\n').toString('base64')
    const xml = buildUbl(buildEInvoiceInput(args()), {
      filename: '2027-1043.pdf',
      mimeCode: 'application/pdf',
      content: pdf,
      description: 'Invoice 2027-1043',
    })
    await expect(xml).toMatchFileSnapshot(fixture('invoice-with-pdf'))
  })

  it('a credit note reversing an invoice', async () => {
    const lines = [...SERVICE, part('Disposal fee', 1, 99, { taxable: false })]
    const invoice = buildEInvoiceInput(args({ document: document(lines, { discountAmount: 250 }) }))
    const credit = creditNoteFrom(invoice, { number: 'CN-1001', issueDate: '2027-01-20' })
    await expect(buildUbl(credit)).toMatchFileSnapshot(fixture('creditnote'))
  })

  it('a credit note for an invoice paid in part', async () => {
    const doc = document(SERVICE)
    const invoice = buildEInvoiceInput(args({ document: { ...doc, paid: 2000 } }))
    const credit = creditNoteFrom(invoice, { number: 'CN-1002', issueDate: '2027-01-21' })
    await expect(buildUbl(credit)).toMatchFileSnapshot(fixture('creditnote-after-part-payment'))
  })

  it('a Belgian workshop, so the general path is proven too', async () => {
    const a = args()
    await expect(
      xmlOf({
        ...a,
        currency: 'EUR',
        paymentTerms: null,
        seller: {
          ...a.seller,
          name: 'Garage Démo SRL',
          countryCode: 'BE',
          orgNumber: '4000004242',
          vatNumber: 'BE4000004242',
          foretaksregisteret: true,
          address: 'Rue de la Loi 1\n1000 Bruxelles',
          bankAccount: 'BE68 5390 0754 7034 (BIC GKCCBEBB)',
        },
        buyer: {
          ...a.buyer,
          countryCode: 'BE',
          orgNumber: '0400000086',
          name: 'Flotte Démo SA',
          address: 'Avenue Louise 10\n1050 Ixelles',
        },
        document: document(SERVICE, { rate: 21 }),
      })
    ).toMatchFileSnapshot(fixture('invoice-belgium'))
  })
})
