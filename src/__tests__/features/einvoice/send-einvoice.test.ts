/**
 * Sending a job's invoice as an e-invoice, and reversing it with a credit
 * note: what is refused before anything goes out, what is kept (the XML the
 * buyer gets, byte for byte), and that a credit note says what the invoice
 * said, with a number of its own, never what the job says now.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const sendEInvoice = vi.fn()
const lookupReceiver = vi.fn()
const markInvoiceSent = vi.fn()
const issueInvoice = vi.fn()

const jobRowStatus = vi.fn(() => 'completed')
const loadConnection = vi.fn()

vi.mock('@/lib/db', () => ({
  db: {
    // The claim runs under the job's row lock; the mock is its own transaction.
    $transaction: vi.fn(async (fn: (tx: unknown) => unknown) => {
      const { db } = await import('@/lib/db')
      return fn(db)
    }),
    $queryRaw: vi.fn(async () => [{ status: jobRowStatus() }]),
    // The credit note series' lock.
    $executeRaw: vi.fn(async () => 1),
    appSetting: { findMany: vi.fn() },
    integrationConnection: { findMany: vi.fn(), findUnique: vi.fn() },
    customer: { findFirst: vi.fn(), updateMany: vi.fn() },
    serviceRecord: { findFirst: vi.fn(), updateMany: vi.fn() },
    organization: { findUnique: vi.fn() },
    eInvoice: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      findUniqueOrThrow: vi.fn(),
    },
  },
}))
vi.mock('@/integrations/registry', () => ({
  getManifest: (id: string) => (id === 'billit' ? { capabilities: ['einvoice.send'] } : null),
}))
vi.mock('@/features/integrations/Lib/connections', () => ({
  loadConnection: (...args: unknown[]) => loadConnection(...args),
}))
vi.mock('@/features/einvoice/Lib/peppolLookup', async (original) => ({
  ...(await original<typeof import('@/features/einvoice/Lib/peppolLookup')>()),
  lookupReceiver: (...args: unknown[]) => lookupReceiver(...args),
}))
vi.mock('@/features/invoices/Lib/issueInvoice', () => ({
  issueInvoice: (...a: unknown[]) => issueInvoice(...a),
}))
vi.mock('@/lib/document-lock.server', () => ({
  markInvoiceSent: (...a: unknown[]) => markInvoiceSent(...a),
}))
vi.mock('@/i18n/locale-from-request', () => ({ resolveDocumentLocale: async () => 'nb' }))
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string, values?: Record<string, string>) =>
    ({
      exempt: 'Unntatt mva',
      notSubject: 'Ikke mva-pliktig',
      discount: 'Rabatt',
      pdfDescription: `Faktura ${values?.number}`,
    })[key] ?? key,
}))
vi.mock('@/features/invoices/Pdf/buildInvoicePdfBuffer', () => ({
  buildInvoicePdfBuffer: async () => ({
    buffer: new Uint8Array([37, 80, 68, 70]),
    filename: '2027-1043.pdf',
  }),
}))

import { db } from '@/lib/db'
import { EInvoiceSendRefused } from '@/features/integrations/Lib/types'
import {
  deliverCreditNote,
  prepareCreditNote,
  sendInvoiceAsEInvoice,
} from '@/features/einvoice/Lib/einvoice.server'
import { EInvoiceProblem } from '@/features/einvoice/Lib/types'

const SETTINGS = {
  'einvoice.enabled': 'true',
  'workshop.countryCode': 'NO',
  'invoice.orgNumber': '910079190',
  'invoice.bankAccount': '1503.00.00169',
  'workshop.currencyCode': 'NOK',
  'workshop.timezone': 'Europe/Oslo',
  'einvoice.foretaksregisteret': 'true',
}

const ISSUED = {
  version: 1,
  workshop: {
    name: 'Verksted Demo AS',
    address: 'Industriveien 4\n1337 Sandvika',
    phone: '',
    email: '',
  },
  invoiceSettings: {
    orgNumber: '910079190',
    bankAccount: '1503.00.00169',
    paymentTerms: '14 dager',
    currencyCode: 'NOK',
    dueDays: 14,
  },
  customer: {
    name: 'Kari Hansen',
    company: 'Fjordflåten Transport AS',
    taxId: '910142542',
    address: 'Havnegata 12\n5003 Bergen',
    email: null,
    phone: null,
    customerNumber: '1001',
  },
  vehicle: null,
  findings: [],
  customFields: [],
  recordCustomFields: [],
}

function job(overrides: Record<string, unknown> = {}) {
  return {
    id: 'job1',
    status: 'completed',
    invoiceNumber: '2027-1043',
    invoiceDate: new Date('2027-01-13T23:00:00Z'),
    invoiceDueDate: new Date('2027-01-27T23:00:00Z'),
    serviceDate: new Date('2027-01-13T09:00:00Z'),
    customerReference: null,
    issuedAt: new Date('2027-01-14T08:00:00Z'),
    issuedData: ISSUED,
    subtotal: 1000,
    discountAmount: 0,
    taxRate: 25,
    taxInclusive: false,
    taxComponents: null,
    totalAmount: 1250,
    manuallyPaid: false,
    customerId: 'cust1',
    partItems: [
      {
        name: 'Brake pads',
        partNumber: 'BP-1',
        quantity: 1,
        unit: null,
        total: 1000,
        taxable: true,
      },
    ],
    laborItems: [],
    payments: [],
    vehicle: {
      licensePlate: 'AB 12345',
      make: 'Toyota',
      model: 'Hilux',
      year: 2019,
      customerId: 'cust1',
    },
    ...overrides,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(db.appSetting.findMany).mockResolvedValue(
    Object.entries(SETTINGS).map(([key, value]) => ({ key, value })) as never
  )
  vi.mocked(db.integrationConnection.findMany).mockResolvedValue([
    { id: 'conn1', connectorId: 'billit' },
  ] as never)
  vi.mocked(db.integrationConnection.findUnique).mockResolvedValue({ settings: {} } as never)
  vi.mocked(db.customer.findFirst).mockResolvedValue({
    id: 'cust1',
    taxId: '910142542',
    countryCode: null,
    peppolId: null,
    peppolCanReceive: null,
    peppolCheckedAt: null,
  } as never)
  vi.mocked(db.serviceRecord.findFirst).mockResolvedValue(job() as never)
  vi.mocked(db.organization.findUnique).mockResolvedValue({ name: 'Verksted Demo AS' } as never)
  vi.mocked(db.eInvoice.findFirst).mockResolvedValue(null)
  vi.mocked(db.eInvoice.findMany).mockResolvedValue([])
  vi.mocked(db.eInvoice.create).mockImplementation((async ({
    data,
  }: {
    data: Record<string, unknown>
  }) => ({
    id: 'row1',
    ...data,
  })) as never)
  lookupReceiver.mockResolvedValue({ registered: true, invoice: true, creditNote: true })
  sendEInvoice.mockResolvedValue({ messageId: '777' })
  loadConnection.mockResolvedValue({ ctx: {}, server: { sendEInvoice } })
  jobRowStatus.mockReturnValue('completed')
  vi.mocked(db.eInvoice.updateMany).mockResolvedValue({ count: 1 } as never)
})

const settledAs = () =>
  vi
    .mocked(db.eInvoice.updateMany)
    .mock.calls.map((c) => (c[0] as { data: Record<string, unknown> }).data)
    .filter((d) => (d.status && d.status !== 'uncertain') || d.statusDetail !== undefined)
    .at(-1)

describe('a send that does not finish cleanly (review findings 1, 2 and 4)', () => {
  it('marks the row failed, not stuck, when the connection cannot even be opened', async () => {
    loadConnection.mockRejectedValueOnce(new Error('cannot decrypt'))
    const result = await send()
    expect(result).toEqual({ id: 'row1', status: 'failed', detail: 'code:connection' })
    expect(sendEInvoice).not.toHaveBeenCalled()
    expect(markInvoiceSent).not.toHaveBeenCalled()
  })

  it('calls a broken call uncertain, not failed: it may have reached the access point', async () => {
    sendEInvoice.mockRejectedValueOnce(new Error('socket hang up'))
    const result = await send()
    expect(result).toEqual({ id: 'row1', status: 'uncertain', detail: 'code:unreachable' })
    expect(settledAs()).toMatchObject({ status: 'uncertain', statusDetail: 'code:unreachable' })
  })

  it('turns a send interrupted long ago into an uncertain one before anything else', async () => {
    await send()
    const first = vi.mocked(db.eInvoice.updateMany).mock.calls[0][0] as {
      where: { status: string; updatedAt: { lt: Date } }
      data: Record<string, unknown>
    }
    expect(first.where.status).toBe('queued')
    expect(Date.now() - first.where.updatedAt.lt.getTime()).toBeGreaterThanOrEqual(
      5 * 60_000 - 1000
    )
    expect(first.data).toEqual({ status: 'uncertain', statusDetail: 'code:interrupted' })
  })

  it('never builds an uncertain invoice again: it is sent again as stored, on purpose', async () => {
    vi.mocked(db.eInvoice.findFirst).mockResolvedValueOnce({
      id: 'old',
      status: 'uncertain',
    } as never)
    await expect(send()).rejects.toEqual(new EInvoiceProblem('uncertainSend'))
    expect(sendEInvoice).not.toHaveBeenCalled()
  })

  it('takes over a refused send only if it is still refused when claimed (two tabs)', async () => {
    vi.mocked(db.eInvoice.findFirst)
      .mockResolvedValueOnce(null) // nothing out
      .mockResolvedValueOnce({ id: 'refused1' } as never) // the earlier refusal, inside the claim
    vi.mocked(db.eInvoice.updateMany)
      .mockResolvedValueOnce({ count: 0 } as never) // settle interrupted sends
      .mockResolvedValueOnce({ count: 0 } as never) // the other tab took it first
    await expect(send()).rejects.toEqual(new EInvoiceProblem('alreadySent'))
    expect(sendEInvoice).not.toHaveBeenCalled()
  })

  it('refuses when the job was cancelled while the e-invoice was being built', async () => {
    jobRowStatus.mockReturnValue('cancelled')
    await expect(send()).rejects.toEqual(new EInvoiceProblem('cancelled'))
    expect(db.eInvoice.create).not.toHaveBeenCalled()
    expect(sendEInvoice).not.toHaveBeenCalled()
  })

  it('sends a stored uncertain one again byte for byte, after claiming it', async () => {
    const { resendStored } = await import('@/features/einvoice/Lib/einvoice.server')
    vi.mocked(db.eInvoice.findFirst).mockResolvedValueOnce({
      id: 'u1',
      kind: 'invoice',
      status: 'uncertain',
      number: '2027-1043',
      xml: '<Invoice>stored</Invoice>',
      buyerPeppolId: '0192:910142542',
      serviceRecordId: 'job1',
      input: { seller: { endpoint: { scheme: '0192', value: '910079190' } } },
    } as never)
    const result = await resendStored('org1', 'u1')
    expect(result?.status).toBe('sending')
    expect(sendEInvoice.mock.calls[0][1]).toMatchObject({
      xml: '<Invoice>stored</Invoice>',
      idempotencyKey: 'u1',
    })
    expect(db.eInvoice.updateMany).toHaveBeenCalledWith({
      where: { id: 'u1', organizationId: 'org1', status: 'uncertain' },
      data: { status: 'queued', statusDetail: null },
    })
  })

  it('does not send when another tab claimed the stored one first', async () => {
    const { resendStored } = await import('@/features/einvoice/Lib/einvoice.server')
    vi.mocked(db.eInvoice.findFirst).mockResolvedValueOnce({
      id: 'u1',
      kind: 'invoice',
      status: 'uncertain',
      number: 'x',
      xml: 'x',
      buyerPeppolId: 'x',
      serviceRecordId: 'job1',
      input: {},
    } as never)
    vi.mocked(db.eInvoice.updateMany)
      .mockResolvedValueOnce({ count: 0 } as never) // settle interrupted
      .mockResolvedValueOnce({ count: 0 } as never) // claim lost
    expect(await resendStored('org1', 'u1')).toBeNull()
    expect(sendEInvoice).not.toHaveBeenCalled()
  })
})

const send = (reference = 'PO 77812', attachPdf = false) =>
  sendInvoiceAsEInvoice('org1', 'user1', 'job1', { buyerReference: reference, attachPdf })

describe('sending a job as an e-invoice', () => {
  it("keeps the XML it sends, dated on the workshop's calendar, and marks the invoice sent", async () => {
    const result = await send()
    expect(result).toEqual({ id: 'row1', status: 'sending', detail: null })
    const created = vi.mocked(db.eInvoice.create).mock.calls[0][0].data as Record<string, string>
    const sent = sendEInvoice.mock.calls[0][1]
    expect(sent.xml).toBe(created.xml)
    expect(sent).toMatchObject({
      kind: 'invoice',
      number: '2027-1043',
      sender: '0192:910079190',
      receiver: '0192:910142542',
      idempotencyKey: 'row1',
    })
    // 23:00 UTC on the 13th is the 14th in Oslo.
    expect(created.xml).toContain('<cbc:IssueDate>2027-01-14</cbc:IssueDate>')
    expect(created.xml).toContain('<cbc:BuyerReference>PO 77812</cbc:BuyerReference>')
    expect(created.xml).toContain('<cbc:CompanyID>NO910079190MVA</cbc:CompanyID>')
    expect(created.xml).toContain('<cbc:Note>AB 12345 · Toyota Hilux 2019</cbc:Note>')
    expect(created.xml).toContain('<cbc:PayableAmount currencyID="NOK">1250.00</cbc:PayableAmount>')
    expect(markInvoiceSent).toHaveBeenCalledWith('job1', 'org1', { alreadyIssued: true })
  })

  it('falls back to the checked org number when the printed one is free text', async () => {
    vi.mocked(db.serviceRecord.findFirst).mockResolvedValue(
      job({
        issuedData: {
          ...ISSUED,
          invoiceSettings: { ...ISSUED.invoiceSettings, orgNumber: 'Org.nr. 910 079 190 MVA' },
        },
      }) as never
    )
    await send()
    expect(sendEInvoice.mock.calls[0][1].xml).toContain(
      '<cbc:EndpointID schemeID="0192">910079190</cbc:EndpointID>'
    )
  })

  it('writes the reference typed in the dialog onto a job that had none', async () => {
    await send('Kari H.')
    expect(db.serviceRecord.updateMany).toHaveBeenCalledWith({
      where: { id: 'job1', organizationId: 'org1' },
      data: { customerReference: 'Kari H.' },
    })
  })

  it('attaches the PDF when asked', async () => {
    await send('PO 1', true)
    expect(sendEInvoice.mock.calls[0][1].xml).toContain(
      'mimeCode="application/pdf" filename="2027-1043.pdf"'
    )
  })

  it("refuses before sending: twice, to a buyer outside Peppol, or without the workshop's org number", async () => {
    vi.mocked(db.eInvoice.findFirst).mockResolvedValueOnce({ id: 'old' } as never)
    await expect(send()).rejects.toEqual(new EInvoiceProblem('alreadySent'))

    lookupReceiver.mockResolvedValueOnce({ registered: false, invoice: false, creditNote: false })
    await expect(send()).rejects.toEqual(new EInvoiceProblem('buyerCannotReceive'))

    vi.mocked(db.appSetting.findMany).mockResolvedValueOnce(
      Object.entries({ ...SETTINGS, 'invoice.orgNumber': '' }).map(([key, value]) => ({
        key,
        value,
      })) as never
    )
    await expect(send()).rejects.toEqual(new EInvoiceProblem('sellerOrgNumber'))
    expect(sendEInvoice).not.toHaveBeenCalled()
  })

  it("keeps the access point's refusal on the row and does not mark the invoice sent", async () => {
    sendEInvoice.mockRejectedValueOnce(new EInvoiceSendRefused('[BR-CO-15] Total mismatch'))
    const result = await send()
    expect(result).toEqual({ id: 'row1', status: 'failed', detail: '[BR-CO-15] Total mismatch' })
    expect(db.eInvoice.updateMany).toHaveBeenCalledWith({
      where: { id: 'row1', organizationId: 'org1' },
      data: { status: 'failed', statusDetail: '[BR-CO-15] Total mismatch' },
    })
    expect(markInvoiceSent).not.toHaveBeenCalled()
  })
})

// The cancel's transaction, as prepareCreditNote is handed it.
const tx = db as unknown as Parameters<typeof prepareCreditNote>[0]
const creditNoteFor = async () => {
  const note = await prepareCreditNote(tx, 'org1', 'user1', 'job1')
  return note ? deliverCreditNote('org1', note) : null
}

describe('the credit note on cancelling', () => {
  it('reverses what the invoice said, under the next number of its own series', async () => {
    await send()
    const invoiceRow = vi.mocked(db.eInvoice.create).mock.calls[0][0].data as Record<
      string,
      unknown
    >
    vi.mocked(db.eInvoice.create).mockClear()
    sendEInvoice.mockClear()
    // The job has changed since: the credit note must not notice.
    vi.mocked(db.serviceRecord.findFirst).mockResolvedValue(job({ totalAmount: 99999 }) as never)
    vi.mocked(db.eInvoice.findFirst)
      .mockResolvedValueOnce({ id: 'row1', ...invoiceRow, status: 'sending' } as never) // the sent invoice
      .mockResolvedValueOnce(null) // no credit note yet
    vi.mocked(db.eInvoice.findMany).mockResolvedValue([{ number: 'CN-1004' }] as never)

    const credit = await creditNoteFor()
    expect(credit).toMatchObject({ number: 'CN-1005', status: 'sending' })
    const xml = sendEInvoice.mock.calls[0][1].xml as string
    expect(xml).toContain('<CreditNote')
    expect(xml).toContain('<cbc:ID>CN-1005</cbc:ID>')
    expect(xml).toMatch(/<cac:InvoiceDocumentReference>\s*<cbc:ID>2027-1043<\/cbc:ID>/)
    expect(xml).toContain('<cbc:PayableAmount currencyID="NOK">1250.00</cbc:PayableAmount>')
    expect(sendEInvoice.mock.calls[0][1]).toMatchObject({
      kind: 'creditNote',
      receiver: '0192:910142542',
    })
    // Numbered under the workshop's lock, so a second cancel takes the next number.
    expect(db.$executeRaw).toHaveBeenCalled()
  })

  it('is written, queued, inside the cancel before anything is sent, so a crash leaves it to send', async () => {
    vi.mocked(db.eInvoice.findFirst)
      .mockResolvedValueOnce({
        id: 'row1',
        status: 'sending',
        buyerPeppolId: '0192:910142542',
        connectorId: 'billit',
        input: (await sentInput()) as never,
      } as never)
      .mockResolvedValueOnce(null)
    const note = await prepareCreditNote(tx, 'org1', 'user1', 'job1')
    expect(note?.number).toBe('CN-1001')
    expect(vi.mocked(db.eInvoice.create).mock.calls[0][0].data).toMatchObject({
      kind: 'creditNote',
      status: 'queued',
      creditsId: 'row1',
    })
    // Nothing goes to the access point until the cancel is committed.
    expect(sendEInvoice).not.toHaveBeenCalled()
  })

  it('refuses the cancel while the invoice is still being sent, and writes no credit note', async () => {
    vi.mocked(db.eInvoice.findFirst).mockResolvedValueOnce({
      id: 'row1',
      status: 'queued',
    } as never)
    await expect(prepareCreditNote(tx, 'org1', 'user1', 'job1')).rejects.toThrow(
      'code:einvoiceSending'
    )
    expect(db.eInvoice.create).not.toHaveBeenCalled()
    expect(sendEInvoice).not.toHaveBeenCalled()
  })

  it('does nothing for a job whose invoice did not go as an e-invoice', async () => {
    expect(await creditNoteFor()).toBeNull()
    expect(sendEInvoice).not.toHaveBeenCalled()
  })
})

/** What a sent invoice stored, from a real send. */
async function sentInput() {
  await send()
  const input = (vi.mocked(db.eInvoice.create).mock.calls[0][0].data as { input: unknown }).input
  vi.mocked(db.eInvoice.create).mockClear()
  sendEInvoice.mockClear()
  vi.mocked(db.eInvoice.findFirst).mockReset()
  return input
}
