/**
 * The vehicle categories a workshop picks from on an inspection.
 *
 * The EU's own (M1, N2, O3) unless the workshop has written a list, since
 * other countries sort vehicles by classes of their own. An inspection keeps
 * the category as text, so changing the list never changes a report.
 */

export const VEHICLE_CATEGORY_MAX = 60
export const VEHICLE_CATEGORIES_LIMIT = 50

/** What is typed, as it is stored: trimmed, no blanks and nothing twice. */
export function cleanVehicleCategories(names: string[]): string[] {
  const seen = new Set<string>()
  return names
    .map((name) => name.trim().replace(/\s+/g, ' '))
    .filter((name) => {
      const key = name.toLowerCase()
      if (!name || seen.has(key)) return false
      seen.add(key)
      return true
    })
}

/** The workshop's own list out of its setting. Empty means the EU categories. */
export function parseVehicleCategories(value: string | null | undefined): string[] {
  if (!value) return []
  try {
    const parsed: unknown = JSON.parse(value)
    if (!Array.isArray(parsed)) return []
    return cleanVehicleCategories(parsed.filter((name) => typeof name === 'string'))
  } catch {
    return []
  }
}
