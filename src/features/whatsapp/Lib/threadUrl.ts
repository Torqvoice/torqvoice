/**
 * The link that opens a received WhatsApp message's conversation.
 *
 * The open conversation compares a new notification's link with exactly this
 * to know the message belongs to it, so both sides build it here.
 */
export function whatsappThreadUrl(customerId: string | null | undefined, number: string): string {
  return customerId
    ? `/messages?tab=whatsapp&customerId=${customerId}`
    : `/messages?tab=whatsapp&contact=${encodeURIComponent(number)}`
}
