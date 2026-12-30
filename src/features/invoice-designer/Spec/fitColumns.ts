import type { TextStyle } from './documentSpec'
import { widthOf } from '../Pdf/measure'

/** One column of a table node. */
export interface TableColumn {
  key: string
  label: string
  width: number | 'flex'
  align?: 'left' | 'right'
  gap?: number
  breakWordsAt?: number
}

/** Room kept clear beside a cell that fills its column. */
const CLEAR = 6
/** The padding a table row keeps at each side. */
const ROW_PADDING = 16
/** The description never gets narrower than this to make room for the rest. */
const MIN_SHARED = 120

/** Lets a column's long words wrap inside themselves, clear of the next column. */
function breakWords(column: TableColumn, width: number) {
  column.gap = CLEAR
  column.breakWordsAt = width - CLEAR
}

/**
 * The columns of a list of lines, with room for what is in them.
 *
 * Every column but the description has a set width, chosen for an ordinary
 * amount. An amount in the millions or a long part number was wider than
 * that and printed across its neighbour. A column whose widest cell does not
 * fit grows by what it lacks, taken from the description; a table whose cells
 * all fit keeps exactly the widths it was given.
 *
 * `grow` names the columns that may grow, the most important first, each with
 * the widest it may get; one with `words` may wrap at its spaces, the others
 * stay on one line. What is still wider than its column after that, and a word
 * longer than the description's column, wraps inside itself.
 */
export function fitColumns(
  columns: TableColumn[],
  rows: Record<string, string>[],
  options: {
    /** The table's own width on the sheet. */
    width: number
    text: TextStyle
    fontSize: number
    grow: { key: string; max?: number; words?: boolean }[]
    /** Rows whose value here is truthy print bold. */
    emphasisKey?: string
  }
): TableColumn[] {
  const { text, fontSize, emphasisKey } = options
  const inkOf = (key: string, separator: string | RegExp) =>
    rows.reduce((widest, row) => {
      const style = { ...text, bold: !!emphasisKey && !!row[emphasisKey] }
      return (row[key] ?? '')
        .split(separator)
        .reduce((max, run) => Math.max(max, widthOf(run, style, fontSize)), widest)
    }, 0)

  const fitted = columns.map((column) => ({ ...column }))
  const fixed = fitted.reduce((sum, c) => sum + (c.width === 'flex' ? 0 : c.width), 0)
  let spare = Math.max(0, options.width - ROW_PADDING - fixed - MIN_SHARED)
  const shares = fitted.filter((column) => column.width === 'flex')
  /** What the longest word of the shared column needs beyond its smallest width. */
  const longestShared = Math.max(
    0,
    ...shares.map((column) => inkOf(column.key, /[ \n]/) + CLEAR - MIN_SHARED)
  )

  for (const { key, max = Infinity, words } of options.grow) {
    const column = fitted.find((c) => c.key === key)
    if (!column || column.width === 'flex') continue
    // Amounts and quantities stay on one line; a part number may wrap at its spaces.
    const needed = inkOf(key, words ? /[ \n]/ : '\n') + (column.gap ?? 0)
    if (needed <= column.width - 2) continue
    // A part number wraps before it takes the room the description's own
    // longest word needs; an amount cannot wrap, so it takes what there is.
    const extra = Math.min(
      words ? Math.max(0, spare - longestShared) : spare,
      Math.max(0, Math.min(max, Math.ceil(needed + CLEAR)) - column.width)
    )
    column.width += extra
    spare -= extra
    if (words && needed > column.width - 2) breakWords(column, column.width)
  }

  const taken = fitted.reduce((sum, c) => sum + (c.width === 'flex' ? 0 : c.width), 0)
  const shared = options.width - ROW_PADDING - taken
  for (const column of shares) {
    if (shared > 0 && inkOf(column.key, /[ \n]/) > shared) breakWords(column, shared)
  }
  return fitted
}
