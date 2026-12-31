import 'server-only'

import { getTranslations } from 'next-intl/server'
import { loadInspectionReminderSettings } from '@/features/inspection-reminders/Lib/settings'
import { customerReach, NOTICE_CUSTOMER_SELECT } from '@/features/messaging/Lib/tellCustomer.server'
import { resolveDocumentLocale } from '@/i18n/locale-from-request'
import { db } from '@/lib/db'
import { formatDateTime } from '@/lib/format'
import { vehicleName } from '@/lib/vehicle-name'
import { convertedWorkOrderId } from './convertedWorkOrder'

/**
 * What the customer is told once the workshop has answered their request:
 * the words to start from, in the workshop's language, and how they can be
 * reached. Read from the request and its job as they stand, so a job that was
 * moved first is told with its new time.
 */
export async function loadRequestAnswer(organizationId: string, requestId: string) {
  const request = await db.serviceRequest.findFirst({
    where: { id: requestId, organizationId },
    select: {
      id: true,
      status: true,
      preferredDate: true,
      adminNotes: true,
      vehicle: { select: { year: true, make: true, model: true } },
      customer: { select: NOTICE_CUSTOMER_SELECT },
    },
  })
  if (!request) throw new Error('Service request not found')
  if (request.status !== 'converted' && request.status !== 'dismissed') {
    throw new Error('This request has not been answered')
  }
  const accepted = request.status === 'converted'
  const jobId = accepted ? convertedWorkOrderId(request.adminNotes) : null

  const [settings, locale, send, job] = await Promise.all([
    loadInspectionReminderSettings(organizationId),
    resolveDocumentLocale(organizationId),
    // Booked from a reminder's link: the customer picked an exact time there,
    // and reads the channel the reminder came on.
    db.inspectionReminderSend.findFirst({
      where: { organizationId, bookedServiceRequestId: request.id },
      select: { channel: true },
    }),
    jobId
      ? db.serviceRecord.findFirst({
          where: { id: jobId, organizationId },
          select: { startDateTime: true, status: true },
        })
      : null,
  ])
  const t = await getTranslations({ locale, namespace: 'portal.notices' })

  const start = job && job.status !== 'cancelled' ? job.startDateTime : null
  const when = start
    ? formatDateTime(start, settings.dateFormat, settings.timeFormat, settings.timeZone, locale)
    : null
  const values = { workshop: settings.workshopName, vehicle: vehicleName(request.vehicle) }

  let words: string
  // A time only when the customer chose one. For everyone else the calendar
  // put the job in the first free hour, which nobody has agreed on yet.
  const named = accepted && when !== null && send !== null
  if (!accepted) words = t('declined', values)
  else if (!named) words = t('accepted', values)
  else if (request.preferredDate?.getTime() === start?.getTime()) {
    words = t('acceptedAt', { ...values, when })
  } else words = t('acceptedOther', { ...values, when })
  if (settings.phone) words = `${words} ${t('call', { phone: settings.phone })}`

  return {
    accepted,
    customer: request.customer,
    reach: await customerReach(organizationId, request.customer, send?.channel),
    subject: t('requestSubject', { workshop: settings.workshopName }),
    text: words,
    /** When the job is in the calendar, when the words leave that out. */
    calendarTime: accepted && !named ? (start?.toISOString() ?? null) : null,
  }
}
