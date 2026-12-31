import 'server-only'

import { sendTemplatedMail } from '@/features/email/Lib/sendTemplatedMail'
import { deliverSms } from '@/features/sms/Lib/deliverSms.server'
import { db } from '@/lib/db'
import { orgMailIsSetUp } from '@/lib/email'
import { getFeatures } from '@/lib/features'
import { getOrgSmsProvider, normalizeOrgPhone } from '@/lib/sms'

/**
 * Telling a customer that the workshop has answered them, where they will
 * see it: by email, or by text to a customer without an email address or
 * from a workshop that has no email set up. Email first because a text
 * costs the workshop money.
 */

export type TellChannel = 'email' | 'sms'

export interface CustomerReach {
  channel: TellChannel
  to: string
}

/**
 * How this customer can be told something right now, or null when they
 * cannot be: nothing to reach them on, or nothing set up to send with. The
 * screens ask before they promise anything. `prefer` is the channel the
 * customer has already been using with the workshop.
 */
export async function customerReach(
  organizationId: string,
  customer: { email: string | null; phone: string | null },
  prefer?: string | null
): Promise<CustomerReach | null> {
  const email = customer.email?.trim()
  const phone = customer.phone?.trim()
  const byEmail = async (): Promise<CustomerReach | null> =>
    email && (await orgMailIsSetUp(organizationId)) ? { channel: 'email', to: email } : null
  const bySms = async (): Promise<CustomerReach | null> => {
    if (!phone || !(await getFeatures(organizationId)).sms) return null
    if (!(await getOrgSmsProvider(organizationId))) return null
    const to = await normalizeOrgPhone(organizationId, phone)
    return to ? { channel: 'sms', to } : null
  }
  return prefer === 'sms' ? (await bySms()) || byEmail() : (await byEmail()) || bySms()
}

export interface CustomerNotice {
  customerId: string
  customerName: string
  subject: string
  body: string
  /** What the message is about, for the record kept of it. */
  relatedEntityType: string
  relatedEntityId: string
}

/** Sends one notice the way `customerReach` found. Throws when it could not be sent. */
export async function tellCustomer(
  organizationId: string,
  reach: CustomerReach,
  notice: CustomerNotice
): Promise<void> {
  if (reach.channel === 'sms') {
    await deliverSms(organizationId, {
      to: reach.to,
      body: notice.body,
      customerId: notice.customerId,
      relatedEntityType: notice.relatedEntityType,
      relatedEntityId: notice.relatedEntityId,
    })
    return
  }
  await sendTemplatedMail(organizationId, {
    kind: 'message',
    to: reach.to,
    subject: notice.subject,
    context: { message: notice.body, customerName: notice.customerName },
    // Not listed in the inbox until the customer answers the mail.
    thread: {
      customerId: notice.customerId,
      kind: 'document',
      relatedEntityType: notice.relatedEntityType,
      relatedEntityId: notice.relatedEntityId,
    },
  })
}

/** The columns `customerReach` and a notice need of a customer. */
export const NOTICE_CUSTOMER_SELECT = {
  id: true,
  name: true,
  email: true,
  phone: true,
} as const

/** A customer who has not read the last answer is not told about the next one for this long. */
const QUIET_HOURS = 12

/**
 * Whether the customer was told recently that an answer waits in the portal
 * and has not opened it since: a workshop that writes three lines after each
 * other sends one notice, not three.
 */
export async function answerAlreadyWaits(
  organizationId: string,
  customerId: string,
  now: Date = new Date()
): Promise<boolean> {
  const waiting = await db.portalMessage.count({
    where: {
      organizationId,
      customerId,
      direction: 'outbound',
      readAt: null,
      createdAt: { gte: new Date(now.getTime() - QUIET_HOURS * 3_600_000) },
    },
  })
  return waiting > 0
}
