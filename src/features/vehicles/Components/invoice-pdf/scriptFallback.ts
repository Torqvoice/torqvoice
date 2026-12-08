/**
 * The face a PDF falls back to for letters its own family does not have.
 *
 * None of the families a workshop can pick for its documents has Arabic
 * letters, so every family is named together with IBM Plex Sans Arabic:
 * react-pdf draws each character from the first face that has it, shapes the
 * Arabic letters and orders right-to-left runs itself. Latin, Greek and
 * Cyrillic text never reaches the fallback, so a document without Arabic
 * looks and measures as it always did.
 */
export const ARABIC_PDF_FAMILY = 'IBM Plex Sans Arabic'

export const ARABIC_PDF_FILES = {
  regular: 'IBMPlexSansArabic-Regular.ttf',
  bold: 'IBMPlexSansArabic-Bold.ttf',
} as const

/** A family with the Arabic face behind it. */
export function withScriptFallback(family: string): string[] {
  return [family, ARABIC_PDF_FAMILY]
}

/** The bold family of a document with the bold Arabic face behind it. */
export function withBoldScriptFallback(family: string): string[] {
  return [`${family}-Bold`, `${ARABIC_PDF_FAMILY}-Bold`]
}
