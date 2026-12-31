/** Text as it may appear inside markup or a double-quoted attribute. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/**
 * Web addresses in words somebody typed, as links. Most mail clients make them
 * tappable by themselves and some do not, and in a reminder or a status update
 * the address is what the mail is for. Takes text that is already escaped.
 */
export function linkAddresses(escaped: string, color: string): string {
  return escaped.replace(/https?:\/\/[^\s<]+/gi, (match) => {
    // A full stop or a bracket after an address belongs to the sentence.
    const address = match.replace(/(?:&(?:quot|#39|gt|lt);|[.,;:!?)\]'"،؟])+$/i, '')
    const rest = match.slice(address.length)
    return `<a href="${address}" style="color:${color};text-decoration:underline;word-break:break-all;">${address}</a>${rest}`
  })
}
