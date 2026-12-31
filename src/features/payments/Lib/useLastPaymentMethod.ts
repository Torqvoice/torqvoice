import { useCallback, useEffect, useState } from 'react'

const KEY = 'torqvoice:last-payment-method'
const METHODS = new Set(['cash', 'card', 'transfer', 'other'])

/**
 * How the customer paid, starting from how the last one did.
 *
 * The form always started on "Other", so a workshop where everybody pays by
 * card had to change it every time, and a payment taken in a hurry was filed
 * as "Other". It is remembered on the device, since the counter's screen and
 * the office's often take different kinds of payment.
 */
export function useLastPaymentMethod() {
  const [method, setMethod] = useState('other')

  // Read once the page is up: the server does not know what this device used.
  useEffect(() => {
    try {
      const last = localStorage.getItem(KEY)
      if (last && METHODS.has(last)) setMethod(last)
    } catch {
      // Storage can be blocked; the form then starts on "Other" as before.
    }
  }, [])

  /** Called once a payment went through, with the method it was filed under. */
  const remember = useCallback((used: string) => {
    try {
      localStorage.setItem(KEY, used)
    } catch {
      // Not remembered, and nothing else depends on it.
    }
  }, [])

  return { method, setMethod, remember }
}
