import { resolveDocumentLocale } from '@/i18n/locale-from-request'
import { organizationTranslator } from '@/i18n/organization-translator'
import type { LabelLabels } from './labels'

type Messages = Record<string, unknown>

/**
 * The tire hotel's own translations, inside a server action.
 *
 * Anything an action writes to a quote, a work order or an invoice ends up in
 * front of a customer, so it has to be in the workshop's language, whatever
 * language the person pressing the button reads the app in.
 *
 * One reader for the lot, because there were three of these written slightly
 * differently and the fourth would have been written differently again.
 * Falls back to English rather than throwing: a line in the wrong language
 * still bills correctly, an exception does not.
 */
export async function tireHotelMessages(organizationId: string): Promise<Messages> {
  const locale = await resolveDocumentLocale(organizationId)
  try {
    return (await import(`../../../../messages/${locale}/tireHotel.json`)).default as Messages
  } catch {
    return (await import('../../../../messages/en/tireHotel.json')).default as Messages
  }
}

function group(messages: Messages, key: string): Record<string, string> {
  const value = messages[key]
  return value && typeof value === 'object' ? (value as Record<string, string>) : {}
}

/** What each kind of prep work is called, for a labour line. */
export async function treatmentNames(organizationId: string): Promise<Record<string, string>> {
  const messages = await tireHotelMessages(organizationId)
  const treatments = messages.treatments
  if (treatments && typeof treatments === 'object' && 'types' in treatments) {
    const types = (treatments as { types?: unknown }).types
    if (types && typeof types === 'object') return types as Record<string, string>
  }
  return {}
}

/** The words the storage line on an invoice is built from. */
export async function invoiceLineWords(organizationId: string): Promise<{
  storage: string
  pieces: string
  fromDate: string
}> {
  const line = group(await tireHotelMessages(organizationId), 'invoiceLine')
  return {
    storage: line.storage ?? 'Tire storage',
    pieces: line.pieces ?? 'pcs',
    fromDate: line.fromDate ?? 'from {date}',
  }
}

/**
 * The lines written into a work order's notes.
 *
 * These print on the job sheet and the PDF, so they are read by the
 * technician doing the work, in whatever language the workshop runs in.
 */
export async function jobNoteWords(organizationId: string): Promise<Record<string, string>> {
  return group(await tireHotelMessages(organizationId), 'jobNotes')
}

/**
 * What a set of tires is called, per season.
 *
 * One phrase per season rather than a season word and a noun to join, because
 * plenty of languages compound them. "vinterdekk" is one word in Norwegian
 * and "pneus hiver" is two in French, and neither falls out of stitching
 * "winter" onto "tires".
 */
export async function seasonNames(organizationId: string): Promise<Record<string, string>> {
  return group(await tireHotelMessages(organizationId), 'setNames')
}

/** The words on the sticker for a set, for the printed label and its preview alike. */
export async function labelWords(
  organizationId: string,
  set: { quantity: number; season: string }
): Promise<{ labels: LabelLabels; seasonLabel: string }> {
  const t = await organizationTranslator(organizationId, 'tireHotel')
  return {
    labels: {
      reference: t('label.reference'),
      quantity: t('label.quantity', { count: set.quantity }),
      withRims: t('label.withRims'),
      tpms: t('label.tpms'),
      studded: t('label.studded'),
      unassigned: t('label.unassigned'),
    },
    seasonLabel: t.has(`seasons.${set.season}`) ? t(`seasons.${set.season}`) : set.season,
  }
}
