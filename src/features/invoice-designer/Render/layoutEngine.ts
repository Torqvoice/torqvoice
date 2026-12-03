import { groupFlowBlocks, type Block, type DocumentSpec, type FlowRow } from '../Spec/documentSpec'
import type { TableSlice, TableSplit } from './splitTable'

/**
 * Where everything on the sheet goes, computed rather than measured.
 *
 * The browser measures how tall each block is at the width it prints at; from
 * those heights this lays the document out in plain numbers: which page a row
 * falls on, where it sits, and how the flow steps around anything placed by
 * hand. Because the geometry is computed, the editor can re-run it with a
 * hypothetical — a lifted block, the space a drag would take — and show the
 * page adapting before anything is committed.
 */

export const BLOCK_GAP = 14
/** A runaway anchor cannot conjure endless sheets. */
const MAX_PAGES = 8

export interface PlacedRect {
  /** 1-based sheet, or -1 for a block that repeats on every sheet. */
  page: number
  x: number
  y: number
  width: number
  height: number
}

export interface PlacedRow {
  /** Position among the flow rows, which is what a drop inserts before. */
  index: number
  row: FlowRow
  page: number
  y: number
  height: number
  /** Headroom above each lane of a pair where a placed block pushed it down. */
  laneOffsets: { left: number; right: number }
  /** One piece of a table cut across pages: which of its rows this row draws. */
  slice?: TableSlice
  /**
   * In a pair whose lane holds a table cut across sheets, each block of the
   * pair, and each piece of the table, is a row of its own: its lane, the
   * block it draws, and which block of the pair is the cut table.
   */
  lane?: { side: 'left' | 'right'; ids: string[]; cut: string }
}

/**
 * Taller than this, a table that does not fit is cut between its rows; a
 * shorter one moves whole to the next sheet. The PDF draws with the same
 * rule (SpecPdf), so both cut the same tables.
 */
export const SPLIT_MIN_HEIGHT = 300

/** A line a drop can go into: before the row at `index`, or past the end. */
export interface GapLine {
  index: number
  page: number
  y: number
}

export interface LayoutOptions {
  /** A block held by the pointer: laid out as absent, so its slot closes. */
  liftedId?: string
  /** The space the held block would take, displacing the flow live. */
  band?: { page: number; x: number; y: number; width: number; height: number }
  /** Room opened before this flow row, previewing an insertion. */
  gapInsert?: { index: number; height: number }
  /**
   * The measured rows of a full-width block's table, for a sheet that cuts
   * long tables across pages. Left out, every block moves whole, which is
   * what the designer canvas and the PDF's own layout ask for.
   */
  splitOf?: (id: string) => TableSplit | null
}

export interface DocumentLayout {
  rows: PlacedRow[]
  gaps: GapLine[]
  /** Every block's computed rectangle, keyed by block id. */
  rects: Map<string, PlacedRect>
  pageCount: number
  contentWidth: number
  colWidth: number
}

interface Band {
  x: number
  width: number
  start: number
  end: number
}

const overlaps = (aStart: number, aSize: number, bStart: number, bSize: number) =>
  aStart < bStart + bSize && aStart + aSize > bStart

const NO_MARGIN = { top: 0, right: 0, bottom: 0, left: 0 }

/** The room a block keeps around itself in the flow. */
export const marginOf = (block: Block) => block.margin ?? NO_MARGIN

export function layoutDocument(
  spec: DocumentSpec,
  heightOf: (id: string) => number,
  opts: LayoutOptions = {}
): DocumentLayout {
  const { page } = spec
  const contentWidth = page.width - page.margin.left - page.margin.right
  const colWidth = (contentWidth - BLOCK_GAP) / 2

  const blocks = spec.blocks.filter((b) => b.id !== opts.liftedId)
  const flowRows = groupFlowBlocks(blocks)
  const anchored = blocks.filter((b) => b.placement.mode === 'anchored')
  const pinned = blocks.filter((b) => b.placement.mode === 'pinned')

  const rects = new Map<string, PlacedRect>()

  // The foot of the sheet the pinned blocks own; the flow stops above it.
  const pinnedHeight = pinned.reduce((max, b) => Math.max(max, heightOf(b.id)), 0)
  const flowLimit = pinned.length
    ? page.height - page.margin.bottom / 2 - pinnedHeight - BLOCK_GAP
    : page.height - page.margin.bottom
  // The framed letterhead's band only exists on the first sheet, so later
  // sheets start at the plain margin.
  const flowTop = (p: number) => (p === 1 ? page.margin.top : page.margin.bottom)

  // The vertical bands the flow must leave open: blocks placed by hand, and
  // the live drag when there is one. This is what "make room" is.
  const bandsByPage = new Map<number, Band[]>()
  const addBand = (p: number, x: number, y: number, width: number, height: number) => {
    if (height <= 0) return
    if (!overlaps(x, width, page.margin.left, contentWidth)) return
    const list = bandsByPage.get(p) ?? []
    list.push({ x, width, start: y - BLOCK_GAP, end: y + height + BLOCK_GAP })
    bandsByPage.set(p, list)
  }
  for (const b of anchored) {
    if (b.placement.mode !== 'anchored') continue
    const a = b.placement.anchor
    addBand(a.page ?? 1, a.x, a.y, a.width ?? contentWidth, heightOf(b.id))
  }
  if (opts.band) {
    addBand(opts.band.page, opts.band.x, opts.band.y, opts.band.width, opts.band.height)
  }
  for (const list of bandsByPage.values()) list.sort((a, b) => a.start - b.start)

  /** The top a thing of this width can start at, once past every band. */
  const clearOf = (p: number, y: number, height: number, x: number, width: number) => {
    let top = y
    for (const band of bandsByPage.get(p) ?? []) {
      if (!overlaps(band.x, band.width, x, width)) continue
      if (band.start < top + height && band.end > top) top = band.end
    }
    return top
  }

  /** A block's outer height in the flow: its content plus the room it keeps. */
  const outerHeight = (block: Block) => {
    const m = marginOf(block)
    return m.top + heightOf(block.id) + m.bottom
  }

  const laneHeight = (laneBlocks: Block[]) =>
    laneBlocks.reduce((sum, b, i) => sum + outerHeight(b) + (i ? BLOCK_GAP : 0), 0)

  const laneX = (side: 'left' | 'right') =>
    side === 'left' ? page.margin.left : page.margin.left + colWidth + BLOCK_GAP

  /** Place one row at or below `y` on page `p`, stepping lanes past bands. */
  const placeAt = (p: number, y: number, row: FlowRow) => {
    if (row.type === 'single') {
      const height = outerHeight(row.block)
      const top = clearOf(p, y, height, page.margin.left, contentWidth)
      return { top, height, bottom: top + height, laneOffsets: { left: 0, right: 0 } }
    }
    const leftH = laneHeight(row.left)
    const rightH = laneHeight(row.right)
    const top = Math.min(
      leftH ? clearOf(p, y, leftH, laneX('left'), colWidth) : Infinity,
      rightH ? clearOf(p, y, rightH, laneX('right'), colWidth) : Infinity
    )
    const start = Number.isFinite(top) ? top : y
    const leftTop = leftH ? clearOf(p, start, leftH, laneX('left'), colWidth) : start
    const rightTop = rightH ? clearOf(p, start, rightH, laneX('right'), colWidth) : start
    const bottom = Math.max(leftTop + leftH, rightTop + rightH, start)
    return {
      top: start,
      height: bottom - start,
      bottom,
      laneOffsets: { left: leftTop - start, right: rightTop - start },
    }
  }

  const placedRows: PlacedRow[] = []
  const gaps: GapLine[] = []
  let p = 1
  let y = flowTop(1)

  /** How far down a piece starting at `top` may reach: the foot, or the first placed box below it. */
  const roomFrom = (p: number, top: number, x: number, width: number) => {
    let limit = flowLimit
    for (const band of bandsByPage.get(p) ?? []) {
      if (band.start >= top && overlaps(band.x, band.width, x, width)) {
        limit = Math.min(limit, band.start)
      }
    }
    return limit
  }

  /**
   * A block's table cut across sheets, from `start` on the current sheet, in
   * a strip `x`..`x + width`: each piece's sheet, top, height and rows. A
   * piece stops above a box placed by hand and the table goes on under the
   * box, or on the next sheet. Leaves `p` on the sheet of the last piece.
   */
  const cut = (
    split: TableSplit,
    m: { top: number; bottom: number },
    start: number,
    x: number,
    width: number
  ) => {
    const pieces: { page: number; top: number; used: number; slice: TableSlice }[] = []
    let from = 0
    let top = start
    let first = true
    while (from < split.rows.length) {
      let used = first ? m.top + split.head : split.header
      let to = from
      const limit = roomFrom(p, top, x, width)
      // On the last sheet the engine allows, the rest prints there whatever it takes.
      while (to < split.rows.length && (p >= MAX_PAGES || top + used + split.rows[to] <= limit)) {
        used += split.rows[to]
        to += 1
      }
      if (to === from && limit < flowLimit) {
        // A box in the way before even one row: start again under it.
        top = clearOf(p, top, used + split.rows[to], x, width)
        continue
      }
      if (to === from) {
        // Not even one row fits here: a fresh sheet, unless this is one.
        const fresh = top <= flowTop(p) + 0.5 && !placedRows.some((r) => r.page === p)
        if (!fresh && p < MAX_PAGES) {
          p += 1
          top = clearOf(p, flowTop(p), used, x, width)
          continue
        }
        used += split.rows[to]
        to += 1
      }
      const last = to === split.rows.length
      if (last) used += split.tail + m.bottom
      pieces.push({ page: p, top, used, slice: { from, to, first } })
      from = to
      first = false
      if (last) break
      if (limit < flowLimit && p < MAX_PAGES) {
        // Stopped by a box: the next piece goes on under it, on this sheet if it fits.
        top = clearOf(p, top + used, split.header + split.rows[to], x, width)
        continue
      }
      p += 1
      top = clearOf(p, flowTop(p), split.header, x, width)
    }
    return pieces
  }

  flowRows.forEach((row, index) => {
    if (opts.gapInsert?.index === index) y += opts.gapInsert.height + BLOCK_GAP

    let placed = placeAt(p, y, row)
    // A long table that does not fit is cut between its rows, each later
    // piece starting a sheet under its column headings again.
    const split =
      row.type === 'single' && placed.bottom > flowLimit && placed.height > SPLIT_MIN_HEIGHT
        ? opts.splitOf?.(row.block.id)
        : null
    if (split && row.type === 'single') {
      const m = marginOf(row.block)
      const pieces = cut(split, m, placed.top, page.margin.left, contentWidth)
      pieces.forEach((piece) => {
        if (piece.slice.first) {
          gaps.push({ index, page: piece.page, y: piece.top - BLOCK_GAP / 2 })
          rects.set(row.block.id, {
            page: piece.page,
            x: page.margin.left + m.left,
            y: piece.top + m.top,
            width: contentWidth - m.left - m.right,
            height: piece.used - m.top,
          })
        }
        placedRows.push({
          index,
          row,
          page: piece.page,
          y: piece.top,
          height: piece.used,
          laneOffsets: { left: 0, right: 0 },
          slice: piece.slice,
        })
      })
      const last = pieces[pieces.length - 1]
      y = last.top + last.used + BLOCK_GAP
      return
    }
    // A pair with a long table in one lane, the other lane fitting beside
    // its start: the table goes on in its lane on the next sheets. Blocks
    // above it in the lane print over its first piece, blocks below it under
    // its last. Only the lane's first table is cut. Each block, and each
    // piece of the table, keeps clear of boxes placed by hand like the flow.
    /** A lane's blocks stacked down from `top` on this sheet, each clear of placed boxes. */
    const stack = (blocks: Block[], top: number, side: 'left' | 'right') => {
      let at = top
      const tops = blocks.map((b) => {
        const t = clearOf(p, at, outerHeight(b), laneX(side), colWidth)
        at = t + outerHeight(b) + BLOCK_GAP
        return t
      })
      return { tops, next: at, bottom: blocks.length ? at - BLOCK_GAP : top }
    }
    const laneAt = (at: typeof placed) => {
      if (row.type !== 'pair' || at.bottom <= flowLimit || at.height <= SPLIT_MIN_HEIGHT) return
      for (const side of ['left', 'right'] as const) {
        const other: 'left' | 'right' = side === 'left' ? 'right' : 'left'
        const k = row[side].findIndex((b) => opts.splitOf?.(b.id))
        if (k < 0) continue
        const split = opts.splitOf?.(row[side][k].id) as TableSplit
        // Where the table starts: under the blocks above it in its lane.
        const above = stack(row[side].slice(0, k), at.top, side)
        const need = marginOf(row[side][k]).top + split.head + split.rows[0]
        const start = clearOf(p, above.next, need, laneX(side), colWidth)
        const beside = stack(row[other], at.top, other)
        if (start + need <= flowLimit && beside.bottom <= flowLimit) {
          return { side, other, k, split, above, start, beside }
        }
      }
    }
    let lane = laneAt(placed)
    // Too little room left here to start the cut: the pair moves to a fresh
    // sheet and is tried there, rather than printed whole off its foot.
    if (
      !lane &&
      row.type === 'pair' &&
      placed.bottom > flowLimit &&
      placedRows.some((r) => r.page === p) &&
      p < MAX_PAGES
    ) {
      p += 1
      y = flowTop(p)
      placed = placeAt(p, y, row)
      lane = laneAt(placed)
    }
    if (lane && row.type === 'pair') {
      const { side, other, k, split: laneSplit, above, start, beside } = lane
      const blocks = row[side]
      const table = blocks[k]
      const m = marginOf(table)
      const firstPage = p
      // One placed row per block, and per piece of the table, at the spot
      // computed here: the sheet draws each where it is told.
      const place = (
        b: Block,
        s: 'left' | 'right',
        page: number,
        top: number,
        height: number,
        slice?: TableSlice
      ) => {
        const bm = marginOf(b)
        if (!slice || slice.first) {
          rects.set(b.id, {
            page,
            x: laneX(s) + bm.left,
            y: top + bm.top,
            width: colWidth - bm.left - bm.right,
            height: slice ? height - bm.top : heightOf(b.id),
          })
        }
        placedRows.push({
          index,
          row,
          page,
          y: top,
          height,
          laneOffsets: { left: 0, right: 0 },
          slice,
          lane: { side: s, ids: [b.id], cut: table.id },
        })
      }
      gaps.push({ index, page: firstPage, y: placed.top - BLOCK_GAP / 2 })
      // The other lane, whole, beside the first piece; the blocks above the table.
      row[other].forEach((b, i) => place(b, other, firstPage, beside.tops[i], outerHeight(b)))
      blocks.slice(0, k).forEach((b, i) => place(b, side, firstPage, above.tops[i], outerHeight(b)))
      const pieces = cut(laneSplit, m, start, laneX(side), colWidth)
      for (const piece of pieces) place(table, side, piece.page, piece.top, piece.used, piece.slice)
      // The blocks below it, under its last piece; a fresh sheet when one does not fit.
      const end = pieces[pieces.length - 1]
      let afterY = end.top + end.used + BLOCK_GAP
      for (const b of blocks.slice(k + 1)) {
        const h = outerHeight(b)
        let top = clearOf(p, afterY, h, laneX(side), colWidth)
        // On to the next sheet while it does not fit, a placed box there
        // included; one taller than an empty sheet prints and overflows.
        while (top + h > flowLimit && p < MAX_PAGES) {
          p += 1
          top = clearOf(p, flowTop(p), h, laneX(side), colWidth)
          if (flowTop(p) + h > flowLimit) break
        }
        place(b, side, p, top, h)
        afterY = top + h + BLOCK_GAP
      }
      // What follows starts under the lowest thing on the last sheet.
      const onLast = placedRows.filter((r) => r.index === index && r.page === p)
      y = Math.max(...onLast.map((r) => r.y + r.height)) + BLOCK_GAP
      return
    }
    // A row that does not fit moves whole to the next sheet, unless it is
    // taller than a sheet, in which case it prints where it is and overflows.
    if (placed.bottom > flowLimit && placedRows.some((r) => r.page === p) && p < MAX_PAGES) {
      p += 1
      y = flowTop(p)
      placed = placeAt(p, y, row)
    }

    gaps.push({ index, page: p, y: placed.top - BLOCK_GAP / 2 })
    placedRows.push({
      index,
      row,
      page: p,
      y: placed.top,
      height: placed.height,
      laneOffsets: placed.laneOffsets,
    })

    if (row.type === 'single') {
      const m = marginOf(row.block)
      rects.set(row.block.id, {
        page: p,
        x: page.margin.left + m.left,
        y: placed.top + m.top,
        width: contentWidth - m.left - m.right,
        height: heightOf(row.block.id),
      })
    } else {
      for (const side of ['left', 'right'] as const) {
        let laneY = placed.top + placed.laneOffsets[side]
        for (const block of row[side]) {
          const m = marginOf(block)
          const height = heightOf(block.id)
          rects.set(block.id, {
            page: p,
            x: laneX(side) + m.left,
            y: laneY + m.top,
            width: colWidth - m.left - m.right,
            height,
          })
          laneY += outerHeight(block) + BLOCK_GAP
        }
      }
    }

    y = placed.bottom + BLOCK_GAP
  })
  gaps.push({ index: flowRows.length, page: p, y: y - BLOCK_GAP / 2 })

  for (const b of anchored) {
    if (b.placement.mode !== 'anchored') continue
    const a = b.placement.anchor
    rects.set(b.id, {
      page: a.page ?? 1,
      x: a.x,
      y: a.y,
      width: a.width ?? contentWidth,
      height: heightOf(b.id),
    })
  }
  for (const b of pinned) {
    const height = heightOf(b.id)
    rects.set(b.id, {
      page: -1,
      x: page.margin.left,
      y: page.height - page.margin.bottom / 2 - height,
      width: contentWidth,
      height,
    })
  }

  const pageCount = Math.max(1, p, ...[...rects.values()].map((r) => r.page), opts.band?.page ?? 1)

  return { rows: placedRows, gaps, rects, pageCount, contentWidth, colWidth }
}
