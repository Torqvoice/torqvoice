/**
 * Business identifiers an e-invoice carries, checked the way the network
 * checks them.
 *
 * Each check is the official one: the formats come from the Peppol BIS
 * Billing 3.0 rules (PEPPOL-COMMON-R041 Norway, R049 Sweden, R043 Belgium,
 * R054 Netherlands, and the Danish CVR rule), the scheme numbers from the
 * Peppol EAS code list (docs.peppol.eu/poacc/billing/3.0/codelist/eas/). A
 * country not listed here gets no automatic Peppol address: guessing one
 * would send invoices to whoever owns the guess.
 */

/** A Peppol participant: the EAS scheme and the identifier within it. */
export interface PeppolId {
  scheme: string
  value: string
}

interface OrgNumberScheme {
  scheme: string
  /** The identifier as the network writes it, or null when it is not one. */
  normalize: (input: string) => string | null
}

const digitsOnly = (input: string) => input.replace(/[\s.\-]/g, '')

/** Mod 11 with weights 2..7 from the right, as rule PEPPOL-COMMON-R041 computes it. */
export function mod11(value: string): boolean {
  if (!/^\d+$/.test(value) || Number(value) <= 0) return false
  const body = value.slice(0, -1)
  let sum = 0
  for (let i = 0; i < body.length; i++) {
    const digit = Number(body[body.length - 1 - i])
    sum += digit * ((i % 6) + 2)
  }
  return (11 - (sum % 11)) % 11 === Number(value.at(-1))
}

/** Luhn over the first nine digits, as u:checkSEOrgnr in the Peppol rules. */
function luhn(value: string): boolean {
  let sum = 0
  for (let i = 0; i < value.length; i++) {
    let digit = Number(value[value.length - 1 - i])
    if (i % 2 === 1) {
      digit *= 2
      if (digit > 9) digit -= 9
    }
    sum += digit
  }
  return sum % 10 === 0
}

const ORG_NUMBER_SCHEMES: Record<string, OrgNumberScheme> = {
  // Organisasjonsnummer (0192): nine digits, mod 11.
  NO: {
    scheme: '0192',
    normalize: (input) => {
      const value = digitsOnly(input).replace(/^NO/i, '').replace(/MVA$/i, '')
      return /^\d{9}$/.test(value) && mod11(value) ? value : null
    },
  },
  // Organisationsnummer (0007): ten digits, Luhn.
  SE: {
    scheme: '0007',
    normalize: (input) => {
      const value = digitsOnly(input).replace(/^SE/i, '').slice(0, 10)
      return /^\d{10}$/.test(value) && luhn(value) ? value : null
    },
  },
  // CVR (0184): eight digits; the network writes it as DK + digits.
  DK: {
    scheme: '0184',
    normalize: (input) => {
      const value = digitsOnly(input).replace(/^DK/i, '')
      return /^\d{8}$/.test(value) ? `DK${value}` : null
    },
  },
  // Ondernemingsnummer (0208): ten digits, mod 97.
  BE: {
    scheme: '0208',
    normalize: (input) => {
      const value = digitsOnly(input).replace(/^BE/i, '')
      if (!/^\d{10}$/.test(value)) return null
      return 97 - (Number(value.slice(0, 8)) % 97) === Number(value.slice(8)) ? value : null
    },
  },
  // KvK (0106): eight digits.
  NL: {
    scheme: '0106',
    normalize: (input) => {
      const value = digitsOnly(input)
      return /^\d{8}$/.test(value) ? value : null
    },
  },
}

/** Countries whose business register number Torqvoice can turn into a Peppol address. */
export const PEPPOL_COUNTRIES = Object.keys(ORG_NUMBER_SCHEMES)

/**
 * The Peppol address of a business from its organisation number and
 * country, or null when the number is not a valid one there or the country
 * is not one we know the scheme for.
 */
export function peppolIdFor(
  countryCode: string | null | undefined,
  orgNumber: string | null | undefined
): PeppolId | null {
  if (!countryCode || !orgNumber) return null
  const scheme = ORG_NUMBER_SCHEMES[countryCode.toUpperCase()]
  if (!scheme) return null
  const value = scheme.normalize(orgNumber)
  return value ? { scheme: scheme.scheme, value } : null
}

export function formatPeppolId(id: PeppolId): string {
  return `${id.scheme}:${id.value}`
}

export function parsePeppolId(text: string | null | undefined): PeppolId | null {
  const match = /^(\d{4}):(.+)$/.exec(text?.trim() ?? '')
  return match ? { scheme: match[1], value: match[2] } : null
}

/**
 * The seller's VAT number as an e-invoice states it. Norway's is the
 * organisation number between NO and MVA (rule NO-R-001); elsewhere it is
 * the number the workshop typed, which already carries its country prefix.
 */
export function sellerVatNumber(
  countryCode: string,
  orgNumber: string,
  typedVatNumber?: string | null
): string | null {
  if (countryCode.toUpperCase() === 'NO') {
    const id = peppolIdFor('NO', orgNumber)
    return id ? `NO${id.value}MVA` : null
  }
  const typed = typedVatNumber?.replace(/\s/g, '').toUpperCase()
  return typed && /^[A-Z]{2}[0-9A-Z]{2,13}$/.test(typed) ? typed : null
}

export interface BankAccount {
  /** IBAN or national account number, as the e-invoice carries it: no spaces, no dots. */
  id: string
  kind: 'iban' | 'bban'
}

function ibanValid(iban: string): boolean {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban)) return false
  const moved = iban.slice(4) + iban.slice(0, 4)
  const digits = moved.replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55))
  let rest = 0
  for (const d of digits) rest = (rest * 10 + Number(d)) % 97
  return rest === 1
}

/** A Norwegian account number: eleven digits, the last a mod 11 check over weights 5,4,3,2,7,6,5,4,3,2. */
function norwegianAccountValid(value: string): boolean {
  if (!/^\d{11}$/.test(value)) return false
  const weights = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2]
  const sum = weights.reduce((s, w, i) => s + w * Number(value[i]), 0)
  const check = 11 - (sum % 11)
  if (check === 10) return false
  return (check === 11 ? 0 : check) === Number(value[10])
}

/**
 * The workshop's bank account as the e-invoice can state it: an IBAN, or for
 * a Norwegian workshop its national account number (the Norway guide allows
 * BBAN). Null when it is neither.
 */
export function parseBankAccount(
  input: string | null | undefined,
  countryCode: string
): BankAccount | null {
  const compact = (input ?? '').replace(/[\s.\-]/g, '').toUpperCase()
  if (!compact) return null
  if (ibanValid(compact)) return { id: compact, kind: 'iban' }
  if (countryCode.toUpperCase() === 'NO' && norwegianAccountValid(compact)) {
    return { id: compact, kind: 'bban' }
  }
  return null
}

/**
 * The account and BIC in the workshop's bank details as typed in Settings,
 * Payment: free text, often several lines ("DNB 1503.00.00169", "IBAN NO93
 * …", "BIC DNBANOKK"). An IBAN is preferred when both are there; a BIC is
 * only read where the text labels it, so an eight-letter word is never taken
 * for one.
 */
export function findBankAccount(
  text: string | null | undefined,
  countryCode: string
): { account: BankAccount; bic: string | null } | null {
  const upper = (text ?? '').toUpperCase()
  let account: BankAccount | null = null
  // A match may run on into the next word ("NO93 8601 1117 947 GARAGE"), so
  // its groups are tried from the longest run down until one is an IBAN.
  search: for (const match of upper.matchAll(/\b[A-Z]{2}\d{2}(?:[ .-]?[A-Z0-9]{1,4}){2,8}\b/g)) {
    const groups = match[0].split(/[ .-]/)
    for (let n = groups.length; n >= 1; n--) {
      account = parseBankAccount(groups.slice(0, n).join(''), countryCode)
      if (account?.kind === 'iban') break search
    }
    account = null
  }
  if (!account) {
    for (const match of upper.matchAll(/\b\d{4}[ .]?\d{2}[ .]?\d{5}\b/g)) {
      account = parseBankAccount(match[0], countryCode)
      if (account) break
    }
  }
  if (!account) account = parseBankAccount(upper, countryCode)
  if (!account) return null
  const bic =
    /\b(?:BIC|SWIFT)\b[\s:/-]*(?:CODE)?[\s:/-]*([A-Z]{4}[A-Z]{2}[A-Z0-9]{2}(?:[A-Z0-9]{3})?)\b/.exec(
      upper
    )
  return { account, bic: bic ? bic[1] : null }
}

export function bicValid(bic: string | null | undefined): boolean {
  return /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(
    (bic ?? '').replace(/\s/g, '').toUpperCase()
  )
}
