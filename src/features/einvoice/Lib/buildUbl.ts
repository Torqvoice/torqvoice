import type {
  EInvoiceAddress,
  EInvoiceInput,
  EInvoiceParty,
  EInvoiceTaxSubtotal,
  VatCategory,
} from './types'

/**
 * A Peppol BIS Billing 3.0 document (EHF Billing 3.0 in Norway) in UBL 2.1.
 *
 * Pure: the input says everything, so every case can be written to a
 * fixture and checked by the official validator (scripts/einvoice).
 * Elements follow the order the UBL 2.1 schema sets; an element with
 * nothing to say is left out, never written empty (PEPPOL-EN16931-R008).
 */

export const CUSTOMIZATION_ID =
  'urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0'
export const PROFILE_ID = 'urn:fdc:peppol.eu:2017:poacc:billing:01:1.0'

/** The Peppol document type identifiers the SMP is asked about, and the network routes by. */
export const DOCUMENT_TYPES = {
  invoice: `urn:oasis:names:specification:ubl:schema:xsd:Invoice-2::Invoice##${CUSTOMIZATION_ID}::2.1`,
  creditNote: `urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2::CreditNote##${CUSTOMIZATION_ID}::2.1`,
} as const

export interface UblAttachment {
  filename: string
  mimeCode: 'application/pdf'
  /** Base64 of the file. */
  content: string
  description: string
}

function escapeXml(text: string): string {
  return (
    text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      // Control characters other than tab and newline are not allowed in XML 1.0.
      // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping them is the point
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
  )
}

type Attrs = Record<string, string | null | undefined>

/** A small element tree: text, children, or nothing (then it is not written). */
type Node = { tag: string; attrs?: Attrs; text?: string; children?: (Node | null)[] } | null

function el(tag: string, content: string | number | null | undefined, attrs?: Attrs): Node {
  if (content === null || content === undefined) return null
  const text = String(content).trim()
  if (text === '') return null
  return { tag, attrs, text }
}

function group(tag: string, children: (Node | null)[], attrs?: Attrs): Node {
  const kept = children.filter((c): c is NonNullable<Node> => c !== null)
  return kept.length > 0 ? { tag, attrs, children: kept } : null
}

function render(node: NonNullable<Node>, depth: number, out: string[]) {
  const pad = '  '.repeat(depth)
  const attrs = Object.entries(node.attrs ?? {})
    .filter(([, v]) => v !== null && v !== undefined && v !== '')
    .map(([k, v]) => ` ${k}="${escapeXml(String(v))}"`)
    .join('')
  if (node.children) {
    out.push(`${pad}<${node.tag}${attrs}>`)
    for (const child of node.children) if (child) render(child, depth + 1, out)
    out.push(`${pad}</${node.tag}>`)
  } else {
    out.push(`${pad}<${node.tag}${attrs}>${escapeXml(node.text ?? '')}</${node.tag}>`)
  }
}

/** An amount: two decimals, always (the BR-DEC rules allow no more). */
const money = (value: number) => (Math.round(value * 100) / 100).toFixed(2)

/** A quantity, price or percent: as many decimals as it has, up to six. */
function decimal(value: number): string {
  return String(Number(value.toFixed(6)))
}

function address(a: EInvoiceAddress): Node {
  return group('cac:PostalAddress', [
    el('cbc:StreetName', a.street),
    el('cbc:AdditionalStreetName', a.additionalStreet),
    el('cbc:CityName', a.city),
    el('cbc:PostalZone', a.postalZone),
    group('cac:AddressLine', [el('cbc:Line', a.line)]),
    group('cac:Country', [el('cbc:IdentificationCode', a.countryCode)]),
  ])
}

function party(p: EInvoiceParty, role: 'seller' | 'buyer'): Node {
  return group('cac:Party', [
    el('cbc:EndpointID', p.endpoint.value, { schemeID: p.endpoint.scheme }),
    // The buyer is identified by its register number too, so its books can match the invoice.
    role === 'buyer' && p.legalId
      ? group('cac:PartyIdentification', [
          el('cbc:ID', p.legalId.value, { schemeID: p.legalId.scheme }),
        ])
      : null,
    group('cac:PartyName', [el('cbc:Name', p.name)]),
    address(p.address),
    p.vatNumber
      ? group('cac:PartyTaxScheme', [
          el('cbc:CompanyID', p.vatNumber),
          group('cac:TaxScheme', [el('cbc:ID', 'VAT')]),
        ])
      : null,
    p.foretaksregisteret
      ? group('cac:PartyTaxScheme', [
          el('cbc:CompanyID', 'Foretaksregisteret'),
          group('cac:TaxScheme', [el('cbc:ID', 'TAX')]),
        ])
      : null,
    group('cac:PartyLegalEntity', [
      el('cbc:RegistrationName', p.name),
      p.legalId ? el('cbc:CompanyID', p.legalId.value, { schemeID: p.legalId.scheme }) : null,
    ]),
    p.contact
      ? group('cac:Contact', [
          el('cbc:Name', p.contact.name),
          el('cbc:Telephone', p.contact.phone),
          el('cbc:ElectronicMail', p.contact.email),
        ])
      : null,
  ])
}

function taxCategory(
  tag: 'cac:TaxCategory' | 'cac:ClassifiedTaxCategory',
  category: VatCategory,
  percent: number | null,
  exemptionReason?: string | null
): Node {
  return group(tag, [
    el('cbc:ID', category),
    percent === null ? null : el('cbc:Percent', decimal(percent)),
    exemptionReason ? el('cbc:TaxExemptionReason', exemptionReason) : null,
    group('cac:TaxScheme', [el('cbc:ID', 'VAT')]),
  ])
}

function taxSubtotal(t: EInvoiceTaxSubtotal, currency: string): Node {
  return group('cac:TaxSubtotal', [
    el('cbc:TaxableAmount', money(t.taxableAmount), { currencyID: currency }),
    el('cbc:TaxAmount', money(t.taxAmount), { currencyID: currency }),
    taxCategory('cac:TaxCategory', t.category, t.percent, t.exemptionReason),
  ])
}

export function buildUbl(input: EInvoiceInput, attachment?: UblAttachment | null): string {
  const credit = input.kind === 'creditNote'
  const cur = input.currency
  const amount = (tag: string, value: number) => el(tag, money(value), { currencyID: cur })
  const t = input.totals

  const root = group(
    credit ? 'CreditNote' : 'Invoice',
    [
      el('cbc:CustomizationID', CUSTOMIZATION_ID),
      el('cbc:ProfileID', PROFILE_ID),
      el('cbc:ID', input.number),
      el('cbc:IssueDate', input.issueDate),
      // A credit note has no due date of its own in UBL 2.1.
      credit ? null : el('cbc:DueDate', input.dueDate),
      // 380 commercial invoice, 381 credit note (UNCL1001).
      el(credit ? 'cbc:CreditNoteTypeCode' : 'cbc:InvoiceTypeCode', credit ? '381' : '380'),
      el('cbc:Note', input.note),
      el('cbc:DocumentCurrencyCode', cur),
      el('cbc:BuyerReference', input.buyerReference),
      input.invoiceReference
        ? group('cac:BillingReference', [
            group('cac:InvoiceDocumentReference', [
              el('cbc:ID', input.invoiceReference.number),
              el('cbc:IssueDate', input.invoiceReference.issueDate),
            ]),
          ])
        : null,
      attachment
        ? group('cac:AdditionalDocumentReference', [
            el('cbc:ID', input.number),
            el('cbc:DocumentDescription', attachment.description),
            group('cac:Attachment', [
              el('cbc:EmbeddedDocumentBinaryObject', attachment.content, {
                mimeCode: attachment.mimeCode,
                filename: attachment.filename,
              }),
            ]),
          ])
        : null,
      group('cac:AccountingSupplierParty', [party(input.seller, 'seller')]),
      group('cac:AccountingCustomerParty', [party(input.buyer, 'buyer')]),
      input.deliveryDate
        ? group('cac:Delivery', [el('cbc:ActualDeliveryDate', input.deliveryDate)])
        : null,
      input.payment
        ? group('cac:PaymentMeans', [
            // 30: credit transfer, which the Norway guide uses for both BBAN and IBAN.
            el('cbc:PaymentMeansCode', '30'),
            el('cbc:PaymentID', input.payment.paymentId),
            group('cac:PayeeFinancialAccount', [
              el('cbc:ID', input.payment.account.id),
              // The guide: a branch (BIC) only with an IBAN, never with a BBAN.
              input.payment.account.kind === 'iban' && input.payment.bic
                ? group('cac:FinancialInstitutionBranch', [el('cbc:ID', input.payment.bic)])
                : null,
            ]),
          ])
        : null,
      group('cac:PaymentTerms', [el('cbc:Note', input.paymentTerms)]),
      ...input.allowances.map((a) =>
        group('cac:AllowanceCharge', [
          el('cbc:ChargeIndicator', 'false'),
          // 95: discount (UNCL5189).
          el('cbc:AllowanceChargeReasonCode', '95'),
          el('cbc:AllowanceChargeReason', a.reason),
          amount('cbc:Amount', a.amount),
          taxCategory('cac:TaxCategory', a.category, a.percent),
        ])
      ),
      group('cac:TaxTotal', [
        amount('cbc:TaxAmount', t.taxTotal),
        ...input.taxSubtotals.map((s) => taxSubtotal(s, cur)),
      ]),
      group('cac:LegalMonetaryTotal', [
        amount('cbc:LineExtensionAmount', t.lineExtension),
        amount('cbc:TaxExclusiveAmount', t.taxExclusive),
        amount('cbc:TaxInclusiveAmount', t.taxInclusive),
        t.allowanceTotal > 0 ? amount('cbc:AllowanceTotalAmount', t.allowanceTotal) : null,
        t.prepaid > 0 ? amount('cbc:PrepaidAmount', t.prepaid) : null,
        amount('cbc:PayableAmount', t.payable),
      ]),
      ...input.lines.map((line) =>
        group(credit ? 'cac:CreditNoteLine' : 'cac:InvoiceLine', [
          el('cbc:ID', line.id),
          el(credit ? 'cbc:CreditedQuantity' : 'cbc:InvoicedQuantity', decimal(line.quantity), {
            unitCode: line.unitCode,
          }),
          amount('cbc:LineExtensionAmount', line.netAmount),
          group('cac:Item', [
            el('cbc:Name', line.name),
            line.sellersItemId
              ? group('cac:SellersItemIdentification', [el('cbc:ID', line.sellersItemId)])
              : null,
            taxCategory('cac:ClassifiedTaxCategory', line.category, line.percent),
          ]),
          group('cac:Price', [el('cbc:PriceAmount', decimal(line.price), { currencyID: cur })]),
        ])
      ),
    ],
    credit
      ? {
          xmlns: 'urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2',
          'xmlns:cac': 'urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2',
          'xmlns:cbc': 'urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2',
        }
      : {
          xmlns: 'urn:oasis:names:specification:ubl:schema:xsd:Invoice-2',
          'xmlns:cac': 'urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2',
          'xmlns:cbc': 'urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2',
        }
  )
  const out = ['<?xml version="1.0" encoding="UTF-8"?>']
  if (root) render(root, 0, out)
  return `${out.join('\n')}\n`
}

/**
 * The free-text address as an e-invoice's structured one. Lines go to
 * street, additional street and address line in order; a last line that
 * reads "<postcode> <place>" becomes postcode and city. Only the country is
 * required (BR-09, BR-11), so a short or odd address is fine.
 */
export function addressFromText(
  text: string | null | undefined,
  countryCode: string
): EInvoiceAddress {
  const lines = (text ?? '')
    .split(/\r?\n|,/)
    .map((l) => l.trim())
    .filter(Boolean)
  let city: string | null = null
  let postalZone: string | null = null
  const last = lines.at(-1)
  const match = last ? /^(\d{4,5}|[A-Z]{1,2}-?\d{4,5})\s+(.+)$/.exec(last) : null
  if (match) {
    postalZone = match[1]
    city = match[2]
    lines.pop()
  }
  return {
    street: lines[0] ?? null,
    additionalStreet: lines[1] ?? null,
    line: lines.slice(2).join(', ') || null,
    city,
    postalZone,
    countryCode: countryCode.toUpperCase(),
  }
}
