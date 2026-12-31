import { organizationTranslator } from '@/i18n/organization-translator'

/**
 * Something a customer sent that a conversation has no picture or player for.
 *
 * It is told in words, because the alternative is silence: the customer sees
 * their photo delivered, and the workshop never learns that they wrote.
 */
export type ReceivedItem =
  | { kind: 'photo' | 'video' | 'voice' | 'other' }
  | { kind: 'file'; name?: string }
  | { kind: 'location'; latitude: number | string; longitude: number | string; name?: string }
  | { kind: 'contact'; name?: string; phone?: string }

/** What an attached file is, by the type its sender gives it. */
export function receivedItemForType(contentType: string | null | undefined): ReceivedItem {
  const type = contentType?.toLowerCase() ?? ''
  if (type.startsWith('image/')) return { kind: 'photo' }
  if (type.startsWith('video/')) return { kind: 'video' }
  if (type.startsWith('audio/')) return { kind: 'voice' }
  return { kind: 'file' }
}

/**
 * The message as the workshop reads it: what the customer wrote, then a line
 * for each kind of thing that came with it, in the workshop's language. Empty
 * when there was nothing at all.
 */
export async function receivedText(
  organizationId: string,
  written: string | null | undefined,
  items: ReceivedItem[]
): Promise<string> {
  if (items.length === 0) return written ?? ''
  const t = await organizationTranslator(organizationId, 'messaging')
  const lines = items.map((item) => {
    switch (item.kind) {
      case 'file':
        return item.name ? t('received.namedFile', { name: item.name }) : t('received.file')
      case 'location': {
        const map = `https://maps.google.com/?q=${item.latitude},${item.longitude}`
        return t('received.location', { place: [item.name, map].filter(Boolean).join(' ') })
      }
      case 'contact':
        return t('received.contact', {
          contact: [item.name, item.phone].filter(Boolean).join(' '),
        })
      default:
        return t(`received.${item.kind}`)
    }
  })
  // Three photos in one text are one line, not three.
  return [...(written?.trim() ? [written] : []), ...new Set(lines)].join('\n')
}
