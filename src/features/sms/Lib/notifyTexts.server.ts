import 'server-only'
import { statusMessageKeys } from '@/features/vehicles/Components/service-detail/types'
import { resolveDocumentLocale } from '@/i18n/locale-from-request'

/** What the "Notify customer" dialog writes besides the SMS templates. */
export interface NotifyTexts {
  /** The mail subject for a status set from the work order list, by stored status. */
  statusChangeSubjects: Record<string, string>
  /** The mail subjects on a work order: any update, and a payment. */
  statusSubject: string
  paymentSubject: string
  /** The message for a workshop's own status that has none written. */
  customStatusMessage: string
}

/**
 * These reach the customer, so they are in the workshop's language, next to
 * the message smsTemplateDefaults gives. Written in the dialog they were in
 * the language of whoever had it open. Read raw for the same reason as there:
 * the message holds `{customer_name}` and friends, filled in by the dialog.
 */
export async function notifyTexts(organizationId: string): Promise<NotifyTexts> {
  const locale = await resolveDocumentLocale(organizationId)
  const [service, workOrders] = await Promise.all([
    import(`../../../../messages/${locale}/service.json`).then((m) => m.default),
    import(`../../../../messages/${locale}/workOrders.json`).then((m) => m.default),
  ])
  const labels: Record<string, string> = service.basicInfo.statusOptions
  return {
    statusChangeSubjects: Object.fromEntries(
      Object.entries(statusMessageKeys).map(([status, key]) => [
        status,
        String(workOrders.list.emailSubject).replace('{status}', labels[key]),
      ])
    ),
    statusSubject: service.invoice.statusEmailSubject,
    paymentSubject: service.invoice.emailSubject,
    customStatusMessage: service.customStatus.defaultMessage,
  }
}
