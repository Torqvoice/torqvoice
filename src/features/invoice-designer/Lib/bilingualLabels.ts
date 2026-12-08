/**
 * The printed labels in two languages at once: "Invoice / فاتورة".
 *
 * Some countries want a customer's paperwork in two languages, the
 * workshop's and one the law names. The words a workshop types (its lines,
 * notes and terms) stay as typed; only the document's own wording is doubled.
 *
 * A label with a value in it is joined where both languages put the value the
 * same way, a caption before a colon ("Due / الاستحقاق: {date}") or a value in
 * brackets ("Tax / الضريبة ({rate}%)"). Any other shape keeps the first
 * language alone rather than print the value twice.
 */

const SEPARATOR = ' / '
const PLACEHOLDER = /\{[^}]*\}/
/** Letters of a right-to-left script: Hebrew, Arabic and their supplements. */
const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/
/**
 * The left-to-right mark. After an Arabic caption it keeps the value that
 * follows on the caption's left-to-right side, or "(8%)" prints as "(%8".
 */
const LRM = '\u200e'

/**
 * Units printed beside a number ("12 km", "1.5 hrs"). Doubling them would set
 * the number between two words, so they keep the first language.
 */
const ONE_LANGUAGE = new Set(['km', 'mi', 'hrs', 'unit', 'mileageUnitMarine'])

/** "Caption: {value}" → the caption and the part from the colon on. */
const CAPTION_COLON = /^([^{}:]+?)\s*(:\s*\{\w+\})$/
/** "Caption ({value}…)" → the caption and the bracketed part. */
const CAPTION_BRACKET = /^([^{}()]+?)\s*(\([^()]*\{\w+\}[^()]*\))$/

/** The second caption, without a bracketed copy of the first ("رقم الهيكل (VIN)"). */
function secondCaption(first: string, second: string): string {
  const copy = `(${first.trim()})`
  const caption = second.includes(copy) ? second.replace(copy, '').trim() : second.trim()
  return RTL.test(caption) ? `${caption}${LRM}` : caption
}

function join(first: string, second: string): string {
  if (first === second) return first
  if (!PLACEHOLDER.test(first) && !PLACEHOLDER.test(second)) {
    return first.trim() && second.trim() ? `${first}${SEPARATOR}${second}` : first
  }
  for (const shape of [CAPTION_COLON, CAPTION_BRACKET]) {
    const a = shape.exec(first)
    const b = shape.exec(second)
    if (a && b && a[2].replace(/\s/g, '') === b[2].replace(/\s/g, '')) {
      const tail = shape === CAPTION_BRACKET ? ` ${a[2]}` : a[2]
      return `${a[1]}${SEPARATOR}${secondCaption(a[1], b[1])}${tail}`
    }
  }
  return first
}

/** Every label of `first` joined with its counterpart in `second`. */
export function bilingualLabels(
  first: Record<string, string>,
  second: Record<string, string>
): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(first)) {
    const other = second[key]
    out[key] = typeof other === 'string' && !ONE_LANGUAGE.has(key) ? join(value, other) : value
  }
  return out
}
