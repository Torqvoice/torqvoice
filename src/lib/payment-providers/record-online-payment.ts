import { resolveWorkshopLocale } from '@/i18n/locale-from-request'
import { organizationTranslator } from '@/i18n/organization-translator'
import { publishEvent } from '@/lib/audit'
import { db } from '@/lib/db'
import { notify } from '@/lib/notify'
import { recordCustomer, serviceRecordHref } from '@/lib/service-record'
import { workshopCurrencySettings, workshopMoneyFormatter } from '@/lib/workshop-currency'
import { recordVendorPayment, type VendorPaymentInput } from './record-payment'

/**
 * Books a payment a customer made online, and tells the workshop about it.
 *
 * Both reports of such a payment, the vendor's webhook and the customer's
 * browser coming back to the invoice, end here. Whichever writes the row does
 * the telling, so the workshop hears of a payment once, also when the
 * customer closed the tab before coming back.
 *
 * Only for money taken online. A payment pulled from a ledger is booked with
 * recordVendorPayment itself: told from here, it would go back to the ledger
 * it came from.
 */
export async function recordOnlinePayment(
  organizationId: string,
  payment: VendorPaymentInput
): Promise<{ id: string; created: boolean }> {
  const recorded = await recordVendorPayment(payment)
  if (recorded.created) {
    // Paid, the invoice stays as it is now. Lazy, as the invoice code reads
    // the payment providers.
    await import('@/features/invoices/Lib/issueInvoice')
      .then(({ issueInvoice }) => issueInvoice(payment.serviceRecordId, organizationId, 'paid'))
      .catch(logFailure)
    // The money is on the books by now. Failing the report over the telling
    // would only make the vendor send it again.
    await tellWorkshop(organizationId, recorded.id, payment).catch(logFailure)
  }
  return recorded
}

function logFailure(err: unknown): void {
  console.error('[payments] could not tell the workshop of an online payment:', err)
}

async function tellWorkshop(
  organizationId: string,
  paymentId: string,
  { serviceRecordId, amount, method }: VendorPaymentInput
): Promise<void> {
  const record = await db.serviceRecord.findFirst({
    where: { id: serviceRecordId, organizationId },
    select: {
      id: true,
      vehicleId: true,
      invoiceNumber: true,
      title: true,
      customer: { select: { name: true } },
      vehicle: { select: { id: true, customer: { select: { name: true } } } },
    },
  })
  if (!record) return
  const ref = record.invoiceNumber || record.title || record.id

  // The event a payment taken at the desk gives (createPayment), for the
  // accounting connectors and the workshop's own webhooks.
  const publish = async () => {
    const { currencyCode } = await workshopCurrencySettings(organizationId)
    await publishEvent(
      { userId: null, organizationId },
      {
        action: 'payment.create',
        entity: 'Payment',
        entityId: paymentId,
        details: { key: 'payment_create', params: { amount, currency: currencyCode, ref } },
        metadata: { paymentId, serviceRecordId, amount, method },
      }
    )
  }

  const ringBell = async () => {
    const [t, money] = await Promise.all([
      resolveWorkshopLocale(organizationId).then((locale) =>
        organizationTranslator(organizationId, 'notifications', locale)
      ),
      workshopMoneyFormatter(organizationId),
    ])
    await notify({
      organizationId,
      type: 'invoice_payment',
      title: t('invoicePayment.title'),
      message: t('invoicePayment.message', {
        customer: recordCustomer(record)?.name || t('invoicePayment.unnamedCustomer'),
        amount: money(amount),
        ref,
      }),
      entityType: 'invoice',
      entityId: record.id,
      entityUrl: serviceRecordHref(record),
    })
  }

  // Each on its own: one that fails must not silence the other.
  await Promise.all([publish().catch(logFailure), ringBell().catch(logFailure)])
}
