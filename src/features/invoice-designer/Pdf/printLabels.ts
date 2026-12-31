/**
 * The translated strings a printed or shared document uses, resolved once for
 * a customer's locale, with the same marine and tax-label adjustments the PDF
 * routes have always applied.
 */

import { locales } from '@/i18n/config'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'
import { bilingualLabels } from '../Lib/bilingualLabels'
import { invoiceLabels } from '../Lib/invoiceLabels'
import { withOrgNumberLabel, withVatNumberLabel } from '../Lib/labelOverrides'
import { isMarineWorkshop, type PdfMessages, withMarineDocumentLabels } from '../Lib/marineLabels'
import { withWorkOrderLabels } from '../Lib/workOrderLabels'

/**
 * Which document's wording wins where the invoice and the quote differ. A
 * work order takes the invoice's vocabulary and lays its own on top.
 */
export type PrintDocumentType = 'invoice' | 'quote' | 'work_order'

async function loadPdfMessages(locale: string): Promise<PdfMessages> {
  try {
    return (await import(`../../../../messages/${locale}/pdf.json`)).default
  } catch {
    return (await import(`../../../../messages/en/pdf.json`)).default
  }
}

/**
 * The labels a document prints, in the customer's language and, when the
 * workshop prints its documents in two languages, the second one beside it
 * (Settings, Localization).
 */
export async function loadPrintLabels(
  locale: string,
  settingsMap: Record<string, string>,
  documentType: PrintDocumentType = 'invoice'
): Promise<Record<string, string>> {
  const labels = await labelsIn(locale, settingsMap, documentType)
  const second = settingsMap[SETTING_KEYS.DOCUMENT_SECOND_LOCALE]
  if (!second || second === locale || !(locales as readonly string[]).includes(second)) {
    return labels
  }
  return bilingualLabels(labels, await labelsIn(second, settingsMap, documentType))
}

async function labelsIn(
  locale: string,
  settingsMap: Record<string, string>,
  documentType: PrintDocumentType
): Promise<Record<string, string>> {
  const pdfMessages = await loadPdfMessages(locale)
  const quote = documentType === 'quote'
  // The quote's wording over the invoice's, with the inspection's vocabulary
  // under both for the result sections a design can switch on.
  let labels: Record<string, string> = invoiceLabels(pdfMessages, quote ? 'quote' : 'invoice')

  if (isMarineWorkshop(settingsMap)) {
    labels = withMarineDocumentLabels(labels, pdfMessages, quote ? 'quote' : 'invoice')
  }
  if (documentType === 'work_order') {
    labels = withWorkOrderLabels(labels, pdfMessages.workOrder, pdfMessages.inspection)
  }

  const customTaxLabel = settingsMap['workshop.taxLabel']?.trim()
  if (customTaxLabel) {
    labels.tax = `${customTaxLabel} ({rate}%)`
    // The row of a sheet whose prices have the tax in them names it the same way.
    if (labels.taxIncludedNamed) {
      labels.taxIncluded = labels.taxIncludedNamed.split('{name}').join(customTaxLabel)
    }
  }

  return withVatNumberLabel(
    withOrgNumberLabel(labels, settingsMap['workshop.orgNumberLabel']),
    settingsMap['workshop.vatNumberLabel']
  )
}
