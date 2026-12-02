import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  AccountingCustomer,
  AccountingInvoice,
  AccountingPayment,
} from '@/features/integrations/Lib/accounting-sync'
import type { ConnectorContext, LinkRecord, LogLevel } from '@/features/integrations/Lib/types'

/**
 * The connector against a scripted Tripletex: every request it makes is
 * recorded and answered by a small in-memory company, so the exact paths,
 * query parameters and bodies that would reach Tripletex are asserted
 * without one. The loaders that read this app's database are fixtures.
 */

const loadInvoice = vi.fn<(orgId: string, id: string) => Promise<AccountingInvoice | null>>()
const loadPayment = vi.fn<(orgId: string, id: string) => Promise<AccountingPayment | null>>()
const loadCustomer = vi.fn<(orgId: string, id: string) => Promise<AccountingCustomer | null>>()
const loadPdf = vi.fn<() => Promise<{ buffer: Uint8Array; filename: string } | null>>()
const recordPulledPayment = vi.fn()
const removePulledPayment = vi.fn()
const workshopCurrency = vi.fn<() => Promise<string | null>>()

vi.mock('@/features/integrations/Lib/accounting-sync', () => ({
  INVOICE_ENTITY: 'ServiceRecord',
  CUSTOMER_ENTITY: 'Customer',
  PAYMENT_ENTITY: 'Payment',
  loadInvoiceForAccounting: (orgId: string, id: string) => loadInvoice(orgId, id),
  loadPaymentForAccounting: (orgId: string, id: string) => loadPayment(orgId, id),
  loadCustomerForAccounting: (orgId: string, id: string) => loadCustomer(orgId, id),
  loadInvoicePdfForAccounting: () => loadPdf(),
  recordPulledPayment: (...args: unknown[]) => recordPulledPayment(...args),
  removePulledPayment: (...args: unknown[]) => removePulledPayment(...args),
  workshopCurrency: () => workshopCurrency(),
  workshopVehicleLabel: async () => 'Kjøretøy',
  workshopDistanceUnit: async () => 'km',
}))

let cloud = false
vi.mock('@/lib/cloud-instance', () => ({ isCloudInstance: () => cloud }))

const { connector } = await import('@/integrations/tripletex/server')

const COMPANY = 77

interface Call {
  method: string
  path: string
  query: Record<string, string>
  body: Record<string, unknown> | null
  form: Record<string, string> | null
  authorization: string | null
}

interface Posting {
  id: number
  date: string
  amount: number
  postingRuleId?: number
  voucher: { id: number; reverseVoucher?: { id: number } | null }
}

interface Invoice {
  invoiceComment: string
  id: number
  invoiceNumber: number
  invoiceDate: string
  invoiceDueDate: string
  customer: { id: number }
  amount: number
  amountExcludingVat: number
  amountRoundoff: number
  amountOutstanding: number
  isCredited: boolean
  isCreditNote: boolean
  voucher: { id: number }
  postings: Posting[]
}

/**
 * A Tripletex company with the standard VAT codes, two payment types and
 * nothing else, which accepts what it is sent and works out the VAT of an
 * invoice the way the spec says it does: from each line's VAT code.
 */
function fakeTripletex(
  opts: {
    vatRegistration?: string
    customersReadOnly?: boolean
    /** Company details refused, as for a connection without access to them. */
    companyHidden?: boolean
    /** Round each invoice to whole kroner, as the company setting does. */
    roundToKroner?: boolean
  } = {}
) {
  /** Answer this many reads of a single invoice with 500, as a run that dies there. */
  const failures = { invoiceReads: 0 }
  const calls: Call[] = []
  const customers: Record<string, unknown>[] = []
  const invoices = new Map<number, Invoice>()
  const orders = new Map<number, Record<string, unknown>>()
  const attachments: { voucherId?: number; orderId?: number; mode?: string }[] = []
  let nextId = 1000
  const vatTypes = [
    { id: 1, number: '0', name: 'Ingen avgiftsbehandling', percentage: 0 },
    { id: 3, number: '3', name: 'Utgående mva, høy sats', percentage: 25 },
    { id: 31, number: '31', name: 'Utgående mva, middels sats', percentage: 15 },
    { id: 5, number: '5', name: 'Ingen utgående mva (innenfor mva-loven)', percentage: 0 },
    { id: 6, number: '6', name: 'Utenfor mva-loven', percentage: 0 },
  ]
  const paymentTypes = [
    { id: 21, description: 'Kontant', debitAccount: { id: 1, number: 1900 } },
    { id: 22, description: 'Betalt til bank', debitAccount: { id: 2, number: 1920 } },
  ]

  function makeInvoice(body: Record<string, unknown>, order: Record<string, unknown>): Invoice {
    let net = 0
    let vat = 0
    for (const l of order.orderLines as Record<string, unknown>[]) {
      const rate =
        (vatTypes.find((t) => t.id === (l.vatType as { id: number } | undefined)?.id)?.percentage ??
          0) / 100
      const count = l.count as number
      if (typeof l.unitPriceIncludingVatCurrency === 'number') {
        const gross = Math.round(count * l.unitPriceIncludingVatCurrency * 100)
        const lineVat = Math.round(gross - gross / (1 + rate))
        net += gross - lineVat
        vat += lineVat
      } else {
        const lineNet = Math.round(count * (l.unitPriceExcludingVatCurrency as number) * 100)
        net += lineNet
        vat += Math.round(lineNet * rate)
      }
    }
    const id = nextId++
    const voucherId = nextId++
    const exact = (net + vat) / 100
    const amount = opts.roundToKroner ? Math.round(exact) : exact
    return {
      invoiceComment: (order.invoiceComment as string | undefined) ?? '',
      id,
      invoiceNumber: (body.invoiceNumber as number) || 50001,
      invoiceDate: body.invoiceDate as string,
      invoiceDueDate: body.invoiceDueDate as string,
      customer: body.customer as { id: number },
      amount,
      amountExcludingVat: net / 100,
      amountRoundoff: Math.round((amount - exact) * 100) / 100,
      amountOutstanding: amount,
      isCredited: false,
      isCreditNote: false,
      voucher: { id: voucherId },
      postings: [
        { id: nextId++, date: body.invoiceDate as string, amount, voucher: { id: voucherId } },
      ],
    }
  }

  function outstanding(inv: Invoice): number {
    if (inv.isCredited) return 0
    const sum = inv.postings
      .filter((p) => !p.voucher.reverseVoucher)
      .reduce((a, p) => a + Math.round(p.amount * 100), 0)
    return sum / 100
  }

  function answer(call: Call): { status?: number; json?: unknown } {
    const { method, path, query } = call
    if (path === '/v2/token/session/>whoAmI') {
      return {
        json: {
          value: {
            companyId: COMPANY,
            // As Tripletex answers a connection without access to company details.
            company: null,
          },
        },
      }
    }
    const companyGet = path.match(/^\/v2\/company\/(\d+)$/)
    if (companyGet) {
      if (opts.companyHidden)
        return { status: 403, json: { status: 403, code: 9000, message: 'No access' } }
      return {
        json: {
          value: { id: COMPANY, name: 'Torqvoice testselskap', organizationNumber: '999999999' },
        },
      }
    }
    if (path === '/v2/ledger/vatSettings') {
      return {
        json: { value: { vatRegistrationStatus: opts.vatRegistration ?? 'VAT_REGISTERED' } },
      }
    }
    if (path === '/v2/ledger/vatType') return { json: { values: vatTypes } }
    if (path === '/v2/invoice/paymentType') return { json: { values: paymentTypes } }
    if (path === '/v2/customer' && method === 'GET') {
      const found = customers.filter(
        (c) =>
          (!query.organizationNumber || c.organizationNumber === query.organizationNumber) &&
          (!query.email || c.email === query.email) &&
          (!query.customerName || c.name === query.customerName)
      )
      return { json: { values: found } }
    }
    if (path === '/v2/customer' && method === 'POST') {
      const c = { id: nextId++, ...call.body }
      customers.push(c)
      return { status: 201, json: { value: c } }
    }
    const customerPut = path.match(/^\/v2\/customer\/(\d+)$/)
    if (customerPut && method === 'PUT') {
      const c = customers.find((x) => x.id === Number(customerPut[1]))
      if (!c) return { status: 404, json: { status: 404, code: 6000, message: 'Not found' } }
      const changed = Object.entries(call.body ?? {}).find(([k, v]) => c[k] !== v)
      if (opts.customersReadOnly && changed) {
        return {
          status: 422,
          json: {
            status: 422,
            code: 18000,
            message: 'Validering feilet.',
            validationMessages: [
              { field: changed[0], message: 'Oppdatering av dette feltet er ikke tillatt.' },
            ],
          },
        }
      }
      Object.assign(c, call.body)
      return { json: { value: c } }
    }
    if (path === '/v2/order' && method === 'POST') {
      const id = nextId++
      orders.set(id, { id, ...call.body })
      return { status: 201, json: { value: { id } } }
    }
    const orderAttach = path.match(/^\/v2\/order\/(\d+)\/:attach$/)
    if (orderAttach) {
      attachments.push({ orderId: Number(orderAttach[1]), mode: query.addToInvoiceMode })
      return { json: { value: { id: nextId++ } } }
    }
    if (path === '/v2/invoice' && method === 'POST') {
      const body = call.body as Record<string, unknown>
      const [orderRef] = body.orders as Record<string, unknown>[]
      const order = orderRef.orderLines
        ? orderRef
        : (orders.get(orderRef.id as number) as Record<string, unknown>)
      const number = body.invoiceNumber as number
      if (number && [...invoices.values()].some((i) => i.invoiceNumber === number)) {
        return {
          status: 422,
          json: { status: 422, code: 18000, message: 'Fakturanummeret er allerede i bruk.' },
        }
      }
      const inv = makeInvoice(body, order)
      invoices.set(inv.id, inv)
      return { status: 201, json: { value: { id: inv.id } } }
    }
    if (path === '/v2/invoice' && method === 'GET') {
      let found = [...invoices.values()]
      if (query.invoiceNumber)
        found = found.filter((i) => String(i.invoiceNumber) === query.invoiceNumber)
      if (query.customerId) found = found.filter((i) => String(i.customer.id) === query.customerId)
      if (query.id) {
        const ids = new Set(query.id.split(',').map(Number))
        found = found.filter((i) => ids.has(i.id))
      }
      return { json: { values: found.map((i) => ({ ...i, amountOutstanding: outstanding(i) })) } }
    }
    const invoiceGet = path.match(/^\/v2\/invoice\/(\d+)$/)
    if (invoiceGet && method === 'GET') {
      if (failures.invoiceReads > 0) {
        failures.invoiceReads--
        return { status: 500, json: { status: 500, code: 1000, message: 'Internal error' } }
      }
      const inv = invoices.get(Number(invoiceGet[1]))
      if (!inv)
        return { status: 404, json: { status: 404, code: 6000, message: 'Object not found' } }
      return { json: { value: { ...inv, amountOutstanding: outstanding(inv) } } }
    }
    const pay = path.match(/^\/v2\/invoice\/(\d+)\/:payment$/)
    if (pay) {
      const inv = invoices.get(Number(pay[1])) as Invoice
      inv.postings.push({
        id: nextId++,
        date: query.paymentDate,
        amount: -Number(query.paidAmount),
        postingRuleId: Number(query.paymentTypeId),
        voucher: { id: nextId++ },
      })
      return { json: { value: { id: inv.id } } }
    }
    const credit = path.match(/^\/v2\/invoice\/(\d+)\/:createCreditNote$/)
    if (credit) {
      const inv = invoices.get(Number(credit[1])) as Invoice
      inv.isCredited = true
      return { json: { value: { id: nextId++ } } }
    }
    const reverse = path.match(/^\/v2\/ledger\/voucher\/(\d+)\/:reverse$/)
    if (reverse) {
      const voucherId = Number(reverse[1])
      for (const inv of invoices.values()) {
        for (const p of inv.postings) {
          if (p.voucher.id === voucherId) p.voucher.reverseVoucher = { id: nextId++ }
        }
      }
      return { json: { value: { id: nextId++ } } }
    }
    const voucherAttach = path.match(/^\/v2\/ledger\/voucher\/(\d+)\/attachment$/)
    if (voucherAttach) {
      attachments.push({ voucherId: Number(voucherAttach[1]) })
      return { status: 201, json: { value: {} } }
    }
    throw new Error(`unexpected ${method} ${path}`)
  }

  return { calls, customers, invoices, attachments, answer, paymentTypes, failures }
}

function makeCtx(input: {
  settings?: Record<string, unknown>
  credentials?: Record<string, unknown>
  tx: ReturnType<typeof fakeTripletex>
  /** Answer this many calls with 401 first, as Tripletex does for a session it has let go of. */
  unauthorized?: number
}) {
  let unauthorized = input.unauthorized ?? 0
  const links = new Map<string, LinkRecord & { entityId: string; entityType: string }>()
  const logs: { level: LogLevel; message: string }[] = []
  const state: Record<string, unknown> = {}
  const key = (t: string, e: string) => `${t}:${e}`
  const ctx: ConnectorContext = {
    connection: {
      id: 'conn1',
      organizationId: 'org1',
      connectorId: 'tripletex',
      settings: { zeroVatType: '6', ...input.settings },
      state,
      externalAccountId: `tripletex-${COMPANY}`,
    },
    credentials: input.credentials ?? { accessToken: 'tok', refreshToken: 'ref' },
    http: {
      async fetch(url: string, init?: RequestInit): Promise<Response> {
        const u = new URL(url)
        expect(u.origin).toBe('https://tripletex.no')
        const body = init?.body
        const call: Call = {
          method: init?.method ?? 'GET',
          path: decodeURIComponent(u.pathname),
          query: Object.fromEntries(u.searchParams.entries()),
          body: typeof body === 'string' ? (JSON.parse(body) as Record<string, unknown>) : null,
          form:
            body instanceof FormData
              ? Object.fromEntries(
                  [...body.entries()].map(([k, v]) => [
                    k,
                    typeof v === 'string' ? v : `file:${v.name}:${v.type}`,
                  ])
                )
              : null,
          authorization: new Headers(init?.headers).get('authorization'),
        }
        input.tx.calls.push(call)
        if (unauthorized > 0) {
          unauthorized--
          return new Response(
            JSON.stringify({ status: 401, code: 3000, message: 'Unauthorized' }),
            {
              status: 401,
            }
          )
        }
        const reply = input.tx.answer(call)
        return new Response(reply.json === undefined ? null : JSON.stringify(reply.json), {
          status: reply.status ?? 200,
          headers: { 'x-tlx-request-id': 'req-1' },
        })
      },
      async json<T>(): Promise<T> {
        throw new Error('not used')
      },
    },
    links: {
      async get(t, e) {
        return links.get(key(t, e)) ?? null
      },
      async set(t, e, link) {
        const prev = links.get(key(t, e))
        links.set(key(t, e), {
          entityType: t,
          entityId: e,
          remoteId: link.remoteId,
          remoteUrl: link.remoteUrl ?? null,
          metadata: link.metadata === undefined ? (prev?.metadata ?? null) : link.metadata,
          checksum: link.checksum ?? null,
        })
      },
      async remove(t, e) {
        links.delete(key(t, e))
      },
      async remoteIds(t) {
        return new Set([...links.values()].filter((l) => l.entityType === t).map((l) => l.remoteId))
      },
      async byRemoteId(t, remoteId) {
        return (
          [...links.values()].find((l) => l.entityType === t && l.remoteId === remoteId) ?? null
        )
      },
    },
    async log(level, message) {
      logs.push({ level, message })
    },
    async saveState(patch) {
      Object.assign(state, patch)
    },
    timezone: 'Europe/Oslo',
    appUrl: 'https://shop.example.com',
  }
  return { ctx, links, logs, state }
}

const customer: AccountingCustomer = {
  id: 'cus1',
  name: 'Test Kunde',
  email: 'test@example.com',
  phone: null,
  address: null,
  company: null,
  taxId: null,
  taxExempt: false,
  customerNumber: null,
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
  mileage: null,
  notes: null,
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
  vehicle: null,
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
      partNumber: null,
      quantity: 1,
      unitPrice: 200,
      total: 200,
      taxable: true,
    },
  ],
  payments: [],
}

const payment: AccountingPayment = {
  id: 'pay1',
  serviceRecordId: 'svc1',
  amount: 500,
  date: new Date('2026-09-05T10:00:00Z'),
  method: 'cash',
  note: null,
  provider: null,
  externalId: null,
}

const push = (t: ReturnType<typeof makeCtx>, id = 'svc1') =>
  connector.jobs['accounting.invoice'](t.ctx, { entityId: id })
const pushPay = (t: ReturnType<typeof makeCtx>, id = 'pay1') =>
  connector.jobs['accounting.payment'](t.ctx, { entityId: id })
const pull = (t: ReturnType<typeof makeCtx>) => connector.jobs['accounting.pull'](t.ctx, {})

const warnings = (t: ReturnType<typeof makeCtx>) =>
  t.logs.filter((l) => l.level === 'warn').map((l) => l.message)

beforeEach(() => {
  vi.clearAllMocks()
  loadInvoice.mockResolvedValue(invoice)
  loadPayment.mockResolvedValue(payment)
  loadCustomer.mockResolvedValue(customer)
  loadPdf.mockResolvedValue({ buffer: new Uint8Array([37, 80, 68, 70]), filename: '1001.pdf' })
  workshopCurrency.mockResolvedValue('NOK')
  recordPulledPayment.mockResolvedValue({ id: 'pulled1', created: true })
  removePulledPayment.mockResolvedValue(true)
})

describe('Tripletex: pushing an invoice', () => {
  it('creates the customer and the invoice under our number, checks the amounts and files the PDF', async () => {
    const tx = fakeTripletex()
    const t = makeCtx({ tx })
    const out = await push(t)
    expect(out?.summary).toBe(
      'invoice 1001 created, 1875.00 with 375.00 VAT confirmed in Tripletex'
    )

    const create = tx.calls.find((c) => c.method === 'POST' && c.path === '/v2/invoice')
    // Tripletex sends a new invoice to the customer unless told not to.
    expect(create?.query).toEqual({ sendToCustomer: 'false' })
    expect(create?.body).toMatchObject({
      invoiceNumber: 1001,
      invoiceDate: '2026-09-04',
      invoiceDueDate: '2026-09-18',
    })
    const customerCreate = tx.calls.find((c) => c.method === 'POST' && c.path === '/v2/customer')
    expect(customerCreate?.body).toEqual({
      name: 'Test Kunde',
      isPrivateIndividual: true,
      email: 'test@example.com',
      invoiceEmail: 'test@example.com',
    })
    const [inv] = tx.invoices.values()
    expect(tx.attachments).toEqual([{ voucherId: inv.voucher.id }])
    const attach = tx.calls.find((c) => c.path.endsWith('/attachment'))
    expect(attach?.form).toEqual({ file: 'file:1001.pdf:application/pdf' })
  })

  it('does nothing more when nothing changed', async () => {
    const tx = fakeTripletex()
    const t = makeCtx({ tx })
    await push(t)
    const before = tx.calls.length
    expect((await push(t))?.summary).toBe('invoice 1001 unchanged')
    expect(tx.calls.slice(before).some((c) => c.method !== 'GET')).toBe(false)
  })

  it('does not send a number Tripletex cannot hold, and says how to fix it', async () => {
    loadInvoice.mockResolvedValue({ ...invoice, invoiceNumber: '2026-1043' })
    const tx = fakeTripletex()
    const t = makeCtx({ tx })
    expect((await push(t))?.summary).toBe(
      'invoice 2026-1043 not sent, number is not a whole number'
    )
    expect(warnings(t)[0]).toMatch(/only takes whole numbers/)
    expect(tx.invoices.size).toBe(0)
  })

  it('lets Tripletex number the invoice when the workshop says so, keeping ours in the comment', async () => {
    loadInvoice.mockResolvedValue({ ...invoice, invoiceNumber: '2026-1043' })
    const tx = fakeTripletex()
    const t = makeCtx({ tx, settings: { invoiceNumbers: 'tripletex' } })
    await push(t)
    const create = tx.calls.find((c) => c.method === 'POST' && c.path === '/v2/invoice')
    expect(create?.body?.invoiceNumber).toBe(0)
    const [order] = create?.body?.orders as Record<string, unknown>[]
    expect(order.invoiceComment).toBe('Torqvoice 2026-1043')
  })

  it('waits for the bookkeeper to choose a VAT code before sending a sale without VAT', async () => {
    loadInvoice.mockResolvedValue({ ...invoice, taxRate: 0, taxAmount: 0, totalAmount: 1500 })
    const tx = fakeTripletex()
    const t = makeCtx({ tx, settings: { zeroVatType: '' } })
    expect((await push(t))?.summary).toBe(
      'invoice 1001 not sent, VAT code for sales without VAT not chosen'
    )
    expect(warnings(t)[0]).toMatch(/Choose the VAT code for sales without VAT/)

    const chosen = makeCtx({ tx, settings: { zeroVatType: '5' } })
    await push(chosen)
    const create = tx.calls.find((c) => c.method === 'POST' && c.path === '/v2/invoice')
    const [order] = create?.body?.orders as { orderLines: { vatType: { id: number } }[] }[]
    expect(order.orderLines.map((l) => l.vatType.id)).toEqual([5, 5])
  })

  it('books everything without VAT in a company outside the VAT register', async () => {
    loadInvoice.mockResolvedValue({ ...invoice, taxRate: 0, taxAmount: 0, totalAmount: 1500 })
    const tx = fakeTripletex({ vatRegistration: 'VAT_NOT_REGISTERED' })
    const t = makeCtx({ tx, settings: { zeroVatType: '' } })
    await push(t)
    const create = tx.calls.find((c) => c.method === 'POST' && c.path === '/v2/invoice')
    const [order] = create?.body?.orders as { orderLines: { vatType: { id: number } }[] }[]
    expect(order.orderLines.map((l) => l.vatType.id)).toEqual([1, 1])
  })

  it('refuses a rate Norway has no VAT code for', async () => {
    loadInvoice.mockResolvedValue({ ...invoice, taxRate: 20, taxAmount: 300, totalAmount: 1800 })
    const tx = fakeTripletex()
    const t = makeCtx({ tx })
    expect((await push(t))?.summary).toBe('invoice 1001 not sent, no VAT code for 20%')
  })

  it('does not send a workshop that bills in another currency', async () => {
    workshopCurrency.mockResolvedValue('EUR')
    const tx = fakeTripletex()
    expect((await push(makeCtx({ tx })))?.summary).toBe(
      'not sent: the workshop bills in EUR and Tripletex keeps NOK'
    )
  })

  it('warns when Tripletex books other amounts than the customer was billed', async () => {
    // 3 × 33.33 at 25 %: Tripletex works out 24.9975 as 25.00, the invoice says 24.99.
    loadInvoice.mockResolvedValue({
      ...invoice,
      subtotal: 99.99,
      taxAmount: 24.99,
      totalAmount: 124.98,
      lines: [{ ...invoice.lines[0], quantity: 3, unitPrice: 33.33, total: 99.99 }],
    })
    const tx = fakeTripletex()
    const t = makeCtx({ tx })
    expect((await push(t))?.summary).toBe('invoice 1001 created, amounts differ in Tripletex')
    expect(warnings(t)[0]).toBe(
      'Invoice 1001: Tripletex booked 124.99 with 25.00 VAT, the invoice here is 124.98 with 24.99 VAT'
    )
  })

  it('takes over an invoice Tripletex already has under this number with the same date and total', async () => {
    const tx = fakeTripletex()
    await push(makeCtx({ tx }))
    const fresh = makeCtx({ tx })
    expect((await push(fresh))?.summary).toBe('invoice 1001 linked')
    expect(tx.invoices.size).toBe(1)
  })

  it('does not touch another invoice that has the number', async () => {
    const tx = fakeTripletex()
    await push(makeCtx({ tx }))
    loadInvoice.mockResolvedValue({ ...invoice, totalAmount: 2000, taxAmount: 400, subtotal: 1600 })
    const fresh = makeCtx({ tx })
    expect((await push(fresh))?.summary).toBe('invoice 1001 not sent, number taken in Tripletex')
    expect(warnings(fresh)[0]).toMatch(/already has an invoice numbered 1001/)
  })

  it('never asks Tripletex to send the invoice or the credit note to the customer', async () => {
    const tx = fakeTripletex()
    const t = makeCtx({ tx, settings: { invoiceNumbers: 'tripletex' } })
    await push(t)
    loadInvoice.mockResolvedValue({ ...invoice, status: 'cancelled' })
    await push(t)
    const sends = tx.calls.filter(
      (c) =>
        (c.path === '/v2/invoice' && c.method === 'POST') || c.path.endsWith(':createCreditNote')
    )
    expect(sends).toHaveLength(2)
    expect(sends.every((c) => c.query.sendToCustomer === 'false')).toBe(true)
    expect(tx.calls.some((c) => c.path.endsWith(':send') || c.path.startsWith('/v2/order'))).toBe(
      false
    )
    const customerWrites = tx.calls.filter((c) => c.path.startsWith('/v2/customer') && c.body)
    expect(customerWrites.every((c) => !('invoiceSendMethod' in (c.body ?? {})))).toBe(true)
  })
})

describe('Tripletex: customers', () => {
  it('leaves a customer found in Tripletex as it is until the customer is edited here', async () => {
    const tx = fakeTripletex()
    tx.customers.push({
      id: 42,
      name: 'Test Kunde',
      email: 'test@example.com',
      phoneNumber: '22 00 00 00',
    })
    const t = makeCtx({ tx })
    await push(t)
    loadInvoice.mockResolvedValue({ ...invoice, invoiceNumber: '1002', id: 'svc2' })
    await push(t, 'svc2')
    expect(tx.calls.some((c) => c.method === 'PUT' && c.path.startsWith('/v2/customer'))).toBe(
      false
    )
    expect(tx.customers).toHaveLength(1)

    loadInvoice.mockResolvedValue({
      ...invoice,
      invoiceNumber: '1003',
      id: 'svc3',
      customer: { ...customer, email: 'ny@example.com' },
    })
    await push(t, 'svc3')
    const put = tx.calls.find((c) => c.method === 'PUT' && c.path === '/v2/customer/42')
    expect(put?.body).toMatchObject({ email: 'ny@example.com' })
  })

  it('never writes to a Tripletex customer when keeping details up to date is off', async () => {
    const tx = fakeTripletex()
    const t = makeCtx({ tx, settings: { updateContacts: false } })
    await push(t)
    const [created] = tx.customers
    const edited = {
      ...invoice,
      id: 'svc2',
      invoiceNumber: '1002',
      customer: { ...customer, name: 'Test Kunde Nytt Navn', email: 'ny@example.com' },
    }
    loadInvoice.mockResolvedValue(edited)
    loadCustomer.mockResolvedValue(edited.customer)
    expect((await push(t, 'svc2'))?.summary).toMatch(/^invoice 1002 created/)
    expect(
      (await connector.jobs['accounting.customer'](t.ctx, { entityId: 'cus1' }))?.summary
    ).toBe('customer updates switched off')
    expect(tx.calls.some((c) => c.method === 'PUT' && c.path.startsWith('/v2/customer'))).toBe(
      false
    )
    expect(tx.customers).toEqual([created])
    const second = tx.calls.filter((c) => c.method === 'POST' && c.path === '/v2/invoice')[1]
    expect(second?.body?.customer).toEqual({ id: created.id })
  })

  it('copies a customer edit to Tripletex when keeping details up to date is on', async () => {
    const tx = fakeTripletex()
    const t = makeCtx({ tx })
    await push(t)
    const [created] = tx.customers
    loadCustomer.mockResolvedValue({ ...customer, name: 'Test Kunde Nytt Navn' })
    expect(
      (await connector.jobs['accounting.customer'](t.ctx, { entityId: 'cus1' }))?.summary
    ).toBe('customer updated')
    const put = tx.calls.find((c) => c.method === 'PUT' && c.path === `/v2/customer/${created.id}`)
    expect(put?.body).toMatchObject({ name: 'Test Kunde Nytt Navn' })
  })

  it('clears a detail in Tripletex that was cleared here', async () => {
    const tx = fakeTripletex()
    const t = makeCtx({ tx })
    await push(t)
    const [created] = tx.customers
    expect(created).toMatchObject({ email: customer.email, invoiceEmail: customer.email })
    loadCustomer.mockResolvedValue({ ...customer, email: null })
    expect(
      (await connector.jobs['accounting.customer'](t.ctx, { entityId: 'cus1' }))?.summary
    ).toBe('customer updated')
    expect(tx.customers[0]).toMatchObject({ email: '', invoiceEmail: '' })
    // Cleared once: the next run has nothing left to send.
    await connector.jobs['accounting.customer'](t.ctx, { entityId: 'cus1' })
    expect(
      tx.calls.filter((c) => c.method === 'PUT' && c.path.startsWith('/v2/customer'))
    ).toHaveLength(1)
  })

  it('still books the invoice when Tripletex will not take a customer change, and says so once', async () => {
    const tx = fakeTripletex({ customersReadOnly: true })
    const t = makeCtx({ tx })
    await push(t)
    const edited = {
      ...invoice,
      id: 'svc2',
      invoiceNumber: '1002',
      customer: { ...customer, name: 'Test Kunde Nytt Navn' },
    }
    loadInvoice.mockResolvedValue(edited)
    expect((await push(t, 'svc2'))?.summary).toMatch(/^invoice 1002 created/)
    loadInvoice.mockResolvedValue({ ...edited, id: 'svc3', invoiceNumber: '1003' })
    expect((await push(t, 'svc3'))?.summary).toMatch(/^invoice 1003 created/)
    expect(warnings(t)).toEqual([
      expect.stringMatching(
        /^Test Kunde Nytt Navn changed here, but Tripletex did not take the change/
      ),
    ])
  })
})

describe('Tripletex: a changed or cancelled invoice', () => {
  const changed = { ...invoice, totalAmount: 2000, taxAmount: 400, subtotal: 1600 }

  it('leaves an invoice under our number for the bookkeeper, once, since the number cannot be used again', async () => {
    const tx = fakeTripletex()
    const t = makeCtx({ tx })
    await push(t)
    loadInvoice.mockResolvedValue(changed)
    expect((await push(t))?.summary).toBe('invoice 1001 left as it is in Tripletex, changed here')
    expect((await push(t))?.summary).toBe('invoice 1001 left as it is in Tripletex, changed here')
    expect(warnings(t)).toHaveLength(1)
    expect(warnings(t)[0]).toMatch(/credit it and enter the correction in Tripletex/)
    expect(tx.calls.some((c) => c.path.endsWith(':createCreditNote'))).toBe(false)
  })

  it('credits and enters again when Tripletex numbers the invoices', async () => {
    const tx = fakeTripletex()
    const t = makeCtx({ tx, settings: { invoiceNumbers: 'tripletex' } })
    await push(t)
    loadInvoice.mockResolvedValue(changed)
    expect((await push(t))?.summary).toMatch(/^invoice 1001 credited and entered again/)
    const credit = tx.calls.find((c) => c.path.endsWith(':createCreditNote'))
    expect(credit?.query).toMatchObject({
      comment: 'Changed in Torqvoice',
      sendToCustomer: 'false',
    })
    expect(tx.invoices.size).toBe(2)
  })

  it('only refreshes its record when a setting changed and the amounts did not', async () => {
    const tx = fakeTripletex()
    const t = makeCtx({ tx })
    await push(t)
    t.ctx.connection.settings.laborProduct = '44'
    expect((await push(t))?.summary).toBe('invoice 1001 unchanged')
    expect(warnings(t)).toHaveLength(0)
  })

  it('leaves a paid invoice alone and says so', async () => {
    const tx = fakeTripletex({})
    const t = makeCtx({ tx })
    loadInvoice.mockResolvedValue({ ...invoice, payments: [payment] })
    await push(t)
    loadInvoice.mockResolvedValue({ ...changed, payments: [payment] })
    expect((await push(t))?.summary).toBe('invoice 1001 left as it is in Tripletex, has payments')
    expect(warnings(t)[0]).toMatch(/has payments there/)
  })

  it('credits a cancelled invoice without sending the credit note', async () => {
    const tx = fakeTripletex()
    const t = makeCtx({ tx })
    await push(t)
    loadInvoice.mockResolvedValue({ ...invoice, status: 'cancelled' })
    expect((await push(t))?.summary).toBe('invoice 1001 credited')
    const credit = tx.calls.find((c) => c.path.endsWith(':createCreditNote'))
    expect(credit?.query).toMatchObject({
      comment: 'Cancelled in Torqvoice',
      sendToCustomer: 'false',
    })
  })

  it('leaves a deleted job’s invoice in Tripletex when crediting on delete is off', async () => {
    const tx = fakeTripletex()
    const t = makeCtx({ tx, settings: { creditOnDelete: false } })
    await push(t)
    loadInvoice.mockResolvedValue(null)
    expect((await push(t))?.summary).toBe('invoice 1001 left in Tripletex')
    expect(tx.calls.some((c) => c.path.endsWith(':createCreditNote'))).toBe(false)
  })
})

describe('Tripletex: payments', () => {
  it('registers a payment with the payment type for its method and reverses it when deleted', async () => {
    const tx = fakeTripletex()
    const t = makeCtx({ tx, settings: { paymentType: '22', cashPaymentType: '21' } })
    await push(t)
    loadInvoice.mockResolvedValue({ ...invoice, payments: [payment] })
    expect((await pushPay(t))?.summary).toBe('payment recorded')
    const pay = tx.calls.find((c) => c.path.endsWith(':payment'))
    expect(pay?.query).toEqual({
      paymentDate: '2026-09-05',
      paymentTypeId: '21',
      paidAmount: '500.00',
    })

    loadPayment.mockResolvedValue(null)
    expect((await pushPay(t))?.summary).toBe('payment reversed')
    const reverse = tx.calls.find((c) => c.path.endsWith(':reverse'))
    const [inv] = tx.invoices.values()
    expect(reverse?.path).toBe(`/v2/ledger/voucher/${inv.postings[1].voucher.id}/:reverse`)
  })

  it('does not pay more than Tripletex shows as owed', async () => {
    const tx = fakeTripletex()
    const t = makeCtx({ tx })
    loadInvoice.mockResolvedValue({ ...invoice, payments: [{ ...payment, amount: 3000 }] })
    await push(t)
    expect(tx.calls.some((c) => c.path.endsWith(':payment'))).toBe(false)
    expect(warnings(t)[0]).toMatch(/more than Tripletex shows as owed/)
  })

  it('closes an invoice marked paid by hand with one payment, when asked', async () => {
    const tx = fakeTripletex()
    const t = makeCtx({ tx, settings: { manualPaidAsPayment: true } })
    loadInvoice.mockResolvedValue({ ...invoice, manuallyPaid: true })
    expect((await push(t))?.summary).toMatch(/1 payments recorded$/)
    const pay = tx.calls.find((c) => c.path.endsWith(':payment'))
    // No payment type chosen: the company's first.
    expect(pay?.query).toMatchObject({ paymentTypeId: '21', paidAmount: '1875.00' })
    await push(t)
    expect(tx.calls.filter((c) => c.path.endsWith(':payment'))).toHaveLength(1)
  })
})

describe('Tripletex: pulling payments', () => {
  it('records a payment registered in Tripletex, and removes it once it is reversed there', async () => {
    const tx = fakeTripletex()
    const t = makeCtx({ tx })
    await push(t)
    const [inv] = tx.invoices.values()
    inv.postings.push({
      id: 9001,
      date: '2026-09-10',
      amount: -1875,
      postingRuleId: 22,
      voucher: { id: 9002 },
    })
    expect((await pull(t))?.summary).toBe('1 payments recorded')
    expect(recordPulledPayment).toHaveBeenCalledWith('org1', {
      serviceRecordId: 'svc1',
      amount: 1875,
      date: new Date('2026-09-10T12:00:00Z'),
      method: 'transfer',
      provider: 'tripletex',
      externalId: '9002',
      note: 'Recorded in Tripletex',
    })
    expect((await pull(t))?.summary).toBe('no changes')

    inv.postings[1].voucher.reverseVoucher = { id: 9003 }
    expect((await pull(t))?.summary).toBe('1 payments removed')
    expect(removePulledPayment).toHaveBeenCalledWith('org1', 'pulled1', 'tripletex')
  })

  it('keeps a payment made here when it is reversed in Tripletex, and says so', async () => {
    const tx = fakeTripletex()
    const t = makeCtx({ tx })
    loadInvoice.mockResolvedValue({ ...invoice, payments: [payment] })
    await push(t)
    const [inv] = tx.invoices.values()
    inv.postings[1].voucher.reverseVoucher = { id: 9003 }
    await pull(t)
    expect(removePulledPayment).not.toHaveBeenCalled()
    expect(warnings(t)[0]).toBe(
      'A payment on invoice 1001 was reversed in Tripletex; it is kept here'
    )
    // The invoice is pushed again with a second payment: only that one is registered.
    const second: AccountingPayment = { ...payment, id: 'pay2', amount: 300 }
    loadInvoice.mockResolvedValue({ ...invoice, payments: [payment, second] })
    await push(t)
    const pays = tx.calls.filter((c) => c.path.endsWith(':payment'))
    expect(pays.map((c) => c.query.paidAmount)).toEqual(['500.00', '300.00'])
    // Deleting it here afterwards does not reverse it twice.
    loadPayment.mockResolvedValue(null)
    expect((await pushPay(t, 'pay1'))?.summary).toBe('already reversed in Tripletex')
    expect(tx.calls.filter((c) => c.path.endsWith(':reverse'))).toHaveLength(0)
  })

  it('does not settle an invoice marked paid by hand again once that payment is reversed there', async () => {
    const tx = fakeTripletex()
    const t = makeCtx({ tx, settings: { manualPaidAsPayment: true } })
    loadInvoice.mockResolvedValue({ ...invoice, manuallyPaid: true })
    await push(t)
    const [inv] = tx.invoices.values()
    inv.postings[1].voucher.reverseVoucher = { id: 9003 }
    await pull(t)
    await push(t)
    expect(tx.calls.filter((c) => c.path.endsWith(':payment'))).toHaveLength(1)
  })
})

describe('Tripletex: a run that stops halfway', () => {
  it('finds the invoice it made instead of making a second one, numbered by Tripletex', async () => {
    const tx = fakeTripletex()
    const t = makeCtx({ tx, settings: { invoiceNumbers: 'tripletex' } })
    tx.failures.invoiceReads = 1
    await expect(push(t)).rejects.toThrow()
    expect((await push(t))?.summary).toBe(
      'invoice 1001 unchanged, PDF not attached'.replace(', PDF not attached', '')
    )
    expect(tx.invoices.size).toBe(1)
    // The PDF the first run never got to is filed now.
    expect(tx.attachments).toHaveLength(1)
  })

  it('takes over its own invoice when the link was never written, numbered by Tripletex', async () => {
    const tx = fakeTripletex()
    const t = makeCtx({ tx, settings: { invoiceNumbers: 'tripletex' } })
    await push(t)
    const fresh = makeCtx({ tx, settings: { invoiceNumbers: 'tripletex' } })
    expect((await push(fresh))?.summary).toBe('invoice 1001 linked')
    expect(tx.invoices.size).toBe(1)
  })

  it('claims a payment the last run registered instead of registering it twice', async () => {
    const tx = fakeTripletex()
    const t = makeCtx({ tx })
    await push(t)
    loadInvoice.mockResolvedValue({ ...invoice, payments: [payment] })
    // The read after the payment fails, so the run dies before linking it.
    const realAnswer = tx.answer
    let paid = false
    tx.answer = (call) => {
      if (call.path.endsWith(':payment')) paid = true
      else if (paid && call.method === 'GET' && /^\/v2\/invoice\/\d+$/.test(call.path)) {
        paid = false
        return { status: 500, json: { status: 500, code: 1000, message: 'Internal error' } }
      }
      return realAnswer(call)
    }
    await expect(push(t)).rejects.toThrow()
    expect((await push(t))?.summary).toBe('invoice 1001 unchanged, 1 payments recorded')
    expect(tx.calls.filter((c) => c.path.endsWith(':payment'))).toHaveLength(1)
    expect(t.links.get('Payment:pay1')?.remoteId).toMatch(/^\d+$/)
  })

  it('claims the payments on an invoice it takes over, and leaves the rest to the pull', async () => {
    const tx = fakeTripletex()
    loadInvoice.mockResolvedValue({ ...invoice, payments: [payment] })
    await push(makeCtx({ tx }))
    const fresh = makeCtx({ tx })
    expect((await push(fresh))?.summary).toBe('invoice 1001 linked, 1 payments recorded')
    expect(tx.calls.filter((c) => c.path.endsWith(':payment'))).toHaveLength(1)
    const [inv] = tx.invoices.values()
    inv.postings.push({ id: 9100, date: '2026-09-12', amount: -100, voucher: { id: 9101 } })
    expect((await pull(fresh))?.summary).toBe('1 payments recorded')
    expect(recordPulledPayment).toHaveBeenCalledTimes(1)
    expect(recordPulledPayment.mock.calls[0][1]).toMatchObject({ externalId: '9101', amount: 100 })
  })
})

describe('Tripletex: an invoice the bookkeeper credited there', () => {
  it('stops after one warning, since the number cannot go in again', async () => {
    const tx = fakeTripletex()
    const t = makeCtx({ tx })
    await push(t)
    const [inv] = tx.invoices.values()
    inv.isCredited = true
    loadInvoice.mockResolvedValue({ ...invoice, notes: 'Endret' })
    expect((await push(t))?.summary).toBe('invoice 1001 credited in Tripletex; not sent again')
    expect((await push(t))?.summary).toBe('invoice 1001 credited in Tripletex; not sent again')
    expect(warnings(t)).toHaveLength(1)
    expect(warnings(t)[0]).toMatch(/was credited in Tripletex/)
    expect(tx.calls.filter((c) => c.method === 'POST' && c.path === '/v2/invoice')).toHaveLength(1)
  })

  it('says the same when it meets the credited number without a link', async () => {
    const tx = fakeTripletex()
    await push(makeCtx({ tx }))
    const [inv] = tx.invoices.values()
    inv.isCredited = true
    const fresh = makeCtx({ tx })
    expect((await push(fresh))?.summary).toBe('invoice 1001 credited in Tripletex; not sent again')
    expect(tx.calls.filter((c) => c.method === 'POST' && c.path === '/v2/invoice')).toHaveLength(1)
  })

  it('enters it again as new when Tripletex numbers the invoices', async () => {
    const tx = fakeTripletex()
    const t = makeCtx({ tx, settings: { invoiceNumbers: 'tripletex' } })
    await push(t)
    const [inv] = tx.invoices.values()
    inv.isCredited = true
    loadInvoice.mockResolvedValue({ ...invoice, notes: 'Endret' })
    expect((await push(t))?.summary).toMatch(/^invoice 1001 created/)
    expect(tx.invoices.size).toBe(2)
  })
})

describe('Tripletex: after a change is undone', () => {
  it('sends payments again once the invoice matches Tripletex again', async () => {
    const tx = fakeTripletex()
    const t = makeCtx({ tx })
    await push(t)
    loadInvoice.mockResolvedValue({ ...invoice, totalAmount: 2000, taxAmount: 400, subtotal: 1600 })
    await push(t)
    loadInvoice.mockResolvedValue({ ...invoice, payments: [payment] })
    expect((await push(t))?.summary).toBe('invoice 1001 unchanged, 1 payments recorded')
  })
})

describe('Tripletex: an invoice rounded to whole kroner', () => {
  it('records a payment of the billed amount, trimmed to what Tripletex rounded to', async () => {
    const billed = {
      ...invoice,
      subtotal: 1500.32,
      taxAmount: 375.08,
      totalAmount: 1875.4,
      lines: [{ ...invoice.lines[0], quantity: 1, unitPrice: 1500.32, total: 1500.32 }],
    }
    const tx = fakeTripletex({ roundToKroner: true })
    const t = makeCtx({ tx })
    loadInvoice.mockResolvedValue({ ...billed, payments: [{ ...payment, amount: 1875.4 }] })
    expect((await push(t))?.summary).toMatch(/1 payments recorded$/)
    const pay = tx.calls.find((c) => c.path.endsWith(':payment'))
    expect(pay?.query.paidAmount).toBe('1875.00')
  })
})

describe('Tripletex: the connected account', () => {
  it('names the company and its organisation number', async () => {
    const tx = fakeTripletex()
    expect(await connector.identify?.(makeCtx({ tx }).ctx)).toEqual({
      id: `tripletex-${COMPANY}`,
      name: 'Torqvoice testselskap, 999999999',
    })
  })

  it('falls back to the company id when Tripletex will not say more', async () => {
    const tx = fakeTripletex({ companyHidden: true })
    expect(await connector.identify?.(makeCtx({ tx }).ctx)).toEqual({
      id: `tripletex-${COMPANY}`,
      name: `Tripletex company ${COMPANY}`,
    })
  })
})

describe('Tripletex: settings lists', () => {
  it('offers only the VAT codes without a rate for sales without VAT', async () => {
    const tx = fakeTripletex()
    const t = makeCtx({ tx })
    const options = await connector.remoteOptions?.zeroVatTypes(t.ctx)
    expect(options?.map((o) => o.value)).toEqual(['1', '5', '6'])
  })

  it('names payment types with the account they pay into', async () => {
    const tx = fakeTripletex()
    const options = await connector.remoteOptions?.paymentTypes(makeCtx({ tx }).ctx)
    expect(options).toEqual([
      { value: '21', label: 'Kontant (1900)' },
      { value: '22', label: 'Betalt til bank (1920)' },
    ])
  })
})

describe('Tripletex: connecting with a pasted token', () => {
  const sessionCalls: { path: string; body: Record<string, unknown> }[] = []
  let nextSession = 1

  beforeEach(() => {
    cloud = false
    sessionCalls.length = 0
    vi.stubEnv('TRIPLETEX_CONSUMER_TOKEN', 'consumer-token')
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const u = new URL(url)
      sessionCalls.push({
        path: decodeURIComponent(u.pathname),
        body: JSON.parse(String(init?.body)),
      })
      return new Response(JSON.stringify({ value: { token: `session-${nextSession++}` } }), {
        status: 201,
      })
    })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  const basic = (company: string, token: string) =>
    `Basic ${Buffer.from(`${company}:${token}`).toString('base64')}`

  it('makes a session from Torqvoice’s consumer token and the workshop’s employee token, and reuses it', async () => {
    const tx = fakeTripletex()
    const t = makeCtx({ tx, credentials: { apiToken: 'employee-token' } })
    t.ctx.connection.id = `conn-employee-${Math.random()}`
    await push(t)
    expect(sessionCalls).toHaveLength(1)
    expect(sessionCalls[0].path).toBe('/v2/token/session/:create')
    expect(sessionCalls[0].body).toMatchObject({
      consumerToken: 'consumer-token',
      employeeToken: 'employee-token',
      expirationDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    })
    const token = `session-${nextSession - 1}`
    expect(tx.calls.every((c) => c.authorization === basic('0', token))).toBe(true)
  })

  it('writes to the company chosen for an accountant’s token', async () => {
    const tx = fakeTripletex()
    const t = makeCtx({
      tx,
      credentials: { apiToken: 'employee-token' },
      settings: { companyId: '555' },
    })
    t.ctx.connection.id = `conn-client-${Math.random()}`
    await push(t)
    expect(tx.calls[0].authorization).toMatch(/^Basic /)
    const [company] = Buffer.from(String(tx.calls[0].authorization).slice(6), 'base64')
      .toString()
      .split(':')
    expect(company).toBe('555')
  })

  it('makes a new session once when Tripletex has let the old one go', async () => {
    const tx = fakeTripletex()
    const t = makeCtx({ tx, credentials: { apiToken: 'employee-token' }, unauthorized: 1 })
    t.ctx.connection.id = `conn-expired-${Math.random()}`
    expect((await push(t))?.summary).toMatch(/^invoice 1001 created/)
    expect(sessionCalls).toHaveLength(2)
  })

  it('uses a company API token on a self-hosted install', async () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl'
    const tx = fakeTripletex()
    const t = makeCtx({ tx, credentials: { apiToken: jwt } })
    t.ctx.connection.id = `conn-jwt-${Math.random()}`
    await push(t)
    expect(sessionCalls[0]).toEqual({
      path: '/v2/token/session/:createFromRefreshToken',
      body: { refreshToken: jwt, ttlSeconds: 28800 },
    })
  })

  it('refuses a user key on a self-hosted install with no consumer token, pointing to the company key', async () => {
    vi.stubEnv('TRIPLETEX_CONSUMER_TOKEN', '')
    const tx = fakeTripletex()
    const t = makeCtx({ tx, credentials: { apiToken: 'employee-token' } })
    t.ctx.connection.id = `conn-no-consumer-${Math.random()}`
    const result = await connector.test(t.ctx)
    expect(result.ok).toBe(false)
    expect(result.message).toMatch(/«Selskap > API-nøkler»/)
    expect(sessionCalls).toHaveLength(0)
  })

  it('refuses a company API token on the cloud, where Tripletex allows only employee tokens', async () => {
    cloud = true
    const tx = fakeTripletex()
    const t = makeCtx({
      tx,
      credentials: { apiToken: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln' },
    })
    t.ctx.connection.id = `conn-cloud-${Math.random()}`
    const result = await connector.test(t.ctx)
    expect(result.ok).toBe(false)
    expect(result.message).toMatch(/Create a user key for Torqvoice instead/)
    expect(sessionCalls).toHaveLength(0)
  })
})
