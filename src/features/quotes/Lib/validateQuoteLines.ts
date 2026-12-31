import {
  type LaborLineIssues,
  laborLineIssues,
  type PartLineIssues,
  partLineIssues,
} from '@/lib/input-limits'
import { laborRowHasContent, partRowHasContent } from '@/features/vehicles/Lib/validateServiceForm'

/**
 * Why a quote's lines cannot be saved, in the words the work order uses for
 * the same thing (service.page.problems), checked in the browser before the
 * save so the person is told at once and the field is marked where it is.
 * The server's schema (quoteSchema) holds the same rules.
 */
export type QuoteLineProblem =
  | 'negative'
  | 'tooLarge'
  | 'zeroQuantity'
  | 'partName'
  | 'laborDescription'

type Figure = number | string

interface QuotePartLine {
  name: string
  partNumber?: string | null
  quantity: Figure
  unitPrice: Figure
  unitCost?: Figure | null
}

interface QuoteLaborLine {
  description: string
  hours: Figure
  rate: Figure
  pricingType?: string | null
}

/**
 * The first problem with the lines a save would send: parts with a name and
 * labour with a description, since the save leaves out the rest. Negatives
 * first, then figures past the limits, then a priced part at zero, the order
 * the work order checks them in. Last, a line somebody started and never
 * named: left out of the save, its money was on the screen and not on the
 * quote the customer got.
 */
export function findQuoteLineProblem(
  parts: readonly QuotePartLine[],
  labor: readonly QuoteLaborLine[]
): QuoteLineProblem | null {
  const issues: (PartLineIssues | LaborLineIssues)[] = [
    ...parts.filter((p) => p.name).map(partLineIssues),
    ...labor.filter((l) => l.description).map(laborLineIssues),
  ]
  const all = issues.flatMap((line) => Object.values(line))
  if (all.some((i) => i?.issue === 'negative')) return 'negative'
  if (all.some((i) => i?.issue === 'tooLarge')) return 'tooLarge'
  if (all.some((i) => i?.issue === 'positive')) return 'zeroQuantity'
  if (parts.some((p) => !p.name.trim() && partRowHasContent(p))) return 'partName'
  if (labor.some((l) => !l.description.trim() && laborRowHasContent(l))) return 'laborDescription'
  return null
}
