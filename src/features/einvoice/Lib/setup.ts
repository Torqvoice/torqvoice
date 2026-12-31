import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'
import { findBankAccount, peppolIdFor, sellerVatNumber } from './identifiers'
import type { EInvoiceProblemCode } from './types'

/**
 * The workshop's e-invoicing setup as settings hold it, and what is still
 * missing before an e-invoice can go out. Read by the settings page (to say
 * what to fill in) and by the send path (to refuse with the same words).
 */

export interface EInvoiceSetup {
  enabled: boolean
  countryCode: string | null
  orgNumber: string | null
  vatNumber: string | null
  /** Settings, Tax is on: the workshop charges VAT, so it is registered for it. */
  vatRegistered: boolean
  /** Settings, Tax splits the tax into components (GST + QST): no e-invoice has that shape. */
  taxSplit: boolean
  foretaksregisteret: boolean
  untaxedCategory: 'E' | 'Z' | null
  bankAccount: string | null
  creditNotePrefix: string
  currency: string
}

export function readEInvoiceSetup(settings: Record<string, string | undefined>): EInvoiceSetup {
  const untaxed = settings[SETTING_KEYS.EINVOICE_UNTAXED_CATEGORY]
  // The holiday calendar's country is the only other ISO country a workshop
  // may have set; the phone default is a dial code ("+47"), not a country.
  const country =
    settings[SETTING_KEYS.WORKSHOP_COUNTRY_CODE] || settings[SETTING_KEYS.HOLIDAY_COUNTRY]
  return {
    enabled: settings[SETTING_KEYS.EINVOICE_ENABLED] === 'true',
    countryCode: country && /^[A-Za-z]{2}$/.test(country) ? country.toUpperCase() : null,
    orgNumber: settings[SETTING_KEYS.INVOICE_ORG_NUMBER]?.trim() || null,
    vatNumber: settings[SETTING_KEYS.EINVOICE_VAT_NUMBER]?.trim() || null,
    vatRegistered: settings[SETTING_KEYS.TAX_ENABLED] !== 'false',
    // The split is kept in the settings while tax is switched off.
    taxSplit:
      settings[SETTING_KEYS.TAX_ENABLED] !== 'false' && settings[SETTING_KEYS.TAX_MODE] === 'split',
    foretaksregisteret: settings[SETTING_KEYS.EINVOICE_FORETAKSREGISTERET] === 'true',
    untaxedCategory: untaxed === 'E' || untaxed === 'Z' ? untaxed : null,
    bankAccount: settings[SETTING_KEYS.INVOICE_BANK_ACCOUNT]?.trim() || null,
    creditNotePrefix: settings[SETTING_KEYS.EINVOICE_CREDIT_NOTE_PREFIX]?.trim() || 'CN-',
    currency: (settings[SETTING_KEYS.CURRENCY_CODE] || 'USD').toUpperCase(),
  }
}

/**
 * What stops the workshop's e-invoices, in the order the settings page asks
 * for it. The untaxed-line category is not here: it is only needed for an
 * invoice that has such a line, and the send refuses that one by itself.
 */
export function setupProblems(setup: EInvoiceSetup): EInvoiceProblemCode[] {
  const problems: EInvoiceProblemCode[] = []
  if (!setup.countryCode) {
    // The rest is checked by the country's rules; until then, say what is empty.
    problems.push('sellerCountry')
    if (!setup.orgNumber) problems.push('sellerOrgNumber')
    if (!setup.bankAccount) problems.push('bankAccount')
    return problems
  }
  if (!peppolIdFor(setup.countryCode, setup.orgNumber)) problems.push('sellerOrgNumber')
  if (
    setup.vatRegistered &&
    !sellerVatNumber(setup.countryCode, setup.orgNumber ?? '', setup.vatNumber)
  ) {
    // In Norway it follows from the org number, so only a missing org number is the reason.
    if (setup.countryCode !== 'NO' || !problems.includes('sellerOrgNumber'))
      problems.push('sellerVatNumber')
  }
  if (setup.taxSplit) problems.push('splitTax')
  if (setup.countryCode === 'NO' && setup.currency !== 'NOK') problems.push('currency')
  if (!findBankAccount(setup.bankAccount, setup.countryCode)) problems.push('bankAccount')
  return problems
}
