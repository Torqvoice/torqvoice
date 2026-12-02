import { type AmountOptions, computeAmounts, type SourceDocument } from './amounts'
import { addressFromText } from './buildUbl'
import {
  bicValid,
  findBankAccount,
  type PeppolId,
  peppolIdFor,
  sellerVatNumber,
} from './identifiers'
import { type EInvoiceInput, EInvoiceProblem } from './types'

/**
 * Puts an e-invoice together from what the workshop and the job hold, and
 * refuses with a reason the screen can explain when something the network
 * requires is missing. Pure, so the same function feeds the send action and
 * the fixture tests.
 */

export interface SellerDetails {
  name: string
  countryCode: string | null
  orgNumber: string | null
  /** Typed VAT number, for countries where it is not derived from the org number. */
  vatNumber: string | null
  vatRegistered: boolean
  foretaksregisteret: boolean
  address: string | null
  email: string | null
  phone: string | null
  /** The bank details as typed in Settings, Payment; the account and BIC are read out of them. */
  bankAccount: string | null
}

export interface BuyerDetails {
  name: string
  countryCode: string | null
  orgNumber: string | null
  /** The address the Peppol lookup found, when it is not the org number's own. */
  peppolId: PeppolId | null
  address: string | null
  contactName: string | null
  email: string | null
  phone: string | null
}

export interface InputArgs {
  kind: 'invoice' | 'creditNote'
  number: string
  issueDate: string
  dueDate: string | null
  deliveryDate: string | null
  currency: string
  buyerReference: string | null
  note: string | null
  paymentTerms: string | null
  invoiceReference: { number: string; issueDate: string } | null
  seller: SellerDetails
  buyer: BuyerDetails
  document: SourceDocument
  untaxedCategory: AmountOptions['untaxedCategory']
  texts: AmountOptions['texts']
}

/**
 * The credit note that reverses an invoice in full: the invoice's own lines,
 * parties and amounts as they went out, with its number referenced (BG-3).
 * Nothing is read from the job, which may have moved on since.
 */
export function creditNoteFrom(
  invoice: EInvoiceInput,
  credit: { number: string; issueDate: string }
): EInvoiceInput {
  return {
    ...invoice,
    kind: 'creditNote',
    number: credit.number,
    issueDate: credit.issueDate,
    dueDate: null,
    paymentTerms: null,
    payment: null,
    invoiceReference: { number: invoice.number, issueDate: invoice.issueDate },
    totals: { ...invoice.totals, prepaid: 0, payable: invoice.totals.taxInclusive },
  }
}

export function buildEInvoiceInput(args: InputArgs): EInvoiceInput {
  const { seller, buyer } = args
  const sellerCountry = seller.countryCode?.toUpperCase()
  if (!sellerCountry) throw new EInvoiceProblem('sellerCountry')
  const sellerId = peppolIdFor(sellerCountry, seller.orgNumber)
  if (!sellerId) throw new EInvoiceProblem('sellerOrgNumber')
  const vatNumber = seller.vatRegistered
    ? sellerVatNumber(sellerCountry, seller.orgNumber ?? '', seller.vatNumber)
    : null
  if (seller.vatRegistered && !vatNumber) throw new EInvoiceProblem('sellerVatNumber')
  // Bokføringsforskriften § 5-1-1 nr. 6: a Norwegian seller states VAT in kroner.
  if (sellerCountry === 'NO' && args.currency !== 'NOK') throw new EInvoiceProblem('currency')

  const buyerCountry = (buyer.countryCode || sellerCountry).toUpperCase()
  const buyerLegalId = peppolIdFor(buyerCountry, buyer.orgNumber)
  const buyerEndpoint = buyer.peppolId ?? buyerLegalId
  if (!buyerEndpoint) throw new EInvoiceProblem('buyerPeppolId')
  const buyerReference = args.buyerReference?.trim()
  if (!buyerReference) throw new EInvoiceProblem('buyerReference')

  const credit = args.kind === 'creditNote'
  const amounts = computeAmounts(args.document, {
    vatRegistered: seller.vatRegistered,
    untaxedCategory: args.untaxedCategory,
    texts: args.texts,
    creditNote: credit,
  })

  let payment: EInvoiceInput['payment'] = null
  if (!credit) {
    const found = findBankAccount(seller.bankAccount, sellerCountry)
    if (!found && amounts.totals.payable > 0) throw new EInvoiceProblem('bankAccount')
    if (found) {
      payment = {
        account: found.account,
        bic: found.account.kind === 'iban' && bicValid(found.bic) ? found.bic : null,
        paymentId: args.number,
      }
    }
  }

  return {
    version: 1,
    kind: args.kind,
    number: args.number,
    issueDate: args.issueDate,
    dueDate: credit ? null : args.dueDate,
    deliveryDate: args.deliveryDate,
    currency: args.currency,
    buyerReference,
    note: args.note?.trim() || null,
    paymentTerms: credit ? null : args.paymentTerms?.trim() || null,
    invoiceReference: args.invoiceReference,
    seller: {
      name: seller.name,
      endpoint: sellerId,
      legalId: sellerId,
      vatNumber,
      foretaksregisteret: sellerCountry === 'NO' && seller.foretaksregisteret,
      address: addressFromText(seller.address, sellerCountry),
      contact:
        seller.email || seller.phone
          ? { name: null, email: seller.email, phone: seller.phone }
          : null,
    },
    buyer: {
      name: buyer.name,
      endpoint: buyerEndpoint,
      legalId: buyerLegalId,
      vatNumber: null,
      foretaksregisteret: false,
      address: addressFromText(buyer.address, buyerCountry),
      contact:
        buyer.contactName || buyer.email || buyer.phone
          ? { name: buyer.contactName, email: buyer.email, phone: buyer.phone }
          : null,
    },
    payment,
    ...amounts,
  }
}
