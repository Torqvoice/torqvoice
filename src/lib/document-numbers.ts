import { formatQuantity } from './format-quantity'

/**
 * Numbers as a printed document writes them, in the document's language:
 * "86 200 km" and "0,8 h" on a French invoice, "86,200 km" and "0.8 h" on an
 * English one. The documents were written English-style whatever their
 * language, because the numbers went through `toLocaleString()` and `String()`
 * with no locale.
 *
 * Without a locale every number is written exactly as before, so a caller
 * that does not know the document's language changes nothing.
 */
export interface DocumentNumbers {
  /** Hours and other counts: the decimal mark only, never grouped. */
  count(value: number): string
  /** Mileage and engine hours on the odometer: grouped, whole. */
  distance(value: number): string
  /** A part's quantity with its unit, "2,5 l". */
  quantity(value: number, unit?: string | null): string
  /** A meter reading such as engine hours: grouped, up to two decimals, "4,256.7". */
  meter(value: number): string
}

/**
 * The narrow no-break space French and others group with is missing from the
 * standard PDF fonts; the ordinary no-break space prints the same gap.
 */
function printable(text: string): string {
  return text.replace(/ /g, ' ')
}

function formatter(locale: string, options: Intl.NumberFormatOptions): Intl.NumberFormat | null {
  try {
    return new Intl.NumberFormat(locale, options)
  } catch {
    return null
  }
}

export function documentNumbers(locale: string | undefined): DocumentNumbers {
  if (!locale) {
    return {
      count: (value) => String(value),
      distance: (value) => value.toLocaleString(),
      quantity: (value, unit) => formatQuantity(value, unit),
      meter: (value) => value.toLocaleString(undefined, { maximumFractionDigits: 2 }),
    }
  }
  // As many decimals as a stored quantity has: 0.125 h prints whole, since the
  // line total is charged on it. Six still drops float noise such as 0.30000000000000004.
  const counts = formatter(locale, { useGrouping: false, maximumFractionDigits: 6 })
  const distances = formatter(locale, { maximumFractionDigits: 0 })
  const meters = formatter(locale, { maximumFractionDigits: 2 })
  const count = (value: number) => (counts ? printable(counts.format(value)) : String(value))
  return {
    count,
    distance: (value) => (distances ? printable(distances.format(value)) : String(value)),
    quantity: (value, unit) => (unit ? `${count(value)} ${unit}` : count(value)),
    meter: (value) => (meters ? printable(meters.format(value)) : String(value)),
  }
}

/** The service type as the document's language names it, or as stored when it has no name. */
export function serviceTypeName(type: string, labels: Record<string, string>): string {
  const key = `serviceType${type.charAt(0).toUpperCase()}${type.slice(1)}`
  return labels[key] || type
}

/** Where the stored statuses find their name among a document's labels. */
const STATUS_LABEL_KEYS: Record<string, string> = {
  // A job booked online waits under this until the workshop starts on it.
  scheduled: 'statusScheduled',
  pending: 'statusPending',
  'in-progress': 'statusInProgress',
  'waiting-parts': 'statusWaitingParts',
  completed: 'statusCompleted',
  cancelled: 'statusCancelled',
}

/** A job's status as the document's language names it; the workshop's own name for it comes first. */
export function jobStatusName(
  status: string,
  customName: string | null | undefined,
  labels: Record<string, string>
): string {
  return customName || labels[STATUS_LABEL_KEYS[status]] || status
}
