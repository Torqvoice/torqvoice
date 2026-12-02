import { describe, expect, it } from 'vitest'
import type {
  AccountingCustomer,
  AccountingInvoice,
} from '@/features/integrations/Lib/accounting-sync'
import { authFor, connectModeFor, manifest } from '@/integrations/tripletex/manifest'
import {
  type InvoiceOptions,
  type OrderLineBody,
  type TxInvoice,
  buildCustomer,
  bookedTotals,
  buildInvoice,
  errorMessage,
  invoiceDifferences,
  localPaymentMethod,
  matchVat,
  methodPaymentTypeKey,
  paymentsOn,
  referenceFor,
  tripletexInvoiceNumber,
  tripletexLineVat,
  tripletexOrigin,
  vatNumberForRate,
} from '@/integrations/tripletex/mapping'

/**
 * What a Torqvoice invoice looks like when it reaches Tripletex. Field names
 * are Tripletex's own (API v2.75.24, read from its OpenAPI spec on 2 Dec
 * 2026), so a wrong one here is a refused invoice there.
 */

const customer: AccountingCustomer = {
  id: 'cus1',
  name: 'Anna Berg',
  email: 'anna@example.com',
  phone: '912 34 567',
  address: 'Storgata 1\n0155 Oslo',
  company: null,
  taxId: null,
  taxExempt: false,
  customerNumber: 'C-0042',
}

const invoice: AccountingInvoice = {
  id: 'svc1',
  vehicleId: 'veh1',
  title: 'Brake service',
  invoiceNumber: '1001',
  status: 'completed',
  issuedAt: new Date('2026-09-04T10:00:00Z'),
  invoiceDate: new Date('2026-09-04T10:00:00Z'),
  serviceDate: new Date('2026-09-03T10:00:00Z'),
  dueDate: new Date('2026-09-18T10:00:00Z'),
  mileage: 84200,
  notes: 'Rear pads at 3 mm.',
  subtotal: 1500,
  taxableSubtotal: null,
  discountType: null,
  discountValue: 0,
  discountAmount: 0,
  taxRate: 25,
  taxAmount: 375,
  taxInclusive: false,
  totalAmount: 1875,
  manuallyPaid: false,
  customer,
  vehicle: { year: 2018, make: 'Toyota', model: 'Corolla', licensePlate: 'AB 12345' },
  lines: [
    {
      kind: 'labor',
      description: 'Brake service',
      partNumber: null,
      quantity: 2,
      unitPrice: 650,
      total: 1300,
      taxable: true,
    },
    {
      kind: 'part',
      description: 'Brake pads',
      partNumber: 'BP-100',
      quantity: 1,
      unitPrice: 200,
      total: 200,
      taxable: true,
    },
  ],
  payments: [],
}

const options: InvoiceOptions = {
  customerId: 501,
  invoiceNumber: 1001,
  vatTypeId: 3,
  zeroVatTypeId: 6,
  products: { labor: 11, parts: 12, shopFee: null },
  departmentId: null,
  reference: 'vehicle',
  includeVehicle: true,
  includeNotes: true,
  includePartNumbers: true,
  vehicleLabel: 'Kjøretøy',
  distanceUnit: 'km',
  timezone: 'Europe/Oslo',
}

function orderOf(body: Record<string, unknown>) {
  return (body.orders as Record<string, unknown>[])[0]
}

function linesOf(body: Record<string, unknown>) {
  return orderOf(body).orderLines as OrderLineBody[]
}

/** What the lines come to in øre, each line exactly its count times its price. */
function lineCents(body: Record<string, unknown>): number {
  return linesOf(body).reduce((sum, l) => {
    const price = l.unitPriceExcludingVatCurrency ?? l.unitPriceIncludingVatCurrency ?? 0
    const exact = l.count * price * 100
    // Tripletex would round this itself; the mapping must never leave it anything to round.
    expect(Math.abs(exact - Math.round(exact))).toBeLessThan(1e-6)
    return sum + Math.round(exact)
  }, 0)
}

describe('Tripletex manifest', () => {
  it('connects with OAuth when the server holds a Tripletex partner client', () => {
    const env = {
      TRIPLETEX_INTEGRATION_CLIENT_ID: 'client',
      TRIPLETEX_INTEGRATION_CLIENT_SECRET: 'secret',
    }
    expect(connectModeFor(env)).toBe('oauth')
    expect(authFor(env)).toEqual({
      type: 'oauth2',
      authorizeUrl: 'https://tripletex.no/v2/oauth/authorize',
      tokenUrl: 'https://tripletex.no/v2/oauth/token',
      scopes: [],
      pkce: true,
      tokenAuth: 'basic',
      platformEnv: {
        clientId: 'TRIPLETEX_INTEGRATION_CLIENT_ID',
        clientSecret: 'TRIPLETEX_INTEGRATION_CLIENT_SECRET',
      },
    })
    expect(
      authFor({ ...env, TRIPLETEX_API_URL: 'https://api-test.tripletex.tech/v2' })
    ).toMatchObject({
      authorizeUrl: 'https://api-test.tripletex.tech/v2/oauth/authorize',
    })
  })

  it('asks for a pasted token without one, and says which kind', () => {
    expect(connectModeFor({})).toBe('token')
    expect(authFor({ TRIPLETEX_CONSUMER_TOKEN: 'consumer' })).toEqual({
      type: 'api-key',
      fields: [
        {
          key: 'apiToken',
          label: 'apiToken',
          type: 'password',
          required: true,
          help: 'apiTokenHelpEmployee',
        },
      ],
    })
    expect(authFor({})).toMatchObject({ fields: [{ help: 'apiTokenHelpCompany' }] })
  })

  it('asks which company only for a token, which can reach an accountant’s clients', () => {
    // The test environment has no partner client, so this manifest is the token one.
    expect(manifest.auth.type).toBe('api-key')
    expect(manifest.settings[0]).toMatchObject({ key: 'companyId', type: 'remote-select' })
  })

  it('talks to the test environment only when told to, and to no other host', () => {
    expect(tripletexOrigin(undefined)).toBe('https://tripletex.no')
    expect(tripletexOrigin('https://api-test.tripletex.tech/v2')).toBe(
      'https://api-test.tripletex.tech'
    )
    expect(tripletexOrigin('https://evil.example.com/v2')).toBe('https://tripletex.no')
    expect(tripletexOrigin('http://api-test.tripletex.tech')).toBe('https://tripletex.no')
  })
})

describe('the settings page text', () => {
  it('formats every Tripletex string in every language without values to fill in', async () => {
    const { readdirSync, readFileSync } = await import('node:fs')
    const { IntlMessageFormat } = await import('intl-messageformat')
    const walkStrings = (node: unknown, path: string, out: [string, string][]) => {
      if (typeof node === 'string') out.push([path, node])
      else if (node && typeof node === 'object')
        for (const [k, v] of Object.entries(node)) walkStrings(v, `${path}.${k}`, out)
      return out
    }
    for (const locale of readdirSync('messages')) {
      const block = JSON.parse(readFileSync(`messages/${locale}/integrations.json`, 'utf8'))
        .connectors.tripletex
      for (const [path, text] of walkStrings(block, locale, [])) {
        // A brace in the text is a placeholder to next-intl; the settings page
        // passes none, and an unfilled one shows the key instead of the help.
        expect(() => new IntlMessageFormat(text, locale).format(), path).not.toThrow()
      }
    }
    const en = JSON.parse(readFileSync('messages/en/integrations.json', 'utf8')).connectors
      .tripletex
    expect(new IntlMessageFormat(en.settings.invoiceNumbersHelp, 'en').format()).toContain(
      'such as {year} keeps'
    )
  })
})

describe('invoice numbers', () => {
  it('sends a whole number as it is, and nothing for a number Tripletex cannot hold', () => {
    expect(tripletexInvoiceNumber('1001')).toBe(1001)
    expect(tripletexInvoiceNumber('20261043')).toBe(20261043)
    // The default format, a prefix and a leading zero have no equal as a number.
    expect(tripletexInvoiceNumber('2026-1043')).toBeNull()
    expect(tripletexInvoiceNumber('INV-1001')).toBeNull()
    expect(tripletexInvoiceNumber('01001')).toBeNull()
    // Tripletex's invoice number is a 32-bit integer.
    expect(tripletexInvoiceNumber('2147483647')).toBe(2147483647)
    expect(tripletexInvoiceNumber('2147483648')).toBeNull()
    expect(tripletexInvoiceNumber('0')).toBeNull()
    expect(tripletexInvoiceNumber(null)).toBeNull()
  })
})

describe('building the invoice', () => {
  it('sends the invoice with its order and lines in one body, under our number', () => {
    const body = buildInvoice(invoice, options)
    expect(body).toEqual({
      invoiceNumber: 1001,
      invoiceDate: '2026-09-04',
      invoiceDueDate: '2026-09-18',
      customer: { id: 501 },
      orders: [
        {
          customer: { id: 501 },
          orderDate: '2026-09-04',
          deliveryDate: '2026-09-03',
          isPrioritizeAmountsIncludingVat: false,
          reference: 'AB 12345 Toyota Corolla',
          invoiceComment:
            'Kjøretøy: 2018 Toyota Corolla, AB 12345, 84\u00a0200 km\nRear pads at 3 mm.',
          orderLines: [
            {
              description: 'Brake service',
              count: 2,
              unitPriceExcludingVatCurrency: 650,
              vatType: { id: 3 },
              product: { id: 11 },
            },
            {
              description: 'BP-100 Brake pads',
              count: 1,
              unitPriceExcludingVatCurrency: 200,
              vatType: { id: 3 },
              product: { id: 12 },
            },
          ],
        },
      ],
    })
  })

  it('keeps our number in the comment when Tripletex numbers the invoice', () => {
    const body = buildInvoice(
      { ...invoice, invoiceNumber: '2026-1043' },
      { ...options, invoiceNumber: 0 }
    )
    expect(body.invoiceNumber).toBe(0)
    expect(String(orderOf(body).invoiceComment)).toMatch(/^Torqvoice 2026-1043\n/)
  })

  it('books the shop fee with its own product, or with labour when it has none', () => {
    const withFee: AccountingInvoice = {
      ...invoice,
      subtotal: 1550,
      taxAmount: 387.5,
      totalAmount: 1937.5,
      lines: [
        ...invoice.lines,
        {
          kind: 'labor',
          description: 'Shop supplies',
          partNumber: null,
          quantity: 1,
          unitPrice: 50,
          total: 50,
          taxable: true,
          shopFee: true,
        },
      ],
    }
    expect(linesOf(buildInvoice(withFee, options))[2].product).toEqual({ id: 11 })
    expect(
      linesOf(
        buildInvoice(withFee, { ...options, products: { labor: 11, parts: 12, shopFee: 13 } })
      )[2].product
    ).toEqual({ id: 13 })
  })

  it('leaves the product off when none is chosen, so Tripletex uses the VAT code’s account', () => {
    const body = buildInvoice(invoice, {
      ...options,
      products: { labor: null, parts: null, shopFee: null },
    })
    expect(linesOf(body).every((l) => l.product === undefined)).toBe(true)
  })

  it('books a line left out of the VAT under the code for sales without VAT', () => {
    const mixed: AccountingInvoice = {
      ...invoice,
      taxableSubtotal: 1300,
      taxAmount: 325,
      totalAmount: 1825,
      lines: [invoice.lines[0], { ...invoice.lines[1], taxable: false }],
    }
    const lines = linesOf(buildInvoice(mixed, options))
    expect(lines.map((l) => l.vatType)).toEqual([{ id: 3 }, { id: 6 }])
    expect(lineCents(buildInvoice(mixed, options))).toBe(150000)
  })

  it('takes a discount off the lines, since Tripletex has none on the invoice', () => {
    const discounted: AccountingInvoice = {
      ...invoice,
      discountType: 'fixed',
      discountValue: 100,
      discountAmount: 100,
      taxAmount: 350,
      totalAmount: 1750,
    }
    const body = buildInvoice(discounted, options)
    // 1400 net over 1300 and 200: 1213.33 and 186.67, the quantity kept in the text.
    expect(linesOf(body)).toEqual([
      expect.objectContaining({
        description: 'Brake service (2 × 650)',
        count: 1,
        unitPriceExcludingVatCurrency: 1213.33,
      }),
      expect.objectContaining({
        description: 'BP-100 Brake pads (1 × 200)',
        count: 1,
        unitPriceExcludingVatCurrency: 186.67,
      }),
    ])
    expect(lineCents(body)).toBe(140000)
  })

  it('sends prices with VAT in them as such, adding up to what the customer pays', () => {
    const inclusive: AccountingInvoice = {
      ...invoice,
      taxInclusive: true,
      subtotal: 1500,
      taxAmount: 300,
      totalAmount: 1500,
    }
    const body = buildInvoice(inclusive, options)
    expect(orderOf(body).isPrioritizeAmountsIncludingVat).toBe(true)
    expect(linesOf(body)[0]).toMatchObject({ count: 2, unitPriceIncludingVatCurrency: 650 })
    expect(linesOf(body)[0].unitPriceExcludingVatCurrency).toBeUndefined()
    expect(lineCents(body)).toBe(150000)
  })

  it('sends an old invoice that carries only its total as one line for that total', () => {
    const body = buildInvoice(
      { ...invoice, lines: [], subtotal: 0, taxAmount: 100, totalAmount: 500 },
      options
    )
    expect(linesOf(body)).toEqual([
      {
        description: 'Brake service',
        count: 1,
        unitPriceExcludingVatCurrency: 400,
        vatType: { id: 3 },
        product: { id: 11 },
      },
    ])
  })

  it('leaves the vehicle and notes out when the workshop says so', () => {
    const body = buildInvoice(invoice, { ...options, includeVehicle: false, includeNotes: false })
    expect(orderOf(body).invoiceComment).toBeUndefined()
  })

  it('puts the department on the order when one is chosen', () => {
    expect(orderOf(buildInvoice(invoice, { ...options, departmentId: 4 })).department).toEqual({
      id: 4,
    })
  })

  it('fills the reference from the workshop’s choice', () => {
    expect(referenceFor(invoice, 'title')).toBe('Brake service')
    expect(referenceFor(invoice, 'invoiceNumber')).toBe('1001')
    expect(referenceFor({ ...invoice, customerReference: 'PO-48213' }, 'customerReference')).toBe(
      'PO-48213'
    )
    expect(referenceFor(invoice, 'customerReference')).toBe('AB 12345 Toyota Corolla')
    expect(referenceFor(invoice, 'none')).toBeNull()
  })
})

describe('VAT the way Tripletex works it out', () => {
  it('rounds each line on its own, as seen on the test company on 2 Dec 2026', () => {
    // Prices without VAT: the line's net times the rate, half up.
    expect(tripletexLineVat(2, 25, false)).toBe(1)
    expect(tripletexLineVat(6, 25, false)).toBe(2)
    expect(tripletexLineVat(10, 25, false)).toBe(3)
    expect(tripletexLineVat(4, 12, false)).toBe(0)
    // Prices with VAT: the net is the gross over 1.25, half up; the VAT is the rest.
    expect(tripletexLineVat(11, 25, true)).toBe(2)
    expect(tripletexLineVat(13, 25, true)).toBe(3)
    expect(tripletexLineVat(14, 25, true)).toBe(3)
  })
})

describe('VAT on a long invoice', () => {
  it('keeps moving øre until the VAT matches, however many moves that takes', () => {
    // 202 lines at 100.02 without VAT, 25 %: billed VAT 5,051.01, while each
    // line on its own rounds to 25.01 and adds up to 5,052.02.
    const shares = Array.from({ length: 202 }, () => 10_002)
    const taxed = shares.map(() => true)
    const vat = Math.round((202 * 10_002 * 25) / 100)
    expect(vat).toBe(505_101)
    const out = matchVat(shares, taxed, vat, 25, false)
    expect(out.reduce((sum, n) => sum + tripletexLineVat(n, 25, false), 0)).toBe(505_101)
    expect(out.reduce((sum, n) => sum + n, 0)).toBe(202 * 10_002)
    expect(Math.max(...out.map((n) => Math.abs(n - 10_002)))).toBeLessThanOrEqual(4)
  })
})

describe('what Tripletex booked', () => {
  // Rounded to whole kroner: 1,500.32 + 375.08 VAT = 1,875.40, booked as 1,875.00.
  const rounded: TxInvoice = {
    id: 1,
    amount: 1875,
    amountExcludingVat: 1500.32,
    amountRoundoff: -0.4,
  }

  it('reads the VAT without the rounding', () => {
    expect(bookedTotals(rounded)).toEqual({ gross: 187_500, vat: 37_508 })
  })

  it('reports the rounded total, not a VAT difference', () => {
    expect(
      invoiceDifferences(rounded, { invoiceDate: '2026-12-02' }, { gross: 187_540, vat: 37_508 })
    ).toEqual(['total 1875.00 there, 1875.40 here'])
  })
})

describe('VAT on a mixed invoice', () => {
  it('lands on the billed VAT with prices including VAT, a discount and a line without VAT', async () => {
    // The second invoice of the live run on 2 Dec 2026, with its totals worked out the way Torqvoice does.
    const { calculateTotals, discountAmountFor, storedTaxableSubtotal } = await import('@/lib/tax')
    const lines: AccountingInvoice['lines'] = [
      {
        kind: 'labor',
        description: 'Arbeid',
        partNumber: null,
        quantity: 1.5,
        unitPrice: 833.33,
        total: 1249.995,
        taxable: true,
      },
      {
        kind: 'part',
        description: 'Miljøavgift',
        partNumber: null,
        quantity: 1,
        unitPrice: 100.005,
        total: 100.005,
        taxable: false,
      },
    ]
    const subtotal = 1350
    const discountAmount = discountAmountFor(subtotal, 'fixed', 37)
    const taxableSubtotal = storedTaxableSubtotal(subtotal, 1249.995)
    const totals = calculateTotals({
      subtotal,
      discountAmount,
      taxRate: 25,
      taxInclusive: true,
      taxableSubtotal,
    })
    const inv: AccountingInvoice = {
      ...invoice,
      lines,
      subtotal,
      taxableSubtotal,
      discountType: 'fixed',
      discountValue: 37,
      discountAmount,
      taxInclusive: true,
      taxAmount: totals.taxAmount,
      totalAmount: totals.totalAmount,
    }
    const body = buildInvoice(inv, options)
    const booked = linesOf(body)
      .filter((l) => l.vatType?.id === options.vatTypeId)
      .reduce(
        (sum, l) =>
          sum +
          tripletexLineVat(
            Math.round(l.count * (l.unitPriceIncludingVatCurrency ?? 0) * 100),
            25,
            true
          ),
        0
      )
    expect(lineCents(body)).toBe(Math.round(totals.totalAmount * 100))
    expect(booked).toBe(Math.round(totals.taxAmount * 100))
    expect(linesOf(body).map((l) => l.vatType)).toEqual([{ id: 3 }, { id: 6 }])
  })
})

describe('VAT codes', () => {
  it('maps the Norwegian rates to their standard codes', () => {
    expect(vatNumberForRate(25)).toBe('3')
    expect(vatNumberForRate(15)).toBe('31')
    expect(vatNumberForRate(12)).toBe('33')
    expect(vatNumberForRate(11.11)).toBe('32')
    expect(vatNumberForRate(20)).toBeNull()
  })
})

describe('customers', () => {
  it('sends a person as a private individual without the free-text address', () => {
    expect(buildCustomer(customer)).toEqual({
      name: 'Anna Berg',
      isPrivateIndividual: true,
      email: 'anna@example.com',
      invoiceEmail: 'anna@example.com',
      phoneNumber: '912 34 567',
    })
  })

  it('sends a business with its organisation number, however it was typed', () => {
    expect(
      buildCustomer({
        ...customer,
        name: 'Nordmann Transport AS',
        company: 'Nordmann Transport AS',
        taxId: 'NO 987 654 321 MVA',
      })
    ).toMatchObject({ isPrivateIndividual: false, organizationNumber: '987654321' })
  })
})

describe('payments', () => {
  it('picks the payment type for each method', () => {
    expect(methodPaymentTypeKey({ method: 'card', provider: 'stripe' })).toBe('onlinePaymentType')
    expect(methodPaymentTypeKey({ method: 'cash', provider: null })).toBe('cashPaymentType')
    expect(methodPaymentTypeKey({ method: 'card', provider: null })).toBe('cardPaymentType')
    expect(methodPaymentTypeKey({ method: 'transfer', provider: null })).toBe('transferPaymentType')
    expect(methodPaymentTypeKey({ method: 'other', provider: null })).toBeNull()
  })

  it('reads the payments on an invoice, leaving out its own voucher and reversed ones', () => {
    const remote: TxInvoice = {
      id: 1,
      voucher: { id: 100 },
      postings: [
        { id: 1, amount: 1875, voucher: { id: 100 } },
        { id: 2, amount: -500, date: '2026-09-05', postingRuleId: 7, voucher: { id: 201 } },
        {
          id: 3,
          amount: -300,
          date: '2026-09-06',
          voucher: { id: 202, reverseVoucher: { id: 203 } },
        },
        { id: 4, amount: 300, date: '2026-09-07', voucher: { id: 203 } },
        { id: 5, amount: -1075, date: '2026-09-08', voucher: { id: 204 } },
        // A credit note, as Tripletex shows it on the credited invoice.
        {
          id: 6,
          amount: -1875,
          date: '2026-09-09',
          type: 'OUTGOING_INVOICE_CUSTOMER_POSTING',
          voucher: { id: 205 },
        },
      ],
    }
    expect(paymentsOn(remote, new Set([204]))).toEqual([
      { voucherId: 201, amount: 50000, date: '2026-09-05', paymentTypeId: 7 },
    ])
  })

  it('calls a payment into the cash account cash, and anything else a transfer', () => {
    expect(localPaymentMethod({ id: 1, debitAccount: { id: 9, number: 1900 } })).toBe('cash')
    expect(localPaymentMethod({ id: 1, debitAccount: { id: 9, number: 1920 } })).toBe('transfer')
    expect(localPaymentMethod(undefined)).toBe('transfer')
  })
})

describe('errors', () => {
  it('reads Tripletex’s error envelope into one line', () => {
    expect(
      errorMessage(
        JSON.stringify({
          status: 422,
          code: 18000,
          message: 'Validering feilet.',
          validationMessages: [{ field: 'invoiceNumber', message: 'Fakturanummeret er i bruk.' }],
          requestId: 'abc',
        })
      )
    ).toBe('Validering feilet.; invoiceNumber: Fakturanummeret er i bruk.')
    expect(errorMessage('Bad gateway')).toBe('Bad gateway')
  })
})

describe('rounding against the printed invoice', () => {
  /** A small seeded generator, so a failure names a case that can be run again. */
  function rng(seed: number) {
    let s = seed >>> 0
    return () => {
      s = (s * 1664525 + 1013904223) >>> 0
      return s / 2 ** 32
    }
  }

  it('lands the lines on the printed net and Tripletex’s VAT on the billed VAT, for thousands of invoices', async () => {
    const { calculateTotals, discountAmountFor, storedTaxableSubtotal } = await import('@/lib/tax')
    const next = rng(20261202)
    const vatMisses: { label: string; lines: number }[] = []
    const pick = <T>(xs: T[]) => xs[Math.floor(next() * xs.length)]
    for (let n = 0; n < 3000; n++) {
      const lines = Array.from({ length: 1 + Math.floor(next() * 6) }, (_, i) => {
        const quantity = pick([0.25, 0.3, 0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 3.3, 7])
        const unitPrice = Math.round(next() * 500_000) / 100
        return {
          kind: (i % 2 ? 'part' : 'labor') as 'part' | 'labor',
          description: `Line ${i}`,
          partNumber: null,
          quantity,
          unitPrice,
          total: quantity * unitPrice,
          taxable: next() > 0.2,
        }
      })
      const subtotal = lines.reduce((a, l) => a + l.total, 0)
      const taxableRaw = lines.filter((l) => l.taxable).reduce((a, l) => a + l.total, 0)
      const discountType = pick([null, 'percentage', 'fixed'])
      const discountValue =
        discountType === 'percentage' ? pick([5, 7.5, 10, 12.5]) : Math.round(next() * 5000) / 100
      const discountAmount = discountAmountFor(subtotal, discountType, discountValue)
      const taxRate = pick([25, 15, 12])
      const taxInclusive = next() > 0.5
      const taxableSubtotal = storedTaxableSubtotal(subtotal, taxableRaw)
      const totals = calculateTotals({
        subtotal,
        discountAmount,
        taxRate,
        taxInclusive,
        taxableSubtotal,
      })
      const inv: AccountingInvoice = {
        ...invoice,
        subtotal,
        taxableSubtotal,
        discountType,
        discountValue,
        discountAmount,
        taxRate,
        taxInclusive,
        taxAmount: totals.taxAmount,
        totalAmount: totals.totalAmount,
        lines,
      }
      const body = buildInvoice(inv, options)
      const label = `case ${n}: ${JSON.stringify({ lines: lines.map((l) => [l.quantity, l.unitPrice, l.taxable]), discountType, discountValue, taxRate, taxInclusive })}`
      const printed = Math.round(totals.totalAmount * 100)
      const tax = Math.round(totals.taxAmount * 100)
      expect(lineCents(body), label).toBe(taxInclusive ? printed : printed - tax)
      // The VAT Tripletex will work out, line by line, against the VAT billed.
      const booked = linesOf(body).reduce((sum, l) => {
        if (l.vatType?.id !== options.vatTypeId) return sum
        const price = l.unitPriceExcludingVatCurrency ?? l.unitPriceIncludingVatCurrency ?? 0
        return sum + tripletexLineVat(Math.round(l.count * price * 100), taxRate, taxInclusive)
      }, 0)
      if (booked !== tax) vatMisses.push({ label, lines: lines.filter((l) => l.taxable).length })
      // The base of each VAT code is the one the invoice charged VAT on.
      if (lines.some((l) => l.taxable) && lines.some((l) => !l.taxable)) {
        const taxedBase = linesOf(body)
          .filter((l) => l.vatType?.id === options.vatTypeId)
          .reduce(
            (sum, l) =>
              sum +
              Math.round(
                l.count *
                  ((l.unitPriceExcludingVatCurrency ?? l.unitPriceIncludingVatCurrency) as number) *
                  100
              ),
            0
          )
        const printed = Math.round(totals.totalAmount * 100)
        const base = taxInclusive ? printed : printed - tax
        const { taxableBaseFor } = await import('@/lib/tax')
        expect(taxedBase, label).toBe(
          Math.round(taxableBaseFor(base / 100, subtotal, taxableSubtotal) * 100)
        )
      }
    }
    // Without moving øre between lines, about one invoice in four would book
    // another VAT than was billed (798 of these 3000). Øre move only between
    // lines that carry VAT, so an invoice with a single such line has nothing
    // to trade with and a few of those may still miss (the read-back after
    // the push says so); nothing else may.
    expect(vatMisses.filter((m) => m.lines > 1).map((m) => m.label)).toEqual([])
    expect(vatMisses.length).toBeLessThan(10)
  })
})
