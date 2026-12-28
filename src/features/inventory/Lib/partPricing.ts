import { roundMoney } from '@/lib/money'

/**
 * The single source of truth for every money figure derived from a stocked
 * part: what the customer is charged, the markup that price implies, and the
 * line total that follows from it.
 *
 * It exists because these rules were duplicated. The inventory picker had the
 * full fallback chain; the inline name suggestion used `sellPrice` directly,
 * so any part whose sell price was never filled in landed on the line at zero.
 * The same cost-plus-markup formula was then written out by hand in four more
 * places (barcode scan, the row reducer, apply-markup-to-all, and the part
 * form), each free to drift from the others. Nothing here should be inlined at
 * a call site again: a pricing rule that disagrees with itself bills the wrong
 * amount silently, and no test at the call site catches it.
 *
 * Two different units are in play, and they are not interchangeable:
 *  - `defaultMarkupPercent` is a percentage on a job or quote line. 50 means
 *    cost + 50%.
 *  - `markupMultiplier` multiplies cost in the inventory catalog form. 1.5
 *    means the same thing as a 50 percent markup.
 *
 * The multiplier is only how the catalog markup is stored. Nobody types one:
 * every screen asks for a percentage and converts with
 * {@link multiplierFromMarkupPercent}. A field that took the multiplier itself
 * was read as a percentage, and 30 typed for "30%" priced a part at thirty
 * times its cost.
 */

export interface PricedPart {
  unitCost: number
  sellPrice: number
}

export interface PricingSettings {
  /** Org default markup %, applied to cost when the setting below is on. */
  defaultMarkupPercent?: number
  /**
   * The workshop's markup matrix: a markup for each band of unit cost. When
   * it has any bands it takes the place of {@link defaultMarkupPercent}.
   */
  markupTiers?: MarkupTier[]
  /** When true, inventory parts are priced from cost + default markup. */
  markupAppliesToInventory?: boolean
  /**
   * The tax the workshop pays its suppliers on top of their net prices and
   * cannot reclaim, as a percentage. A new part line starts with it, and its
   * cost is then the net price plus this. Null when the workshop has none.
   */
  purchaseTaxPercent?: number | null
}

/**
 * One band of a markup matrix: parts whose unit cost is at most `upTo` are
 * sold at `percent` over cost. The last band has no `upTo` and takes every
 * cost above the band before it.
 */
export interface MarkupTier {
  upTo: number | null
  percent: number
}

/** No matrix. One shared instance, so a default prop keeps the same identity. */
export const NO_MARKUP_TIERS: MarkupTier[] = []

/** More bands than any price list needs, and few enough to fit one setting. */
export const MAX_MARKUP_TIERS = 20

/**
 * Read the markup matrix as stored in its setting.
 *
 * Settings are plain strings that any client may have written, so this keeps
 * only what makes sense: bands with a finite markup of 0% or more and a positive
 * ceiling, in ascending order, one per ceiling, ending in an open band. Bands
 * written without an open one end are closed off with the last band's markup,
 * so a cost above every ceiling never falls through to no markup at all.
 * Anything unreadable reads as no matrix.
 */
export function parseMarkupTiers(raw: unknown): MarkupTier[] {
  let value: unknown = raw
  if (typeof raw === 'string') {
    if (raw.trim() === '') return []
    try {
      value = JSON.parse(raw)
    } catch {
      return []
    }
  }
  if (!Array.isArray(value)) return []

  const bounded = new Map<number, number>()
  let open: number | null = null
  for (const item of value.slice(0, MAX_MARKUP_TIERS)) {
    if (!item || typeof item !== 'object') continue
    const { upTo, percent } = item as { upTo?: unknown; percent?: unknown }
    const markup = Number(percent)
    // A band sells at cost or above: every markup field in the app starts at
    // zero, so a negative band would put lines on a job that the job refuses.
    if (percent === null || percent === '' || !Number.isFinite(markup) || markup < 0) continue
    if (upTo === null || upTo === undefined || upTo === '') {
      open = markup
      continue
    }
    const ceiling = Number(upTo)
    if (!Number.isFinite(ceiling) || ceiling <= 0) continue
    if (!bounded.has(ceiling)) bounded.set(ceiling, markup)
  }

  const tiers: MarkupTier[] = [...bounded.entries()]
    .sort(([a], [b]) => a - b)
    .map(([upTo, percent]) => ({ upTo, percent }))
  const last = tiers.at(-1)
  if (open !== null) tiers.push({ upTo: null, percent: open })
  else if (last) tiers.push({ upTo: null, percent: last.percent })
  return tiers
}

/** The setting value for a matrix; an empty string when there are no bands. */
export function serializeMarkupTiers(tiers: readonly MarkupTier[]): string {
  const clean = parseMarkupTiers(tiers)
  return clean.length > 0 ? JSON.stringify(clean) : ''
}

/**
 * The markup a part bought at `cost` is sold at: the matrix band the cost
 * falls in, or the workshop's default markup when there is no matrix. A cost
 * on a band's ceiling belongs to that band, so with bands "up to 20" and "up
 * to 60" a part at exactly 20 takes the first.
 */
export function markupPercentForCost(
  cost: unknown,
  { defaultMarkupPercent = 0, markupTiers }: PricingSettings = {}
): number {
  if (!markupTiers || markupTiers.length === 0) return parseNumber(defaultMarkupPercent)
  const unitCost = parseNumber(cost)
  const tier = markupTiers.find((band) => band.upTo === null || unitCost <= band.upTo)
  return (tier ?? markupTiers[markupTiers.length - 1]).percent
}

/**
 * Whether a saved line is still priced by the matrix, read back once from its
 * settled values because the flag itself is never stored: a free-text line
 * whose markup is its cost's band and whose price follows from it. Read this
 * way, a line keeps moving band with its cost after a save or a reload, and a
 * line whose markup or price somebody typed does not.
 */
export function savedLineFollowsTiers(
  line: {
    unitCost: unknown
    markupPercent: unknown
    unitPrice: unknown
    inventoryPartId?: unknown
  },
  markupTiers: readonly MarkupTier[] | undefined
): boolean {
  if (!markupTiers || markupTiers.length === 0 || line.inventoryPartId) return false
  const markup = markupPercentForCost(line.unitCost, { markupTiers: [...markupTiers] })
  return parseNumber(line.markupPercent) === markup && !isPriceOverridden(line)
}

/** Whether the workshop prices parts by a matrix rather than one markup. */
export function hasMarkupTiers(pricing: PricingSettings | undefined): boolean {
  return (pricing?.markupTiers?.length ?? 0) > 0
}

export interface ResolvedPrice {
  unitPrice: number
  /** Kept in step with unitPrice so the displayed margin matches reality. */
  markupPercent: number
}

export { roundMoney }

/**
 * Read a value that may still be raw input from a number field.
 *
 * These fields store whatever the input produced, so a cleared box holds `""`
 * rather than a number, despite what the row types claim.
 */
function parseNumber(value: unknown): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

/**
 * Read a line quantity that may still be raw input.
 *
 * Every total is derived as quantity * unitPrice, so this follows that same
 * rule and keeps the two in step: an unusable value reads as 0, and a
 * deliberate 0 stays 0 instead of being rounded up to 1.
 */
export function parseQuantity(value: unknown): number {
  return parseNumber(value)
}

/**
 * Customer price for a part bought at `cost` and sold at `markupPercent` over
 * it. A markup of 0 sells at cost; there is no hidden floor.
 */
export function priceFromCostAndMarkup(cost: unknown, markupPercent: unknown): number {
  return roundMoney(parseNumber(cost) * (1 + parseNumber(markupPercent) / 100))
}

/**
 * Catalog sell price for a part bought at `cost`, using the inventory form's
 * multiplier rather than a percentage. A multiplier of 1.5 equals a 50 percent
 * markup; see the note at the top of this file.
 */
export function priceFromCostAndMultiplier(cost: unknown, multiplier: unknown): number {
  return roundMoney(parseNumber(cost) * parseNumber(multiplier))
}

/**
 * The catalog multiplier for a markup typed as a percentage: 30 becomes 1.3.
 *
 * Null when there is nothing usable to apply. A blank field must not read as
 * 0%, which would reprice a whole catalog at cost, and -100% or below would
 * sell parts for nothing or less.
 */
export function multiplierFromMarkupPercent(percent: unknown): number | null {
  if (percent === null || percent === undefined) return null
  if (typeof percent === 'string' && percent.trim() === '') return null
  const parsed = Number(percent)
  if (!Number.isFinite(parsed)) return null
  // Checked after rounding: -99.999% is above -100 and still rounds to a
  // multiplier of zero, which the catalog update refuses.
  const multiplier = Math.round((1 + parsed / 100) * 10000) / 10000
  return Number.isFinite(multiplier) && multiplier > 0 ? multiplier : null
}

/**
 * The inverse of {@link multiplierFromMarkupPercent}: the percentage a stored
 * catalog multiplier stands for. 1.3 reads as 30. Held to two decimals so a
 * value survives the round trip without picking up float noise.
 */
export function markupPercentFromMultiplier(multiplier: unknown): number {
  const parsed = parseNumber(multiplier)
  if (parsed <= 0) return 0
  return Math.round((parsed - 1) * 10000) / 100
}

/**
 * The percentage the Apply Markup dialog opens with.
 *
 * A workshop that has applied a catalog markup before sees that one again.
 * One that never has is offered its Default Markup % from the workshop
 * settings, since that is the number it already told us it works with.
 */
export function initialCatalogMarkupPercent(
  savedMultiplier: unknown,
  defaultMarkupPercent: unknown
): number {
  if (parseNumber(savedMultiplier) > 0) return markupPercentFromMultiplier(savedMultiplier)
  return Math.max(0, parseNumber(defaultMarkupPercent))
}

/**
 * The inverse of {@link priceFromCostAndMarkup}: what markup does this price
 * imply over this cost?
 *
 * Held to one decimal, which is what the markup field accepts. With no cost
 * recorded there is no meaningful percentage, so the price is treated as a
 * free override at 0 rather than reported as an infinite margin.
 */
export function markupFromCostAndPrice(cost: unknown, price: unknown): number {
  const parsedCost = parseNumber(cost)
  if (parsedCost <= 0) return 0
  return Math.round((parseNumber(price) / parsedCost - 1) * 1000) / 10
}

/**
 * The cost side of a line whose price is already settled, such as a part
 * brought in by a labour preset: the preset fixes what the customer pays, and
 * the cost is the linked stock item's (0 for a part with no stock link).
 *
 * The markup is the one the part row would show for that cost and price, and
 * the price is marked as set by hand whenever the rounded markup cannot rebuild
 * it exactly, so a later cost edit keeps the preset's price instead of
 * repricing the line.
 */
export function costFieldsForPrice(
  cost: unknown,
  price: unknown
): { unitCost: number; markupPercent: number; priceOverridden: boolean } {
  const unitCost = parseNumber(cost)
  const markupPercent = markupFromCostAndPrice(unitCost, price)
  return {
    unitCost,
    markupPercent,
    priceOverridden: isPriceOverridden({ unitCost, markupPercent, unitPrice: price }),
  }
}

/**
 * What a line is worth. Rounded to the cent for the same reason every other
 * amount here is: this value is stored and then summed into a subtotal.
 */
export function lineTotal(quantity: unknown, unitPrice: unknown): number {
  return roundMoney(parseQuantity(quantity) * parseNumber(unitPrice))
}

/**
 * Turn the raw settings map into the pricing inputs the rest of this module
 * takes. Settings are stored as strings, so a missing or unparseable value has
 * to read as "no markup" rather than NaN.
 */
export function readPartsPricingSettings(
  settings: Record<string, string | undefined>,
  keys: {
    defaultMarkupPercent: string
    markupAppliesToInventory: string
    markupTiers: string
    purchaseTaxPercent?: string
  }
): Required<PricingSettings> {
  return {
    defaultMarkupPercent: parseNumber(settings[keys.defaultMarkupPercent]),
    markupAppliesToInventory: settings[keys.markupAppliesToInventory] === 'true',
    markupTiers: parseMarkupTiers(settings[keys.markupTiers]),
    purchaseTaxPercent: keys.purchaseTaxPercent
      ? parsePurchaseTaxPercent(settings[keys.purchaseTaxPercent])
      : null,
  }
}

/**
 * A purchase tax rate as stored or typed: a percentage from 0 to 100, or null
 * for none. Blank, unreadable and out-of-range values read as none rather than
 * as 0, so a cleared setting switches the tag off instead of showing "+0%".
 */
export function parsePurchaseTaxPercent(value: unknown): number | null {
  if (value === null || value === undefined) return null
  if (typeof value === 'string' && value.trim() === '') return null
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) return null
  return parsed
}

/**
 * The cost of a part bought at a supplier's `net` price with a purchase tax
 * the workshop cannot reclaim: what it really paid, and what markup is
 * worked out from.
 */
export function costFromNetAndTax(net: unknown, taxPercent: unknown): number {
  return roundMoney(parseNumber(net) * (1 + parseNumber(taxPercent) / 100))
}

/**
 * The supplier's net price behind a cost that includes purchase tax, to the
 * cent: the inverse of {@link costFromNetAndTax}, for showing the net price
 * again when somebody comes back to edit it.
 */
export function netFromCostAndTax(cost: unknown, taxPercent: unknown): number {
  return roundMoney(parseNumber(cost) / (1 + parseNumber(taxPercent) / 100))
}

/**
 * The purchase tax in the cost of a part line, for its whole quantity. Null
 * when the line has a cost and no rate: whether tax is in that cost is not
 * known, which is not the same as a line somebody set to 0%.
 */
export function purchaseTaxOnLine(line: {
  unitCost: number
  quantity: number
  costTaxPercent: number | null
}): number | null {
  if (line.unitCost === 0) return 0
  const rate = parsePurchaseTaxPercent(line.costTaxPercent)
  if (rate === null) return null
  return roundMoney((line.unitCost - netFromCostAndTax(line.unitCost, rate)) * line.quantity)
}

export function resolvePartPrice(part: PricedPart, pricing: PricingSettings = {}): ResolvedPrice {
  const { defaultMarkupPercent = 0, markupAppliesToInventory = false } = pricing
  const cost = parseNumber(part.unitCost)
  const sell = parseNumber(part.sellPrice)

  // The workshop prices parts from cost plus a house markup, one figure or
  // the matrix band the part's cost falls in.
  if (markupAppliesToInventory && (hasMarkupTiers(pricing) || defaultMarkupPercent > 0)) {
    const markupPercent = markupPercentForCost(cost, pricing)
    return {
      unitPrice: priceFromCostAndMarkup(cost, markupPercent),
      markupPercent,
    }
  }

  // Otherwise the part's own sell price wins. Falling back to cost matters:
  // a part with no sell price set would otherwise be billed at zero, which is
  // worse than billing at cost and far easier to miss.
  //
  // The markup is the one that price implies over the cost, worked out the way
  // the part row works it out. Reported as 0 it read as "sold at cost" beside a
  // price twice the cost, and the job's margin lost the difference.
  const unitPrice = sell > 0 ? sell : cost
  return { unitPrice, markupPercent: markupFromCostAndPrice(cost, unitPrice) }
}

/**
 * The three linked money fields on a parts line, plus whether the price has
 * been set by hand.
 */
export interface PricedRow {
  unitCost: unknown
  markupPercent: unknown
  unitPrice: unknown
  /** See {@link repricePartRow}. Absent means "still following the formula". */
  priceOverridden?: boolean
  /**
   * The markup came from the workshop's matrix and nobody has typed one, so a
   * new cost picks the band again. Absent means the markup is the line's own.
   */
  markupFollowsTiers?: boolean
}

export type PricedRowField = 'unitCost' | 'markupPercent' | 'unitPrice'

export interface RepricedRow extends ResolvedPrice {
  priceOverridden: boolean
  markupFollowsTiers: boolean
}

/**
 * Does this row's price disagree with what its cost and markup imply?
 *
 * Only for seeding {@link repricePartRow} when a row first arrives from the
 * database, where it is evaluated once against settled values. It must never
 * be re-evaluated while someone is typing: each keystroke moves the numbers,
 * and the answer flips as soon as an intermediate value happens to line up.
 */
export function isPriceOverridden(row: {
  unitCost: unknown
  markupPercent: unknown
  unitPrice: unknown
}): boolean {
  return roundMoney(row.unitPrice) !== priceFromCostAndMarkup(row.unitCost, row.markupPercent)
}

/**
 * Reconciles the three linked fields on a parts line after one of them is
 * edited, so the row stays consistent and the markup never lies about the
 * real margin.
 *
 * Editing the price makes it an override: it is a decision, and a later edit
 * to the cost restates the margin instead of overwriting what was typed.
 * Editing the markup is the opposite instruction, price this from cost, so it
 * hands pricing back to the formula and clears the override.
 *
 * Two things here exist because these fields update on every keystroke, and a
 * value being typed is not a value someone meant:
 *
 *  - The override is remembered rather than inferred from the numbers. Typing
 *    a cost of 1500 against a price of 1000 passes through 1, and at a cost of
 *    1 that price is exactly what a markup of 99900% implies, so anything
 *    reading the numbers alone concludes the price is derived and multiplies
 *    it up to 1500000.
 *  - A margin is only restated on `commit`, when the field is left. Derived
 *    live, it reported 99900%, then 6566.7%, then 566.7% before settling, and
 *    a wildly wrong margin on screen reads as broken even when the price
 *    beside it is right.
 *
 * The price still tracks a cost as it is typed, because there it simply
 * mirrors the digits going in and stays recognisable the whole way.
 */
export function repricePartRow(
  row: PricedRow,
  field: PricedRowField,
  { commit = false, markupTiers }: { commit?: boolean; markupTiers?: MarkupTier[] } = {}
): RepricedRow {
  if (field === 'unitPrice') {
    return {
      unitPrice: roundMoney(row.unitPrice),
      markupPercent: markupFromCostAndPrice(row.unitCost, row.unitPrice),
      priceOverridden: true,
      markupFollowsTiers: false,
    }
  }

  // A line priced by the matrix moves to the band its new cost falls in,
  // until somebody types a markup or a price of their own.
  if (
    field === 'unitCost' &&
    row.markupFollowsTiers &&
    !row.priceOverridden &&
    markupTiers &&
    markupTiers.length > 0
  ) {
    const markupPercent = markupPercentForCost(row.unitCost, { markupTiers })
    return {
      unitPrice: priceFromCostAndMarkup(row.unitCost, markupPercent),
      markupPercent,
      priceOverridden: false,
      markupFollowsTiers: true,
    }
  }

  if (field === 'markupPercent' || !row.priceOverridden) {
    return {
      unitPrice: priceFromCostAndMarkup(row.unitCost, row.markupPercent),
      markupPercent: parseNumber(row.markupPercent),
      priceOverridden: false,
      markupFollowsTiers: field === 'markupPercent' ? false : Boolean(row.markupFollowsTiers),
    }
  }

  // Cost changed under a hand-set price: hold the price, and restate the
  // margin only once the cost has stopped moving.
  return {
    unitPrice: roundMoney(row.unitPrice),
    markupPercent: commit
      ? markupFromCostAndPrice(row.unitCost, row.unitPrice)
      : parseNumber(row.markupPercent),
    priceOverridden: true,
    markupFollowsTiers: false,
  }
}
