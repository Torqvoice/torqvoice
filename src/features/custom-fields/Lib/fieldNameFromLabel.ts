import { MAX_FIELD_NAME_LENGTH } from '../Schema/customFieldSchema'

/**
 * The id a new field gets: its label in small letters, cut to fit. A label
 * with nothing in it an id can hold, such as one in Cyrillic or Arabic, gives
 * `field_1`. A number is added while the id is taken.
 */
export function fieldNameFromLabel(label: string, taken: ReadonlySet<string>): string {
  const base = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .slice(0, MAX_FIELD_NAME_LENGTH)
    .replace(/^_|_$/g, '')
  if (base && !taken.has(base)) return base
  for (let n = base ? 2 : 1; ; n++) {
    const suffix = `_${n}`
    const name = `${(base || 'field').slice(0, MAX_FIELD_NAME_LENGTH - suffix.length)}${suffix}`
    if (!taken.has(name)) return name
  }
}
