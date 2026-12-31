import { currencyDefinition } from '@/lib/currencies'

/**
 * Euro countries that write "1,500.00". Every other one writes "1.500,00",
 * which is how the app prints euros for all of them.
 */
const POINT_EURO_REGIONS = new Set(['IE', 'MT'])

/**
 * Whether a comma typed in a number box is the decimal comma, going by how the
 * workshop's own money is written: "1 234,50 kr" says yes, "$1,234.50" no,
 * and there the comma goes on meaning thousands.
 */
export function writesDecimalComma(currencyCode: string, viewerLocale?: string): boolean {
  if (currencyCode === 'EUR' && viewerLocale) {
    const region = viewerLocale.split('-').at(-1)?.toUpperCase() ?? ''
    if (POINT_EURO_REGIONS.has(region)) return false
  }
  try {
    const locale = currencyDefinition(currencyCode)?.locale ?? 'en-US'
    // Latin digits always: some locales print others, with a separator of
    // their own that is not the comma being asked about.
    const parts = new Intl.NumberFormat(locale, { numberingSystem: 'latn' }).formatToParts(1.5)
    return parts.find((p) => p.type === 'decimal')?.value === ','
  } catch {
    return false
  }
}

/**
 * A pasted "1 234,50 kr" as a number box takes it: "1234.50". Null when it has
 * no decimal comma in it, and the browser is left to paste it as it is.
 */
export function pointFromComma(text: string): string | null {
  const figure = text.replace(/[^\d.,-]/g, '')
  if (!/^-?(\d+|\d{1,3}(\.\d{3})+)?,\d+$/.test(figure)) return null
  return figure.replace(/\./g, '').replace(',', '.')
}
