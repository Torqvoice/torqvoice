import { db } from '@/lib/db'
import { sameEmail } from '@/lib/email-address'
import { getPhoneLookupVariants, normalizePortalPhone } from '@/lib/portal-phone'

/**
 * Finding a workshop's customer from an email address or a phone number.
 *
 * A workshop types both however it is used to (`Kari@Example.com`,
 * `(555) 123-4567`, `+47 912 34 567`), and a customer or a provider writes
 * them in one form. Everything here is scoped to one workshop.
 */

export type FoundCustomer = { id: string; name: string }

/** Every spelling of the number a customer's phone may hold. */
export function customerPhoneVariants(e164: string, countryCode: string | null): string[] {
  // Also the international digits without `+`, which is how Vonage reported
  // senders before, so customers saved from those texts still match.
  return [...getPhoneLookupVariants(e164, countryCode), e164.replace(/^\+/, '')]
}

/** The customer whose phone is exactly one of these spellings. */
function customerSpelled(organizationId: string, variants: string[]) {
  return db.customer.findFirst({
    where: { organizationId, phone: { in: variants } },
    select: { id: true, name: true },
  })
}

/**
 * Customers whose phone has the same digits, whatever is typed between them,
 * oldest first. A `(0)` is not a digit of the number: `+44 (0)7700 900123`.
 *
 * The same digits are not yet the same number. `+47 912 34 567` has those of
 * the American 479-123-4567, so the callers compare what comes back.
 */
function customersWithDigits(organizationId: string, variants: string[]) {
  const digits = [...new Set(variants.map((v) => v.replace(/\D/g, '')).filter(Boolean))]
  return db.$queryRaw<{ id: string; name: string; phone: string }[]>`
    SELECT "id", "name", "phone" FROM "public"."customers"
    WHERE "organizationId" = ${organizationId}
      AND "phone" IS NOT NULL
      AND regexp_replace(regexp_replace("phone", '[(][[:space:]]*0[[:space:]]*[)]', ''), '[^0-9]', '', 'g') = ANY(${digits}::text[])
    ORDER BY "createdAt" ASC
  `
}

/** Whether a stored phone, read with the workshop's country code, is this number. */
function isNumber(stored: string, e164: string, countryCode: string | null): boolean {
  return normalizePortalPhone(stored.replace(/[^\d+()]/g, ''), countryCode) === e164
}

/**
 * The customer a sender belongs to, for filing a message. Exact spellings
 * first; then the same numbers with punctuation ignored, for phones typed as
 * `(555) 123-4567` or `+47 912 34 567`.
 */
export async function customerForNumber(
  organizationId: string,
  e164: string,
  countryCode: string | null
): Promise<FoundCustomer | null> {
  const variants = customerPhoneVariants(e164, countryCode)
  const exact = await customerSpelled(organizationId, variants)
  if (exact) return exact

  const loose = await customersWithDigits(organizationId, variants)
  const found =
    loose.find((c) => isNumber(c.phone, e164, countryCode)) ??
    // Typed without its `+`, so it may be read either way. One that names its
    // country and is another number is another person.
    loose.find((c) => !/^\D*(\+|00)/.test(c.phone))
  return found ? { id: found.id, name: found.name } : null
}

/**
 * The customer who signs in to the portal with one of these numbers, and the
 * number it was. Stricter than filing a message: a stored phone counts only
 * when it is that number for certain, since the answer opens an account.
 */
export async function portalCustomerForPhone(
  organizationId: string,
  numbers: string[],
  countryCode: string | null
): Promise<(FoundCustomer & { phone: string }) | null> {
  for (const phone of numbers) {
    const exact = await customerSpelled(organizationId, getPhoneLookupVariants(phone, countryCode))
    if (exact) return { ...exact, phone }

    const loose = await customersWithDigits(
      organizationId,
      customerPhoneVariants(phone, countryCode)
    )
    const found = loose.find((c) => isNumber(c.phone, phone, countryCode))
    if (found) return { id: found.id, name: found.name, phone }
  }
  return null
}

/**
 * The customer who signs in to the portal with this address, already
 * lower-cased. One saved exactly so comes first, then one saved with capitals.
 */
export async function portalCustomerForEmail(
  organizationId: string,
  email: string
): Promise<FoundCustomer | null> {
  const select = { id: true, name: true } as const
  return (
    (await db.customer.findFirst({ where: { email, organizationId }, select })) ??
    (await db.customer.findFirst({
      where: { email: sameEmail(email), organizationId },
      orderBy: { createdAt: 'asc' },
      select,
    }))
  )
}
