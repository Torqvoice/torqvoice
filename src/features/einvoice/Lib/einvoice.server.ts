import 'server-only'
import { createHash } from 'node:crypto'
import { getTranslations } from 'next-intl/server'
import type { Prisma } from '@/generated/prisma/client'
import { getManifest } from '@/integrations/registry'
import { resolveDocumentLocale } from '@/i18n/locale-from-request'
import { db, type TxClient } from '@/lib/db'
import { resolveWorkshopTimeZone, zonedDayKey } from '@/lib/timezone'
import { loadConnection } from '@/features/integrations/Lib/connections'
import { EInvoiceSendRefused } from '@/features/integrations/Lib/types'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'
import { invoiceNumberOf } from '@/features/invoices/Lib/assembleInvoicePrint'
import { readIssuedInvoiceData } from '@/features/invoices/Lib/issuedInvoice'
import { buildUbl, DOCUMENT_TYPES, type UblAttachment } from './buildUbl'
import { findBankAccount, formatPeppolId, parsePeppolId, peppolIdFor } from './identifiers'
import { buildEInvoiceInput, creditNoteFrom, type InputArgs } from './input'
import { lookupReceiver, PeppolLookupUnavailable, SML_TEST_ZONE, SML_ZONE } from './peppolLookup'
import { type EInvoiceSetup, readEInvoiceSetup, setupProblems } from './setup'
import { type EInvoiceStatus, OUT_STATUSES, QUEUED_STALE_MS, reasonCode } from './status'
import { type EInvoiceInput, EInvoiceProblem } from './types'

/**
 * Sending invoices and credit notes over Peppol: from the issued invoice to
 * the stored legal copy, through whichever access point the workshop has
 * connected. The screens and actions call in here; nothing here phrases a
 * message, it refuses with an EInvoiceProblem code.
 */

export const EINVOICE_CAPABILITY = 'einvoice.send'
/** How long a customer's lookup answer is trusted before it is asked again. */
export const LOOKUP_TTL_MS = 24 * 60 * 60 * 1000

export async function loadSettingsMap(organizationId: string): Promise<Record<string, string>> {
  const rows = await db.appSetting.findMany({
    where: { organizationId },
    select: { key: true, value: true },
  })
  return Object.fromEntries(rows.map((r) => [r.key, r.value]))
}

export async function loadEInvoiceSetup(organizationId: string): Promise<EInvoiceSetup> {
  return readEInvoiceSetup(await loadSettingsMap(organizationId))
}

/**
 * Which Peppol network the workshop's access point sends on: its sandbox
 * sends on the test network, whose participants are in the test SML.
 */
export async function eInvoiceNetwork(organizationId: string): Promise<'production' | 'test'> {
  const connection = await findEInvoiceConnection(organizationId)
  if (!connection) return 'production'
  const row = await db.integrationConnection.findUnique({
    where: { id: connection.id },
    select: { settings: true },
  })
  return (row?.settings as Record<string, unknown> | null)?.environment === 'sandbox'
    ? 'test'
    : 'production'
}

export async function findEInvoiceConnection(
  organizationId: string
): Promise<{ id: string; connectorId: string } | null> {
  const rows = await db.integrationConnection.findMany({
    where: { organizationId, status: 'active' },
    select: { id: true, connectorId: true },
  })
  return (
    rows.find((r) => getManifest(r.connectorId)?.capabilities.includes(EINVOICE_CAPABILITY)) ?? null
  )
}

// ── Buyer ────────────────────────────────────────────────────────────────

export type BuyerStatus =
  | { state: 'receives'; peppolId: string; creditNotes: boolean }
  | { state: 'notRegistered'; peppolId: string }
  | { state: 'noOrgNumber' }
  | { state: 'unavailable'; peppolId: string }

/**
 * Whether a customer can receive e-invoices, from the answer kept on the
 * customer when it is fresh and still for the same org number, otherwise
 * asked again and kept. A lookup that cannot be answered right now is said
 * as such and changes nothing kept.
 */
export async function customerPeppolStatus(
  organizationId: string,
  customerId: string,
  opts: { force?: boolean; workshopCountry?: string | null } = {}
): Promise<BuyerStatus> {
  const customer = await db.customer.findFirst({
    where: { id: customerId, organizationId },
    select: {
      id: true,
      taxId: true,
      countryCode: true,
      peppolId: true,
      peppolCanReceive: true,
      peppolCheckedAt: true,
    },
  })
  if (!customer) return { state: 'noOrgNumber' }
  const country =
    customer.countryCode ??
    opts.workshopCountry ??
    (await loadEInvoiceSetup(organizationId)).countryCode
  const id = peppolIdFor(country, customer.taxId)
  if (!id) return { state: 'noOrgNumber' }
  const peppolId = formatPeppolId(id)

  // A sandbox asks the test network every time and keeps nothing, so a test
  // answer never stands in for a real one.
  const network = await eInvoiceNetwork(organizationId)
  const fresh =
    network === 'production' &&
    !opts.force &&
    customer.peppolId === peppolId &&
    customer.peppolCheckedAt &&
    Date.now() - customer.peppolCheckedAt.getTime() < LOOKUP_TTL_MS &&
    customer.peppolCanReceive !== null
  if (fresh) {
    return customer.peppolCanReceive
      ? { state: 'receives', peppolId, creditNotes: true }
      : { state: 'notRegistered', peppolId }
  }

  try {
    const answer = await lookupReceiver(id, {
      zone: network === 'test' ? SML_TEST_ZONE : SML_ZONE,
    })
    if (network === 'production') {
      await db.customer.updateMany({
        where: { id: customer.id, organizationId },
        data: { peppolId, peppolCanReceive: answer.invoice, peppolCheckedAt: new Date() },
      })
    }
    return answer.invoice
      ? { state: 'receives', peppolId, creditNotes: answer.creditNote }
      : { state: 'notRegistered', peppolId }
  } catch (error) {
    if (error instanceof PeppolLookupUnavailable) return { state: 'unavailable', peppolId }
    throw error
  }
}

// ── Building ─────────────────────────────────────────────────────────────

const RECORD_SELECT = {
  id: true,
  status: true,
  invoiceNumber: true,
  invoiceDate: true,
  invoiceDueDate: true,
  serviceDate: true,
  customerReference: true,
  issuedAt: true,
  issuedData: true,
  subtotal: true,
  discountAmount: true,
  taxRate: true,
  taxInclusive: true,
  taxComponents: true,
  totalAmount: true,
  manuallyPaid: true,
  customerId: true,
  partItems: {
    select: {
      name: true,
      partNumber: true,
      quantity: true,
      unit: true,
      total: true,
      taxable: true,
    },
    orderBy: { id: 'asc' as const },
  },
  laborItems: {
    select: { description: true, hours: true, pricingType: true, total: true, taxable: true },
    orderBy: { id: 'asc' as const },
  },
  payments: { select: { amount: true } },
  vehicle: {
    select: { licensePlate: true, make: true, model: true, year: true, customerId: true },
  },
} satisfies Prisma.ServiceRecordSelect

type RecordForEInvoice = Prisma.ServiceRecordGetPayload<{ select: typeof RECORD_SELECT }>

async function documentTexts(organizationId: string) {
  const locale = await resolveDocumentLocale(organizationId)
  const t = await getTranslations({ locale, namespace: 'einvoice.document' })
  return {
    texts: { exempt: t('exempt'), notSubject: t('notSubject'), discount: t('discount') },
    pdfDescription: (number: string) => t('pdfDescription', { number }),
  }
}

/** The vehicle on one line for the buyer's books: plate, then make, model and year. */
function vehicleNote(vehicle: RecordForEInvoice['vehicle']): string | null {
  if (!vehicle) return null
  const car = [vehicle.make, vehicle.model, vehicle.year || null].filter(Boolean).join(' ')
  return [vehicle.licensePlate, car].filter((s) => s && String(s).trim()).join(' · ') || null
}

/**
 * The invoice as an e-invoice states it, from the issued invoice: the
 * workshop and the customer as they were frozen at issue, the lines and
 * totals from the job, the customer's country and Peppol address as the
 * customer holds them now.
 */
export async function invoiceInputFor(
  organizationId: string,
  record: RecordForEInvoice,
  setup: EInvoiceSetup,
  settings: Record<string, string>,
  buyer: { country: string | null; peppolId: string | null },
  buyerReference: string | null
): Promise<EInvoiceInput> {
  const frozen = readIssuedInvoiceData(record.issuedData)
  if (!record.issuedAt || !frozen) throw new EInvoiceProblem('notIssued')
  const timeZone = resolveWorkshopTimeZone(
    settings[SETTING_KEYS.TIMEZONE],
    settings[SETTING_KEYS.TIMEZONE_DETECTED]
  )
  const day = (d: Date | null | undefined) => (d ? zonedDayKey(d, timeZone) : null)
  const customer = frozen.customer
  const org = await db.organization.findUnique({
    where: { id: organizationId },
    select: { name: true },
  })
  const { texts } = await documentTexts(organizationId)

  const args: InputArgs = {
    kind: 'invoice',
    number: invoiceNumberOf(record),
    issueDate: day(record.invoiceDate ?? record.issuedAt) as string,
    dueDate: day(record.invoiceDueDate),
    deliveryDate: day(record.serviceDate),
    currency: (frozen.invoiceSettings.currencyCode || setup.currency).toUpperCase(),
    buyerReference: buyerReference ?? record.customerReference,
    note: vehicleNote(record.vehicle),
    paymentTerms: frozen.invoiceSettings.paymentTerms || null,
    invoiceReference: null,
    seller: {
      name: frozen.workshop.name || org?.name || '',
      countryCode: setup.countryCode,
      // The org number the invoice was issued with when that is a valid one;
      // the printed field is free text ("Org.nr. 910 079 190 MVA"), so the
      // checked setting is the fallback, not a refusal.
      orgNumber: peppolIdFor(setup.countryCode, frozen.invoiceSettings.orgNumber)
        ? (frozen.invoiceSettings.orgNumber ?? null)
        : setup.orgNumber,
      vatNumber: setup.vatNumber,
      vatRegistered: setup.vatRegistered,
      foretaksregisteret: setup.foretaksregisteret,
      address: frozen.workshop.address || null,
      email: frozen.workshop.email || null,
      phone: frozen.workshop.phone || null,
      // The account printed on the issued invoice, so the PDF and the
      // e-invoice say the same; today's when that text holds none.
      bankAccount: findBankAccount(frozen.invoiceSettings.bankAccount, setup.countryCode ?? '')
        ? (frozen.invoiceSettings.bankAccount ?? null)
        : setup.bankAccount,
    },
    buyer: {
      name: customer?.company || customer?.name || '',
      countryCode: buyer.country,
      orgNumber: customer?.taxId ?? null,
      peppolId: parsePeppolId(buyer.peppolId),
      address: customer?.address ?? null,
      contactName: customer?.company ? customer.name : null,
      email: customer?.email ?? null,
      phone: customer?.phone ?? null,
    },
    document: {
      lines: [
        ...record.laborItems.map((l) => ({
          kind: l.pricingType === 'shopFee' ? ('shopFee' as const) : ('labor' as const),
          name: l.description,
          quantity: l.pricingType === 'shopFee' ? 1 : l.hours,
          pricingType: l.pricingType,
          total: l.total,
          taxable: l.taxable,
        })),
        ...record.partItems.map((p) => ({
          kind: 'part' as const,
          name: p.name,
          partNumber: p.partNumber,
          quantity: p.quantity,
          unit: p.unit,
          total: p.total,
          taxable: p.taxable,
        })),
      ],
      subtotal: record.subtotal,
      discountAmount: record.discountAmount,
      taxRate: record.taxRate,
      taxInclusive: record.taxInclusive,
      taxComponents: record.taxComponents,
      totalAmount: record.totalAmount,
      paid: record.payments.reduce((s, p) => s + p.amount, 0),
      manuallyPaid: record.manuallyPaid,
    },
    untaxedCategory: setup.untaxedCategory,
    texts,
  }
  return buildEInvoiceInput(args)
}

// ── Sending ──────────────────────────────────────────────────────────────

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

export interface SentEInvoice {
  id: string
  status: EInvoiceStatus
  detail: string | null
}

/**
 * Settles sends that were claimed and never finished (the process stopped
 * mid-send) as uncertain: the document may have reached the access point.
 */
export async function settleInterruptedSends(
  organizationId: string,
  serviceRecordId?: string,
  client: Pick<TxClient, 'eInvoice'> = db
) {
  await client.eInvoice.updateMany({
    where: {
      organizationId,
      ...(serviceRecordId ? { serviceRecordId } : {}),
      status: 'queued',
      updatedAt: { lt: new Date(Date.now() - QUEUED_STALE_MS) },
    },
    data: { status: 'uncertain', statusDetail: reasonCode('interrupted') },
  })
}

async function settle(
  organizationId: string,
  id: string,
  status: EInvoiceStatus,
  detail: string | null,
  messageId?: string | null
): Promise<SentEInvoice> {
  await db.eInvoice.updateMany({
    where: { id, organizationId },
    data: {
      status,
      statusDetail: detail,
      ...(messageId !== undefined ? { providerMessageId: messageId } : {}),
    },
  })
  return { id, status, detail }
}

/**
 * Sends one claimed (queued) row through the workshop's access point and
 * records how it went. Every way out leaves the row settled:
 * - accepted: sending;
 * - refused by the access point, or the connection could not even be
 *   opened: failed, nothing went out;
 * - the call broke after it may have reached the access point: uncertain.
 *   Billit delivers a second copy sent with the same Idempotent-Key, so
 *   this is never retried on its own.
 */
async function deliver(
  organizationId: string,
  connection: { id: string; connectorId: string },
  row: {
    id: string
    kind: 'invoice' | 'creditNote'
    number: string
    xml: string
    sender: string
    receiver: string
  }
): Promise<SentEInvoice> {
  let loaded: Awaited<ReturnType<typeof loadConnection>>
  try {
    loaded = await loadConnection(connection.id)
  } catch (error) {
    console.error('[einvoice] could not open the access point connection', error)
    return settle(organizationId, row.id, 'failed', reasonCode('connection'))
  }
  if (!loaded.server.sendEInvoice) {
    return settle(organizationId, row.id, 'failed', reasonCode('noAccessPoint'))
  }
  try {
    const { messageId } = await loaded.server.sendEInvoice(loaded.ctx, {
      xml: row.xml,
      kind: row.kind,
      number: row.number,
      sender: row.sender,
      receiver: row.receiver,
      idempotencyKey: row.id,
    })
    return settle(organizationId, row.id, 'sending', null, messageId)
  } catch (error) {
    if (error instanceof EInvoiceSendRefused) {
      return settle(organizationId, row.id, 'failed', error.message.slice(0, 1000) || null)
    }
    console.error('[einvoice] access point call broke', error)
    return settle(organizationId, row.id, 'uncertain', reasonCode('unreachable'))
  }
}

async function pdfAttachment(
  organizationId: string,
  recordId: string,
  number: string
): Promise<UblAttachment | null> {
  const { buildInvoicePdfBuffer } = await import('@/features/invoices/Pdf/buildInvoicePdfBuffer')
  const pdf = await buildInvoicePdfBuffer(recordId, null)
  if (!pdf) return null
  const { pdfDescription } = await documentTexts(organizationId)
  return {
    filename: pdf.filename.endsWith('.pdf') ? pdf.filename : `${number}.pdf`,
    mimeCode: 'application/pdf',
    content: Buffer.from(pdf.buffer).toString('base64'),
    description: pdfDescription(number),
  }
}

/** Whether the workshop's access point attaches the PDF unless told otherwise. */
export async function attachPdfDefault(connectionId: string): Promise<boolean> {
  const row = await db.integrationConnection.findUnique({
    where: { id: connectionId },
    select: { settings: true },
  })
  return (row?.settings as Record<string, unknown> | null)?.attachPdf !== false
}

export async function loadRecordForEInvoice(organizationId: string, recordId: string) {
  return db.serviceRecord.findFirst({
    where: { id: recordId, organizationId },
    select: RECORD_SELECT,
  })
}

/** The e-invoice a job's invoice went out as (or may have), unless it was refused. */
export async function sentInvoiceRow(organizationId: string, recordId: string) {
  return db.eInvoice.findFirst({
    where: {
      organizationId,
      serviceRecordId: recordId,
      kind: 'invoice',
      status: { in: OUT_STATUSES },
    },
    orderBy: { createdAt: 'desc' },
  })
}

/**
 * Claims the job's e-invoice row for a send, under the job's row lock, so a
 * cancel can never pass in between: either the cancel came first and the
 * send is refused, or the row exists before the cancel looks for one and a
 * credit note follows it. A refused earlier send is taken over only if it is
 * still refused when claimed, so two tabs cannot both send.
 */
async function claimInvoiceRow(
  organizationId: string,
  recordId: string,
  number: string,
  data: Omit<Prisma.EInvoiceUncheckedCreateInput, 'organizationId' | 'kind' | 'number'>
): Promise<{ id: string }> {
  return db.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ status: string }[]>`
      SELECT status FROM "public"."service_records"
      WHERE id = ${recordId} AND "organizationId" = ${organizationId}
      FOR UPDATE`
    if (locked.length === 0) throw new EInvoiceProblem('notIssued')
    if (locked[0].status === 'cancelled') throw new EInvoiceProblem('cancelled')

    const refused = await tx.eInvoice.findFirst({
      where: { organizationId, kind: 'invoice', number, status: 'failed' },
      select: { id: true },
    })
    if (refused) {
      const claimed = await tx.eInvoice.updateMany({
        where: { id: refused.id, organizationId, status: 'failed' },
        data: { ...data, status: 'queued', statusDetail: null, providerMessageId: null },
      })
      if (claimed.count !== 1) throw new EInvoiceProblem('alreadySent')
      return { id: refused.id }
    }
    try {
      return await tx.eInvoice.create({
        data: { ...data, organizationId, kind: 'invoice', number, status: 'queued' },
        select: { id: true },
      })
    } catch (error) {
      // Another tab claimed this invoice number first.
      if ((error as { code?: string }).code === 'P2002') throw new EInvoiceProblem('alreadySent')
      throw error
    }
  })
}

/**
 * Issues the invoice if it is not yet, builds its e-invoice, sends it and
 * keeps the legal copy. Refuses with an EInvoiceProblem before anything is
 * sent; a refusal by the access point comes back as a failed send, and a
 * send that may have gone as an uncertain one.
 */
export async function sendInvoiceAsEInvoice(
  organizationId: string,
  userId: string,
  recordId: string,
  opts: { buyerReference: string; attachPdf: boolean }
): Promise<SentEInvoice> {
  const settings = await loadSettingsMap(organizationId)
  const setup = readEInvoiceSetup(settings)
  if (!setup.enabled) throw new EInvoiceProblem('notEnabled')
  const problem = setupProblems(setup)[0]
  if (problem) throw new EInvoiceProblem(problem)
  const connection = await findEInvoiceConnection(organizationId)
  if (!connection) throw new EInvoiceProblem('noAccessPoint')
  await settleInterruptedSends(organizationId, recordId)
  const out = await sentInvoiceRow(organizationId, recordId)
  if (out) throw new EInvoiceProblem(out.status === 'uncertain' ? 'uncertainSend' : 'alreadySent')

  let record = await loadRecordForEInvoice(organizationId, recordId)
  if (!record) throw new EInvoiceProblem('notIssued')
  if (record.status === 'cancelled') throw new EInvoiceProblem('cancelled')
  const reference = opts.buyerReference.trim()
  if (!reference) throw new EInvoiceProblem('buyerReference')

  const customerId = record.customerId ?? record.vehicle?.customerId ?? null
  if (!customerId) throw new EInvoiceProblem('buyerPeppolId')
  const buyer = await customerPeppolStatus(organizationId, customerId, {
    force: true,
    workshopCountry: setup.countryCode,
  })
  if (buyer.state === 'noOrgNumber') throw new EInvoiceProblem('buyerPeppolId')
  if (buyer.state === 'unavailable') throw new EInvoiceProblem('lookupUnavailable')
  if (buyer.state === 'notRegistered') throw new EInvoiceProblem('buyerCannotReceive')

  // The reference typed in the dialog is the job's, when the job has none, so
  // the PDF that goes with the e-invoice prints the same one.
  if (!record.customerReference?.trim()) {
    await db.serviceRecord.updateMany({
      where: { id: recordId, organizationId },
      data: { customerReference: reference },
    })
  }
  const { issueInvoice } = await import('@/features/invoices/Lib/issueInvoice')
  await issueInvoice(recordId, organizationId, 'closing')
  record = await loadRecordForEInvoice(organizationId, recordId)
  if (!record) throw new EInvoiceProblem('notIssued')

  const customer = await db.customer.findFirst({
    where: { id: customerId, organizationId },
    select: { countryCode: true },
  })
  const input = await invoiceInputFor(
    organizationId,
    record,
    setup,
    settings,
    { country: customer?.countryCode ?? setup.countryCode, peppolId: buyer.peppolId },
    reference
  )
  const attachment = opts.attachPdf
    ? await pdfAttachment(organizationId, recordId, input.number)
    : null
  const xml = buildUbl(input, attachment)

  const row = await claimInvoiceRow(organizationId, recordId, input.number, {
    serviceRecordId: recordId,
    issueDate: new Date(`${input.issueDate}T00:00:00Z`),
    buyerPeppolId: formatPeppolId(input.buyer.endpoint),
    input: input as unknown as Prisma.InputJsonValue,
    xml,
    sha256: sha256(xml),
    connectorId: connection.connectorId,
    createdById: userId,
  })

  const result = await deliver(organizationId, connection, {
    id: row.id,
    kind: 'invoice',
    number: input.number,
    xml,
    sender: formatPeppolId(input.seller.endpoint),
    receiver: formatPeppolId(input.buyer.endpoint),
  })
  if (result.status !== 'failed') {
    const { markInvoiceSent } = await import('@/lib/document-lock.server')
    await markInvoiceSent(recordId, organizationId, { alreadyIssued: true })
  }
  return result
}

/**
 * The next number in the workshop's credit note series: prefix + 1001, 1002, …
 * Taken under a lock per workshop, held until the caller's transaction ends,
 * so two cancellations at once never reach for the same number.
 */
async function nextCreditNoteNumber(
  tx: TxClient,
  organizationId: string,
  prefix: string
): Promise<string> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`einvoice-credit-note:${organizationId}`}))`
  const existing = await tx.eInvoice.findMany({
    where: { organizationId, kind: 'creditNote', number: { startsWith: prefix } },
    select: { number: true },
  })
  const highest = existing
    .map((r) => Number(r.number.slice(prefix.length)))
    .filter((n) => Number.isInteger(n))
    .reduce((max, n) => Math.max(max, n), 1000)
  return `${prefix}${highest + 1}`
}

export interface PreparedCreditNote {
  id: string
  number: string
  xml: string
  sender: string
  receiver: string
}

/**
 * Writes the credit note that reverses a job's e-invoice in full, when the
 * invoice went out as one, or may have (bokføringsforskriften § 5-2-7).
 * Built from what the invoice said, never from the job. Null when the job's
 * invoice was not sent as an e-invoice.
 *
 * Runs inside the cancel's own transaction, after the job is marked
 * cancelled: the cancel and its credit note are kept together or not at all.
 * The note is written as queued and sent once the cancel is committed
 * (deliverCreditNote); if that never happens, the queued row turns uncertain
 * and the job offers to send it.
 *
 * An invoice whose send is still under way is not credited yet: it may still
 * be refused, and a credit note must not reach the buyer before the invoice
 * does. The cancel is refused instead, with the reason code
 * `einvoiceSending`, and can be tried again in a moment.
 */
export async function prepareCreditNote(
  tx: TxClient,
  organizationId: string,
  userId: string,
  recordId: string
): Promise<PreparedCreditNote | null> {
  await settleInterruptedSends(organizationId, recordId, tx)
  const invoice = await tx.eInvoice.findFirst({
    where: {
      organizationId,
      serviceRecordId: recordId,
      kind: 'invoice',
      status: { in: OUT_STATUSES },
    },
    orderBy: { createdAt: 'desc' },
  })
  if (!invoice) return null
  if (invoice.status === 'queued') throw new Error(reasonCode('einvoiceSending'))
  const already = await tx.eInvoice.findFirst({
    where: { organizationId, creditsId: invoice.id, status: { in: OUT_STATUSES } },
    select: { id: true },
  })
  if (already) return null

  const settings = await loadSettingsMap(organizationId)
  const setup = readEInvoiceSetup(settings)
  const timeZone = resolveWorkshopTimeZone(
    settings[SETTING_KEYS.TIMEZONE],
    settings[SETTING_KEYS.TIMEZONE_DETECTED]
  )
  const issueDate = zonedDayKey(new Date(), timeZone)
  const original = invoice.input as unknown as EInvoiceInput
  const number = await nextCreditNoteNumber(tx, organizationId, setup.creditNotePrefix)
  const input = creditNoteFrom(original, { number, issueDate })
  const xml = buildUbl(input)
  const row = await tx.eInvoice.create({
    data: {
      organizationId,
      serviceRecordId: recordId,
      kind: 'creditNote',
      number,
      issueDate: new Date(`${issueDate}T00:00:00Z`),
      buyerPeppolId: invoice.buyerPeppolId,
      input: input as unknown as Prisma.InputJsonValue,
      xml,
      sha256: sha256(xml),
      connectorId: invoice.connectorId,
      status: 'queued',
      creditsId: invoice.id,
      createdById: userId,
    },
    select: { id: true },
  })
  return {
    id: row.id,
    number,
    xml,
    sender: formatPeppolId(input.seller.endpoint),
    receiver: invoice.buyerPeppolId,
  }
}

/** Sends a credit note prepareCreditNote wrote, once the cancel is committed. */
export async function deliverCreditNote(
  organizationId: string,
  note: PreparedCreditNote
): Promise<SentEInvoice & { number: string }> {
  const connection = await findEInvoiceConnection(organizationId)
  if (!connection) {
    const settled = await settle(organizationId, note.id, 'failed', reasonCode('noAccessPoint'))
    return { ...settled, number: note.number }
  }
  const result = await deliver(organizationId, connection, {
    id: note.id,
    kind: 'creditNote',
    number: note.number,
    xml: note.xml,
    sender: note.sender,
    receiver: note.receiver,
  })
  return { ...result, number: note.number }
}

/**
 * Sends a stored e-invoice again, byte for byte, on the workshop's word:
 * a credit note that was refused or may not have gone, or an invoice whose
 * send is uncertain. The row is claimed first, so two tabs cannot both send.
 * An invoice that was refused is built anew from the Send dialog instead.
 */
export async function resendStored(
  organizationId: string,
  eInvoiceId: string
): Promise<SentEInvoice | null> {
  await settleInterruptedSends(organizationId)
  const row = await db.eInvoice.findFirst({ where: { id: eInvoiceId, organizationId } })
  if (!row) return null
  const resendable =
    row.status === 'uncertain' || (row.kind === 'creditNote' && row.status === 'failed')
  if (!resendable) return null
  const connection = await findEInvoiceConnection(organizationId)
  if (!connection) throw new EInvoiceProblem('noAccessPoint')
  const claimed = await db.eInvoice.updateMany({
    where: { id: row.id, organizationId, status: row.status },
    data: { status: 'queued', statusDetail: null },
  })
  if (claimed.count !== 1) return null
  const input = row.input as unknown as EInvoiceInput
  const result = await deliver(organizationId, connection, {
    id: row.id,
    kind: row.kind === 'creditNote' ? 'creditNote' : 'invoice',
    number: row.number,
    xml: row.xml,
    sender: formatPeppolId(input.seller.endpoint),
    receiver: row.buyerPeppolId,
  })
  if (row.kind === 'invoice' && result.status !== 'failed') {
    const { markInvoiceSent } = await import('@/lib/document-lock.server')
    await markInvoiceSent(row.serviceRecordId, organizationId, { alreadyIssued: true })
  }
  return result
}

export { DOCUMENT_TYPES }
