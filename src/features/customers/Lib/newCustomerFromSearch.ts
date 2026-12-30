import { isPhoneNumber, PHONE_MATCH_MIN_DIGITS, phoneDigits } from './phoneNumber'

/**
 * What a search that found nobody starts a new customer from. People look a
 * customer up by name or by the number on the phone's screen, so digits go in
 * the phone box and anything else in the name.
 */
export function newCustomerFromSearch(
  search: string
): { name: string } | { phone: string } | undefined {
  const typed = search.trim()
  if (!typed) return undefined
  return isPhoneNumber(typed) && phoneDigits(typed).length >= PHONE_MATCH_MIN_DIGITS
    ? { phone: typed }
    : { name: typed }
}
