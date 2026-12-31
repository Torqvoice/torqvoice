/**
 * Phone normalization for the customer portal SMS sign-in flow.
 *
 * The portal accepts phone numbers from non-technical customers who don't
 * always include a country code, and existing customer records in the
 * database may also be stored without one. We normalize on read instead of
 * forcing data migration: given a workshop's default country code, we
 * derive an E.164 form for sending the SMS, and a small set of variants
 * to use when looking up the matching `Customer` row.
 *
 * No external library — pure string manipulation.
 */

/** Strip whitespace, dashes, parentheses, dots from a phone string. */
function stripPunctuation(input: string): string {
  return input.replace(/[\s\-().]/g, '')
}

/**
 * Normalize a workshop default country code to the canonical "+XX" form.
 * Accepts any of these reasonable inputs:
 *
 *   "+47"   → "+47"
 *   "47"    → "+47"
 *   "0047"  → "+47"   (00 is the international dialing prefix, same as +)
 *   " +47 " → "+47"
 *   "+1"    → "+1"
 *   "+371"  → "+371"  (Latvia, 3-digit code)
 *
 * Returns null when the input is empty, all-junk, the wrong shape, or
 * outside the 1–3 digit range that real ITU E.164 country codes use.
 */
export function normalizeCountryCode(input: string | null | undefined): string | null {
  if (!input) return null
  const stripped = stripPunctuation(input)
  if (!stripped) return null

  // 00 international prefix is equivalent to +
  let withPlus: string
  if (stripped.startsWith('+')) {
    withPlus = stripped
  } else if (stripped.startsWith('00')) {
    withPlus = `+${stripped.slice(2)}`
  } else {
    withPlus = `+${stripped}`
  }

  // Real country codes are 1–3 digits and never start with 0.
  if (!/^\+[1-9]\d{0,2}$/.test(withPlus)) return null
  return withPlus
}

/**
 * Country codes where a number may begin with a 0 that belongs to it and is
 * dialled from abroad too: Italy (with the Vatican), San Marino, Côte
 * d'Ivoire, Burkina Faso, Benin, Congo and Tajikistan. Everywhere else a
 * leading 0 is only dialled at home.
 */
const ZERO_BELONGS = new Set(['+39', '+378', '+225', '+226', '+229', '+242', '+992'])

/**
 * Normalize a phone string into an E.164 number using the workshop's
 * default country code as a fallback when the input has no `+` prefix.
 *
 * Returns null when the result still wouldn't be valid E.164.
 *
 *   normalizePortalPhone('+47 123 45 678', '+47') → '+4712345678'
 *   normalizePortalPhone('012 34 56 78',   '+47') → '+4712345678'
 *   normalizePortalPhone('12345678',       '+47') → '+4712345678'
 *   normalizePortalPhone('12345678',       null)  → null
 *   normalizePortalPhone('004712345678',   null)  → '+4712345678'
 *   normalizePortalPhone('+44 (0)7700 900123', null) → '+447700900123'
 *   normalizePortalPhone('1-555-123-4567', '+1')  → '+15551234567'
 *   normalizePortalPhone('01 02 03 04 05', '+225') → '+2250102030405'
 */
export function normalizePortalPhone(
  input: string,
  defaultCountryCode: string | null
): string | null {
  let stripped = stripPunctuation(input)
  // `+44 (0)7700 900123`: the 0 in brackets is the one to leave out when the
  // country code is dialled, and here the code is written.
  if (/^(\+|00\d)/.test(stripped)) stripped = stripPunctuation(input.replace(/\(\s*0\s*\)/, ''))
  if (!stripped) return null

  let e164: string
  if (stripped.startsWith('+')) {
    e164 = stripped
  } else if (/^00\d/.test(stripped)) {
    // 00 is the international prefix people dial instead of +, and it is what
    // a phone hands back when a number was saved from a call abroad. No
    // national number begins with it, so reading it as + is unambiguous.
    e164 = `+${stripped.slice(2)}`
  } else {
    const cc = normalizeCountryCode(defaultCountryCode)
    if (!cc) return null
    // Strip the leading 0 (DE/FR/GB/etc. trunk prefix) before appending the
    // country code, unless it is part of the number.
    const local = ZERO_BELONGS.has(cc) ? stripped : stripped.replace(/^0+/, '')
    if (!local) return null
    e164 = `${cc}${local}`
  }

  // North American numbers are dialled with a 1 in front at home, and that 1
  // is also the country code. No area code begins with 1, so a second one is
  // the first written twice.
  if (/^\+11\d{10}$/.test(e164)) e164 = `+${e164.slice(2)}`

  if (!/^\+[1-9]\d{6,14}$/.test(e164)) return null
  return e164
}

/**
 * What a customer may mean by the number they sign in with, likeliest first.
 *
 * The sign-in form puts the workshop's country code in front of what was
 * typed, so a number typed the way it is dialled at home arrives as
 * `+4901711234567`. The 0 is left out first, unless it belongs to the number
 * there; the number as it came is tried too, for a customer saved that way.
 * A country code written twice is tried without the second one, last.
 */
export function portalPhoneCandidates(input: string, defaultCountryCode: string | null): string[] {
  const e164 = normalizePortalPhone(input, defaultCountryCode)
  if (!e164) return []
  const cc = normalizeCountryCode(defaultCountryCode)
  if (!cc) return [e164]
  // The country code typed into a field that already has it in front:
  // `+47 47 91 23 45 67`. A number may begin with the same digits, so it is
  // read as it came first.
  if (e164.startsWith(`${cc}${cc.slice(1)}`)) {
    const once = normalizePortalPhone(`+${e164.slice(cc.length)}`, cc)
    return once ? [e164, once] : [e164]
  }
  if (ZERO_BELONGS.has(cc) || !e164.startsWith(`${cc}0`)) return [e164]
  const withoutTrunk = normalizePortalPhone(e164.slice(cc.length), cc)
  return withoutTrunk ? [withoutTrunk, e164] : [e164]
}

/**
 * Build the array of strings to try matching against `customer.phone`.
 *
 * Customer phone numbers in the database may have been entered before
 * E.164 normalization existed, so they could be in any of these forms:
 *   - "+4712345678" (E.164)
 *   - "12345678"    (local digits, no trunk prefix)
 *   - "012345678"   (local digits, with trunk prefix)
 * We return all plausible variants given a normalized E.164 input plus
 * the workshop's default country code.
 */
export function getPhoneLookupVariants(e164: string, defaultCountryCode: string | null): string[] {
  const variants = new Set<string>()
  variants.add(e164)

  // The same number written the way it is dialled from abroad.
  variants.add(`00${e164.slice(1)}`)

  const cc = normalizeCountryCode(defaultCountryCode)
  if (cc && e164.startsWith(cc)) {
    const local = e164.slice(cc.length)
    if (local) {
      variants.add(local)
      variants.add(`0${local}`)
    }
  }

  return Array.from(variants)
}
