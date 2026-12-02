import type { BankAccount, PeppolId } from './identifiers'

/**
 * Everything an e-invoice says, resolved: what the XML is built from, and
 * what is stored beside it. A credit note is built from the stored input of
 * the invoice it reverses, so it says exactly what that invoice said, never
 * what the job says today.
 */

/** VAT categories used here (UNCL5305, as the Norway guide maps them). */
export type VatCategory = 'S' | 'E' | 'Z' | 'O'

export interface EInvoiceAddress {
  street: string | null
  additionalStreet: string | null
  line: string | null
  city: string | null
  postalZone: string | null
  /** ISO 3166-1 alpha-2. The one part of an address every e-invoice must carry (BR-09, BR-11). */
  countryCode: string
}

export interface EInvoiceParty {
  /** The name the party is registered under. */
  name: string
  endpoint: PeppolId
  /** The register number, with its scheme where it has one. */
  legalId: PeppolId | null
  vatNumber: string | null
  /** Norwegian AS, ASA and NUF state "Foretaksregisteret" (NO-R-002). */
  foretaksregisteret: boolean
  address: EInvoiceAddress
  contact: { name: string | null; email: string | null; phone: string | null } | null
}

export interface EInvoiceLine {
  id: string
  name: string
  sellersItemId: string | null
  quantity: number
  /** UN/ECE Recommendation 20. */
  unitCode: string
  /** Net of VAT, to the cent. */
  netAmount: number
  /** Net unit price; quantity × price is the net amount (PEPPOL-EN16931-R120). */
  price: number
  category: VatCategory
  /** Percent for S, E and Z; none for O (BR-O-05). */
  percent: number | null
}

export interface EInvoiceAllowance {
  amount: number
  reason: string
  category: VatCategory
  percent: number | null
}

export interface EInvoiceTaxSubtotal {
  category: VatCategory
  percent: number | null
  taxableAmount: number
  taxAmount: number
  /** Required for E and O (BR-E-10, BR-O-10), forbidden for Z (BR-Z-10). */
  exemptionReason: string | null
}

export interface EInvoiceTotals {
  lineExtension: number
  allowanceTotal: number
  taxExclusive: number
  taxTotal: number
  taxInclusive: number
  prepaid: number
  payable: number
}

export interface EInvoiceInput {
  version: 1
  kind: 'invoice' | 'creditNote'
  number: string
  /** yyyy-MM-dd on the workshop's calendar. */
  issueDate: string
  dueDate: string | null
  deliveryDate: string | null
  /** ISO 4217. */
  currency: string
  /** The buyer's reference or purchase order (PEPPOL-EN16931-R003 wants one). */
  buyerReference: string
  note: string | null
  paymentTerms: string | null
  /** The invoice a credit note reverses (BG-3). */
  invoiceReference: { number: string; issueDate: string } | null
  seller: EInvoiceParty
  buyer: EInvoiceParty
  payment: { account: BankAccount; bic: string | null; paymentId: string } | null
  lines: EInvoiceLine[]
  allowances: EInvoiceAllowance[]
  taxSubtotals: EInvoiceTaxSubtotal[]
  totals: EInvoiceTotals
}

/**
 * Why a document cannot go as an e-invoice. The code is what the screen
 * turns into words; the server never phrases it.
 */
export type EInvoiceProblemCode =
  | 'noLines'
  | 'splitTax'
  | 'untaxedCategoryMissing'
  | 'taxWithoutVatRegistration'
  | 'totalsMismatch'
  | 'sellerOrgNumber'
  | 'sellerCountry'
  | 'sellerVatNumber'
  | 'bankAccount'
  | 'buyerPeppolId'
  | 'buyerReference'
  | 'currency'
  | 'notIssued'
  | 'notEnabled'
  | 'noAccessPoint'
  | 'alreadySent'
  | 'cancelled'
  | 'buyerCannotReceive'
  | 'lookupUnavailable'
  | 'uncertainSend'

export class EInvoiceProblem extends Error {
  constructor(readonly code: EInvoiceProblemCode) {
    super(code)
    this.name = 'EInvoiceProblem'
  }
}
