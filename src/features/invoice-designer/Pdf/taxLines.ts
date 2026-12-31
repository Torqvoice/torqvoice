import type { TaxComponent } from '@/lib/tax'
import type { TotalLine } from '../Spec/buildSpec'

function fillTemplate(template: string, values: Record<string, string>): string {
  return Object.entries(values).reduce((str, [key, val]) => str.replace(`{${key}}`, val), template)
}

/**
 * The tax rows of a totals box: one line per component when the document
 * carries a split (GST and QST each on their own line, as Québec expects),
 * otherwise the single line every document printed before. A document with
 * no tax prints none.
 *
 * When some of the document's lines are left out of the tax, a "Taxable
 * amount" row goes above the tax: the tax is then a percentage of that row
 * and not of the subtotal, and a sheet that did not say so would not add up
 * for anyone checking it.
 *
 * Shared by the invoice and the quote so the two sheets cannot drift.
 */
export function taxLines(args: {
  taxRate: number
  taxAmount: number
  components: TaxComponent[] | null
  /** The lines are printed with tax in them, so the row says how much of it is tax. */
  linesInclTax: boolean
  labels: Record<string, string>
  money: (value: number) => string
  /** What the tax was charged on, when that is not the whole document; see printFigures. */
  taxableAmount?: number | null
  /** A rate the way the document's language writes it: "25.5", or "25,5" in Norwegian. */
  percent?: (value: number) => string
}): TotalLine[] {
  const { taxRate, taxAmount, components, linesInclTax, labels, money, percent = String } = args
  const L = (key: string, fallback: string) => labels[key] || fallback
  const taxed: TotalLine[] =
    args.taxableAmount != null
      ? [
          {
            label: L('taxableAmount', 'Taxable amount'),
            value: money(args.taxableAmount),
            kind: 'line',
          },
        ]
      : []

  if (components && components.length > 0) {
    return [
      ...taxed,
      ...components.map((component) => ({
        label: linesInclTax
          ? fillTemplate(L('taxIncludedNamed', 'Includes {name} ({rate}%)'), {
              name: component.name,
              rate: percent(component.rate),
            })
          : `${component.name} (${percent(component.rate)}%)`,
        value: money(component.amount),
        kind: 'line' as const,
      })),
    ]
  }

  if (taxRate <= 0) return []
  const rate = { rate: percent(taxRate) }
  return [
    ...taxed,
    {
      label: linesInclTax
        ? fillTemplate(L('taxIncluded', 'Includes tax ({rate}%)'), rate)
        : labels.tax
          ? fillTemplate(labels.tax, rate)
          : `Tax (${rate.rate}%)`,
      value: money(taxAmount),
      kind: 'line',
    },
  ]
}
