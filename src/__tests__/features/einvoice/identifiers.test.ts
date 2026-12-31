/**
 * The numbers an e-invoice is refused over: organisation numbers as the
 * Peppol rules check them, the VAT number a Norwegian invoice must carry,
 * and the bank account read out of the workshop's free-text bank details.
 */
import { describe, expect, it } from 'vitest'
import {
  findBankAccount,
  formatPeppolId,
  peppolIdFor,
  sellerVatNumber,
} from '@/features/einvoice/Lib/identifiers'
import { readEInvoiceSetup, setupProblems } from '@/features/einvoice/Lib/setup'

describe('organisation numbers', () => {
  it('turns a valid Norwegian number, typed with spaces, into its Peppol address', () => {
    const id = peppolIdFor('NO', '910 079 190')
    expect(id && formatPeppolId(id)).toBe('0192:910079190')
  })

  it('refuses a Norwegian number whose check digit is wrong (PEPPOL-COMMON-R041)', () => {
    expect(peppolIdFor('NO', '910079191')).toBeNull()
    expect(peppolIdFor('NO', '12345678')).toBeNull()
  })

  it('reads the org number out of a VAT number typed as NO…MVA', () => {
    expect(peppolIdFor('no', 'NO 910 079 190 MVA')?.value).toBe('910079190')
  })

  it('checks Swedish (Luhn), Belgian (mod 97), Danish and Dutch numbers by their own rules', () => {
    expect(peppolIdFor('SE', '556036-0793')?.scheme).toBe('0007')
    expect(peppolIdFor('SE', '5560360794')).toBeNull()
    expect(peppolIdFor('BE', '0400000086')).toEqual({ scheme: '0208', value: '0400000086' })
    expect(peppolIdFor('BE', '0400000087')).toBeNull()
    expect(peppolIdFor('DK', '12345678')).toEqual({ scheme: '0184', value: 'DK12345678' })
    expect(peppolIdFor('NL', '12345678')?.scheme).toBe('0106')
  })

  it('gives no address for a country whose scheme it does not know, rather than guessing', () => {
    expect(peppolIdFor('DE', '123456789')).toBeNull()
  })
})

describe('the seller VAT number', () => {
  it('is NO + org number + MVA in Norway (NO-R-001)', () => {
    expect(sellerVatNumber('NO', '910079190')).toBe('NO910079190MVA')
  })

  it('is the typed one elsewhere, with its country prefix', () => {
    expect(sellerVatNumber('BE', '0400000086', 'be 0400.000.086'.replace(/\./g, ''))).toBe(
      'BE0400000086'
    )
    expect(sellerVatNumber('BE', '0400000086', '0400000086')).toBeNull()
  })
})

describe('the bank account in Settings, Payment', () => {
  it('finds a Norwegian account number written with dots among other text', () => {
    expect(findBankAccount('DNB\n1503.00.00169', 'NO')).toEqual({
      account: { id: '15030000169', kind: 'bban' },
      bic: null,
    })
  })

  it('prefers an IBAN, and reads the BIC only where it is labelled', () => {
    expect(
      findBankAccount('Konto 1503.00.00169\nIBAN: NO93 8601 1117 947\nBIC: DNBANOKK', 'NO')
    ).toEqual({
      account: { id: 'NO9386011117947', kind: 'iban' },
      bic: 'DNBANOKK',
    })
    expect(findBankAccount('NO93 8601 1117 947 GARAGEAS', 'NO')?.bic).toBeNull()
  })

  it('finds nothing in an account number with a wrong check digit', () => {
    expect(findBankAccount('1503.00.00160', 'NO')).toBeNull()
  })
})

describe('what is missing before the first e-invoice', () => {
  const norwegian = {
    'workshop.countryCode': 'NO',
    'invoice.orgNumber': '910079190',
    'invoice.bankAccount': '1503.00.00169',
    'workshop.currencyCode': 'NOK',
  }

  it('is nothing for a Norwegian VAT-registered workshop with its number and account', () => {
    expect(setupProblems(readEInvoiceSetup(norwegian))).toEqual([])
  })

  it('never takes the phone prefix (+47) for the country; the holiday calendar country counts', () => {
    const fromPhone = readEInvoiceSetup({
      ...norwegian,
      'workshop.countryCode': '',
      'workshop.defaultCountryCode': '+47',
    })
    expect(fromPhone.countryCode).toBeNull()
    expect(setupProblems(fromPhone)).toEqual(['sellerCountry'])
    const fromHolidays = readEInvoiceSetup({
      ...norwegian,
      'workshop.countryCode': '',
      'holidays.country': 'NO',
    })
    expect(fromHolidays.countryCode).toBe('NO')
  })

  it('names a bad org number, a split tax, a foreign currency and a missing account', () => {
    expect(
      setupProblems(
        readEInvoiceSetup({
          ...norwegian,
          'invoice.orgNumber': '910079191',
          'workshop.taxMode': 'split',
          'workshop.currencyCode': 'EUR',
          'invoice.bankAccount': 'ask us',
        })
      )
    ).toEqual(['sellerOrgNumber', 'splitTax', 'currency', 'bankAccount'])
  })

  it('does not mention a split that is only kept while tax is off', () => {
    const setup = readEInvoiceSetup({
      ...norwegian,
      'workshop.taxEnabled': 'false',
      'workshop.taxMode': 'split',
    })
    expect(setupProblems(setup)).not.toContain('splitTax')
  })
})
