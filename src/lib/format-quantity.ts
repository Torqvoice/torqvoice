/**
 * Render a part quantity with its unit of measure ("2.5 l", "4 pcs").
 *
 * The unit is a per-line snapshot taken from the inventory part at pick time;
 * lines without one (free text, legacy rows) render the bare number, which is
 * exactly what they did before units existed.
 *
 * Sums of decimals pick up noise (5 - 0.9 - 0.9 is 3.1999999999999997), and
 * counts stored before stock was rounded still carry it, so it is left off.
 */
export function formatQuantity(quantity: number, unit?: string | null): string {
  const clean = Number.isFinite(quantity) ? Math.round(quantity * 1e6) / 1e6 : quantity
  return unit ? `${clean} ${unit}` : `${clean}`
}
