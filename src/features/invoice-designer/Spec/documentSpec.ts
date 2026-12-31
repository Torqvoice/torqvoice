/**
 * What a printed document is, as data.
 *
 * One description, built once, rendered twice: to react-pdf for the paper and
 * to HTML for the designer. Neither renderer knows what a customer block looks
 * like — that lives in the generators — so a property cannot reach one and miss
 * the other, which is the class of bug this replaces.
 *
 * Everything here is in points at 72dpi, the unit react-pdf lays out in, so a
 * number means the same thing on screen and on paper.
 */

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface TextStyle {
  color?: string
  fontFamily?: string
  fontSize?: number
  bold?: boolean
  italic?: boolean
  align?: 'left' | 'center' | 'right'
  uppercase?: boolean
  letterSpacing?: number
  lineHeight?: number
}

export interface BoxStyle {
  background?: string
  borderColor?: string
  borderWidth?: number
  radius?: number
  padding?: number | { top: number; right: number; bottom: number; left: number }
  /**
   * A picture covering the box behind its content, cropped to fill it: the
   * vehicle's photo faded behind its block. Always a data URI, never a URL,
   * already washed out on the server so the text on it stays readable.
   */
  backgroundImage?: string
}

/**
 * A node's position when it has been taken out of the flow.
 *
 * Coordinates are from the top-left of the sheet, so an anchor means the same
 * thing wherever the node came from. This is what "put it where I want" is:
 * the element keeps its identity and gains a position.
 */
export interface Anchor {
  x: number
  y: number
  width?: number
  /** 1-based. Anchored nodes belong to one sheet. */
  page?: number
}

export type Node =
  | {
      kind: 'stack'
      id?: string
      gap?: number
      style?: BoxStyle
      anchor?: Anchor
      children: Node[]
    }
  | {
      kind: 'row'
      id?: string
      gap?: number
      align?: 'start' | 'center' | 'end'
      justify?: 'start' | 'center' | 'end' | 'between'
      style?: BoxStyle
      anchor?: Anchor
      children: { node: Node; width?: number | 'flex' }[]
    }
  | {
      kind: 'text'
      id?: string
      text: string
      style?: TextStyle
      /**
       * Set when a word is wider than the box the text prints in, which is a
       * long email address more often than not: the room there is, in points.
       * The word then wraps inside itself instead of running out of the box.
       */
      breakWordsAt?: number
      anchor?: Anchor
    }
  /** A fragment from the rich-text editor: notes are written in it. */
  | { kind: 'richtext'; id?: string; html: string; style?: TextStyle; anchor?: Anchor }
  | {
      kind: 'image'
      id?: string
      src: string
      maxWidth: number
      maxHeight: number
      align?: 'left' | 'center' | 'right'
      anchor?: Anchor
    }
  | {
      kind: 'table'
      id?: string
      columns: {
        key: string
        label: string
        width: number | 'flex'
        align?: 'left' | 'right'
        /** Room kept clear at the column's right edge, in points. */
        gap?: number
        /**
         * Set when a word in the column is wider than the column: the room
         * its text has, in points. A word wider than this wraps inside itself
         * instead of printing across the next column. See fitColumns.
         */
        breakWordsAt?: number
      }[]
      rows: Record<string, string>[]
      /** A second line under a cell, for a part number under its description. */
      subKey?: string
      /** Rows whose value here is truthy print struck through and dimmed. */
      strikeKey?: string
      /**
       * Rows whose value here is set are group headings: that value prints
       * bold across the whole row, and the row is never banded.
       */
      groupKey?: string
      /** Rows whose value here is truthy print bold, for a group's subtotal. */
      emphasisKey?: string
      /** Thickness of the rule under each row, in points. */
      ruleWidth?: number
      /**
       * What an unbanded row paints behind itself, normally the sheet color.
       * Every row being opaque lets rules overlap beneath both neighbours,
       * which is what keeps their visible thickness exact and seam-free.
       */
      rowBackground?: string
      style?: BoxStyle
      headerStyle?: TextStyle & BoxStyle
      rowPadding?: number
      /** Vertical padding of the column headings, in points. Unset is 6. */
      headerPadding?: number
      stripe?: string
      /**
       * Banded rows already printed above this piece of a table cut across
       * pages, so the banding carries on rather than starting over.
       */
      bandStart?: number
      /**
       * The PDF prints the column headings again at the top of each page the
       * table runs onto. Set by the equipment table; the parts and labour
       * tables print as they always have.
       */
      repeatHeader?: boolean
      /**
       * Room kept between neighbouring columns, in points, so one cell's text
       * never runs on into the next. Set by the equipment table, whose many
       * left-aligned columns touched; unset is none, as the parts and labour
       * tables have always printed.
       */
      columnGap?: number
      /**
       * A word wider than its column (a 60-character serial number) wraps
       * inside itself, without a hyphen added, instead of running across the
       * next columns and off the page. Set by the equipment table.
       */
      breakLongWords?: boolean
      anchor?: Anchor
    }
  /** Empty room, or a filled rule when it carries a color. */
  | { kind: 'spacer'; id?: string; height: number; color?: string }
  /**
   * Vector artwork: the condition map's line drawing with its marks. Drawn
   * from shapes rather than an image so it prints crisp at any size and the
   * designer's canvas and the PDF draw the same thing. It fills the width it
   * is given and keeps its aspect, so `height` is what it takes at `width`.
   */
  | {
      kind: 'drawing'
      id?: string
      width: number
      height: number
      viewBox: [number, number]
      shapes: DrawingShape[]
      anchor?: Anchor
      /** Where the view box starts on the y axis; below zero leaves a band above the shapes. */
      viewBoxY?: number
    }

export type DrawingShape =
  | {
      type: 'path'
      d: string
      stroke?: string
      strokeWidth?: number
      fill?: string
      dash?: number[]
      opacity?: number
    }
  | {
      type: 'circle'
      cx: number
      cy: number
      r: number
      stroke?: string
      strokeWidth?: number
      fill?: string
      opacity?: number
    }
  | {
      type: 'text'
      x: number
      y: number
      text: string
      size: number
      fill: string
      bold?: boolean
      anchor?: 'start' | 'middle' | 'end'
    }

/** How a block finds its place on the sheet. */
export type Placement =
  | { mode: 'flow'; order: number; column?: 'left' | 'right' }
  /** Out of the flow, at a fixed spot. */
  | { mode: 'anchored'; anchor: Anchor }
  /** Held against an edge of every sheet, the way a printed footer is. */
  | { mode: 'pinned'; edge: 'top' | 'bottom' }

export interface Block {
  /** The section this came from, and what the designer selects. */
  id: string
  label: string
  /**
   * True for a block the generator conjured rather than the layout listing
   * it, like the title strip borrowed under the header when the layout hides
   * the Document Title section. A synthetic block is glued to its neighbour:
   * nothing can be dropped between them, because there is no place in the
   * saved layout such a drop could mean.
   */
  synthetic?: boolean
  placement: Placement
  /**
   * Room the block keeps around itself in the flow, in points per edge.
   * Ignored when the block is anchored: a hand-placed block IS its position.
   */
  margin?: { top: number; right: number; bottom: number; left: number }
  style?: BoxStyle
  /**
   * Typeface, size and ink for everything in the block, set once so it is
   * inherited rather than repeated on each node. A section overriding the
   * document's font used to reach the lines it happened to be written onto and
   * miss the rest.
   */
  text?: TextStyle
  content: Node
}

export interface PageSpec {
  width: number
  height: number
  margin: { top: number; right: number; bottom: number; left: number }
  background?: string
  text: string
  muted: string
  accent: string
  fontFamily: string
  fontSize: number
}

/** The band and rail of a framed sheet: chrome the page owns, not a section. */
export interface FrameSpec {
  side: 'left' | 'right'
  railWidth: number
  bandHeight: number
  color: string
  borderColor?: string
  /** The width of the drop shadow the frame casts, in points. 0 draws none. */
  shadow: number
  /** Rounding where the rail meets the band, in points. 0 keeps the corner. */
  radius: number
}

export interface DocumentSpec {
  page: PageSpec
  frame?: FrameSpec
  blocks: Block[]
}

/**
 * A row of the flow: one block across the width, or the pair that share it.
 *
 * The pairing rule lives here so both renderers group identically. It is also
 * the unit a page break can fall between, because a two-column row is laid out
 * as one thing.
 */
export type FlowRow =
  | { type: 'single'; block: Block }
  | { type: 'pair'; left: Block[]; right: Block[] }

export function groupFlowBlocks(blocks: Block[]): FlowRow[] {
  const flow = blocks
    .filter((b) => b.placement.mode === 'flow')
    .sort((a, b) =>
      a.placement.mode === 'flow' && b.placement.mode === 'flow'
        ? a.placement.order - b.placement.order
        : 0
    )

  const rows: FlowRow[] = []
  let left: Block[] = []
  let right: Block[] = []

  const flush = () => {
    if (left.length || right.length) {
      rows.push({ type: 'pair', left, right })
      left = []
      right = []
    }
  }

  for (const block of flow) {
    const column = block.placement.mode === 'flow' ? block.placement.column : undefined
    if (column === 'left') left.push(block)
    else if (column === 'right') right.push(block)
    else {
      flush()
      rows.push({ type: 'single', block })
    }
  }
  flush()
  return rows
}

/** Walk every node in a block, so callers need no knowledge of the shapes. */
export function walk(node: Node, visit: (node: Node) => void): void {
  visit(node)
  if (node.kind === 'stack') for (const child of node.children) walk(child, visit)
  if (node.kind === 'row') for (const child of node.children) walk(child.node, visit)
}

/** Every node in a document that carries an id, keyed by it. */
export function indexNodes(spec: DocumentSpec): Map<string, Node> {
  const index = new Map<string, Node>()
  for (const block of spec.blocks) {
    walk(block.content, (node) => {
      if (node.id) index.set(node.id, node)
    })
  }
  return index
}
