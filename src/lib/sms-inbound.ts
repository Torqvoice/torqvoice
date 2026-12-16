import { db } from '@/lib/db'
import { notify } from '@/lib/notify'
import { getPhoneLookupVariants, normalizePortalPhone } from '@/lib/portal-phone'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'

/**
 * Received texts, whichever provider delivered them.
 *
 * Providers report the sender in international form, but a workshop types a
 * customer's number however it is used to (`5551234567`, `012 34 567`,
 * `+4712345678`). A text is matched on every shape the same number can take,
 * using the workshop's default country code, the way WhatsApp already is.
 */

async function defaultCountryCode(organizationId: string): Promise<string | null> {
  const setting = await db.appSetting.findUnique({
    where: {
      organizationId_key: {
        organizationId,
        key: SETTING_KEYS.WORKSHOP_DEFAULT_COUNTRY_CODE,
      },
    },
    select: { value: true },
  })
  return setting?.value ?? null
}

/**
 * The link that opens a received text's conversation on the Messages page.
 *
 * A customer's stays `/messages?customerId=…` (SMS is the page's default
 * channel): an open SmsConversation compares a new notification's link with
 * exactly that to know it should reload.
 */
export function smsThreadUrl(customerId: string | null | undefined, number: string): string {
  return customerId
    ? `/messages?customerId=${customerId}`
    : `/messages?channel=sms&contact=${encodeURIComponent(number)}`
}

/** Every spelling of the number a customer's phone may hold. */
function lookupVariants(e164: string, countryCode: string | null): string[] {
  // Also the international digits without `+`, which is how Vonage reported
  // senders before, so customers saved from those texts still match.
  return [...getPhoneLookupVariants(e164, countryCode), e164.replace(/^\+/, '')]
}

/**
 * The customer a sender belongs to. Exact spellings first; then the same
 * numbers with punctuation ignored, for phones typed as `(555) 123-4567` or
 * `+47 912 34 567`.
 */
async function customerForNumber(
  organizationId: string,
  e164: string,
  countryCode: string | null
): Promise<{ id: string; name: string } | null> {
  const variants = lookupVariants(e164, countryCode)
  const exact = await db.customer.findFirst({
    where: { organizationId, phone: { in: variants } },
    select: { id: true, name: true },
  })
  if (exact) return exact
  const digits = [...new Set(variants.map((v) => v.replace(/\D/g, '')).filter(Boolean))]
  const [loose] = await db.$queryRaw<{ id: string; name: string }[]>`
    SELECT "id", "name" FROM "public"."customers"
    WHERE "organizationId" = ${organizationId}
      AND "phone" IS NOT NULL
      AND regexp_replace("phone", '[^0-9]', '', 'g') = ANY(${digits}::text[])
    ORDER BY "createdAt" ASC
    LIMIT 1
  `
  return loose ?? null
}

export type InboundSms = {
  /** The sender in international form, with its `+`. */
  from: string
  to: string
  body: string
  providerMsgId?: string | null
}

/** Stores one received text, links it to a customer when we can, and tells the workshop. */
export async function recordInboundSms(organizationId: string, sms: InboundSms) {
  const countryCode = await defaultCountryCode(organizationId)
  // Stored in one form, so every text from the same number lands in one thread.
  const from = normalizePortalPhone(sms.from, countryCode) ?? sms.from.trim()

  const customer = await customerForNumber(organizationId, from, countryCode)

  // Texts this number sent before it was stored in one form (Vonage's came
  // without the `+`) join it, so one sender stays one thread.
  if (!customer && from.startsWith('+')) {
    await db.smsMessage.updateMany({
      where: { organizationId, customerId: null, direction: 'inbound', fromNumber: from.slice(1) },
      data: { fromNumber: from },
    })
  }

  const message = await db.smsMessage.create({
    data: {
      direction: 'inbound',
      fromNumber: from,
      toNumber: sms.to || '',
      body: sms.body,
      status: 'received',
      providerMsgId: sms.providerMsgId || undefined,
      organizationId,
      customerId: customer?.id,
    },
  })

  await notify({
    organizationId,
    type: 'sms_inbound',
    title: 'New SMS received',
    message: `${customer?.name ?? from}: ${sms.body.slice(0, 100)}`,
    entityType: 'sms_message',
    entityId: message.id,
    entityUrl: smsThreadUrl(customer?.id, from),
  })

  return { message, customer }
}

/**
 * Files texts already stored under a bare number against a customer.
 *
 * The inbox tells the workshop to add an unknown sender as a customer in order
 * to reply, so the texts that prompted it follow them rather than staying in a
 * second thread under the number.
 */
export async function claimSmsMessagesForCustomer(
  organizationId: string,
  customerId: string,
  phone: string | null | undefined
) {
  if (!phone?.trim()) return { claimed: 0 }

  const countryCode = await defaultCountryCode(organizationId)
  const normalized = normalizePortalPhone(phone, countryCode) ?? phone.trim()
  // Texts filed before numbers were stored in one form may lack the `+`.
  const variants = lookupVariants(normalized, countryCode)

  const { count } = await db.smsMessage.updateMany({
    where: {
      organizationId,
      customerId: null,
      OR: [
        { direction: 'inbound', fromNumber: { in: variants } },
        { direction: 'outbound', toNumber: { in: variants } },
      ],
    },
    data: { customerId },
  })
  return { claimed: count }
}
