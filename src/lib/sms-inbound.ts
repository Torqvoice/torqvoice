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

/** The link that opens a received text's conversation on the Messages page. */
export function smsThreadUrl(customerId: string | null | undefined, number: string): string {
  return customerId
    ? `/messages?channel=sms&customerId=${encodeURIComponent(customerId)}`
    : `/messages?channel=sms&contact=${encodeURIComponent(number)}`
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

  const customer = await db.customer.findFirst({
    where: { organizationId, phone: { in: getPhoneLookupVariants(from, countryCode) } },
    select: { id: true, name: true },
  })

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
  const variants = [
    ...getPhoneLookupVariants(normalized, countryCode),
    normalized.replace(/^\+/, ''),
  ]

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
