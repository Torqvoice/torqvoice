/**
 * Plates as people type and store them: "SK-209-X", "sk 209 x", "SK209X" are
 * one plate. The compact form is what registries take and what two stored
 * plates are compared on. Letters of every alphabet stay in it.
 */
export function compactPlate(plate: string): string {
  return plate.replace(/[^\p{L}\p{N}]+/gu, '').toUpperCase()
}

/** Whether a string could be a plate at all: two to twelve letters and digits once compacted. */
export function looksLikePlate(plate: string): boolean {
  const compact = compactPlate(plate)
  return compact.length >= 2 && compact.length <= 12
}

/**
 * The plate in a vehicle search that found nothing, for the new vehicle that
 * follows: a plate has a digit in it, which a make or a customer's name does
 * not. Empty when the search was for something else.
 */
export function plateFromSearch(search: string): string {
  const typed = search.trim().toUpperCase()
  return /\d/.test(typed) && looksLikePlate(typed) ? typed : ''
}
