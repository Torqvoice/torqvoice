/**
 * The Content-Disposition of a download named after something people typed: a
 * vehicle, an invoice number, a file a customer sent. A header only takes
 * Latin-1, so "Škoda" or "Лада" written straight into it throws and the
 * download never answers. The full name goes in `filename*` (RFC 6266), with a
 * plain ASCII one beside it; a name that is ASCII already is sent as it is.
 */
export function contentDisposition(kind: 'attachment' | 'inline', fileName: string): string {
  const ascii = fileName
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/["\\]/g, "'")
    .replace(/[^\x20-\x7e]+/g, '_')
  const plain = `${kind}; filename="${ascii}"`
  if (ascii === fileName) return plain

  // Half an emoji, left by a name cut to length, has no UTF-8 form.
  const encoded = encodeURIComponent(fileName.replace(/\p{Cs}/gu, '_')).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
  )
  return `${plain}; filename*=UTF-8''${encoded}`
}

/** The name in a Content-Disposition, the full one when there are two; null when it has none. */
export function fileNameFromDisposition(header: string | null): string | null {
  const encoded = header?.match(/filename\*=UTF-8''([^;]+)/i)?.[1]
  if (encoded) {
    try {
      return decodeURIComponent(encoded)
    } catch {
      // Not a name we wrote: the plain one below.
    }
  }
  return header?.match(/filename="([^"]+)"/)?.[1] ?? null
}
