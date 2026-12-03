/**
 * A condition map with a long legend, narrowed to a set width or placed in a
 * left or right column, goes on onto the next pages of the on-screen sheet
 * (share pages, portal) the way the PDF does, rather than staying whole and
 * running off the foot of the page. Every piece keeps the width and the
 * alignment, and in a column every piece stays in its lane.
 */
import { describe, expect, it } from 'vitest'
import { themeOf } from '@/features/invoice-designer/Components/designTheme'
import { buildSampleData } from '@/features/invoice-designer/Components/sample'
import { BLOCK_GAP, layoutDocument } from '@/features/invoice-designer/Render/layoutEngine'
import { sliceBlock, tableOf, type TableSplit } from '@/features/invoice-designer/Render/splitTable'
import { buildDocumentSpec } from '@/features/invoice-designer/Spec/buildSpec'
import { conditionMapForPrint } from '@/features/condition-map/Lib/print'
import type { ConditionMarkData } from '@/features/condition-map/Lib/marks'
import {
  getDefaultLayout,
  type InvoiceSection,
} from '@/features/settings/Schema/invoiceLayoutSchema'

/* eslint-disable @typescript-eslint/no-explicit-any */

const MARKS = 40

const mark = (i: number): ConditionMarkData => ({
  id: `m${i}`,
  vehicleId: 'v',
  inspectionId: null,
  inspectionItemId: null,
  serviceRecordId: null,
  bodyType: 'sedan',
  view: 'left',
  panel: 'left_front_door',
  x: 0.1 + (i % 8) * 0.1,
  y: 0.5,
  kind: 'dent',
  severity: 'minor',
  note: `Dent number ${i} along the lower edge of the door`,
  imageUrls: [],
  recordedAt: '2026-09-01T00:00:00Z',
  resolvedAt: null,
})

const conditionMap = conditionMapForPrint({
  bodyType: 'sedan',
  marks: Array.from({ length: MARKS }, (_, i) => mark(i)),
  includePrevious: false,
  labels: {
    views: { top: 'Top', left: 'Left', right: 'Right', front: 'Front', rear: 'Rear' },
    panels: { left_front_door: 'Left front door' },
    kinds: { dent: 'Dent' },
    severities: { minor: 'Minor' },
    previous: 'earlier',
  },
  width: 515,
})

function specWith(patch: Record<string, Partial<InvoiceSection>>) {
  const layout = getDefaultLayout('work_order')
  layout.sections = layout.sections.map((s) => {
    const base = s.id === 'condition_map' ? { ...s, visible: true } : s
    return patch[s.id] ? { ...base, ...patch[s.id] } : base
  })
  const data = buildSampleData(
    { name: 'Shop', address: 'A road', phone: '555', email: 's@example.com', logoUrl: '' } as any,
    [],
    ((key: string) => key) as any,
    {},
    'work_order'
  )
  return buildDocumentSpec(layout, themeOf({} as any, layout), {
    ...data,
    conditionMap: conditionMap ?? undefined,
  })
}

/** What the browser would measure: a 300 point head (the drawing), 24 points a row. */
const measured: TableSplit = { head: 300, header: 18, rows: Array(MARKS).fill(24), tail: 2 }

/** Heights as measured; `crowded` makes the concerns most of page one. */
const heightOf = (crowded: boolean) => (id: string) =>
  id === 'condition_map' ? 300 + MARKS * 24 + 2 : crowded && id === 'concerns' ? 500 : 40

function cut(spec: ReturnType<typeof specWith>, crowded = false) {
  return layoutDocument(spec, heightOf(crowded), {
    splitOf: (id) => (id === 'condition_map' ? measured : null),
  }).rows.filter((r) => r.slice)
}

/** Every piece ends above the foot of its sheet. */
function expectInsidePages(spec: ReturnType<typeof specWith>, pieces: ReturnType<typeof cut>) {
  for (const piece of pieces) {
    expect(piece.y + piece.height).toBeLessThanOrEqual(spec.page.height - spec.page.margin.bottom)
  }
}

const mapBlock = (spec: ReturnType<typeof specWith>) =>
  spec.blocks.find((b) => b.id === 'condition_map') as any

function expectEveryRowOnce(pieces: ReturnType<typeof cut>) {
  expect(pieces.length).toBeGreaterThan(1)
  let next = 0
  for (const [i, piece] of pieces.entries()) {
    expect(piece.slice?.from).toBe(next)
    expect(piece.page).toBe(pieces[0].page + i)
    next = piece.slice?.to ?? next
  }
  expect(next).toBe(MARKS)
}

describe('a narrowed condition map with a long legend', () => {
  const spec = specWith({ condition_map: { style: { width: 260, align: 'right' } } })

  it('is cut between legend rows across pages', () => {
    expect(tableOf(mapBlock(spec).content)?.rows).toHaveLength(MARKS)
    expectEveryRowOnce(cut(spec))
  })

  it('starts on the next page when too little room is left for the drawing, and is still cut', () => {
    const pieces = cut(spec, true)
    expect(pieces[0].page).toBe(2)
    expectEveryRowOnce(pieces)
    expectInsidePages(spec, pieces)
  })

  it('keeps its width and alignment on every piece', () => {
    for (const piece of cut(spec)) {
      const content = sliceBlock(mapBlock(spec), piece.slice!).content as any
      expect(content.kind).toBe('row')
      expect(content.justify).toBe('end')
      expect(content.children[0].width).toBe(260)
      const inner = content.children[0].node
      const table = inner.kind === 'table' ? inner : inner.children.at(-1)
      expect(table.rows).toHaveLength(piece.slice!.to - piece.slice!.from)
      // The drawing prints with the first piece only.
      expect(inner.kind === 'stack').toBe(piece.slice!.first)
    }
  })
})

describe.each(['left', 'right'] as const)('a condition map in the %s column', (column) => {
  const other = column === 'left' ? 'right' : 'left'
  // The job details beside it, in the other lane.
  const spec = specWith({
    condition_map: { column },
    job_details: { visible: true, column: other, order: 10_000 },
  })
  // Placed right after the map, so the two share a row.
  const order = (spec.blocks.find((b) => b.id === 'condition_map')!.placement as any).order
  ;(spec.blocks.find((b) => b.id === 'job_details')!.placement as any).order = order + 0.5
  spec.blocks.sort((a: any, b: any) => (a.placement.order ?? 0) - (b.placement.order ?? 0))

  it('goes on in its own lane on the next pages', () => {
    const pieces = cut(spec)
    expectEveryRowOnce(pieces)
    for (const piece of pieces) expect(piece.lane?.side).toBe(column)
  })

  it('moves to the next page when too little room is left there, and is still cut', () => {
    const pieces = cut(spec, true)
    expect(pieces[0].page).toBe(2)
    expectEveryRowOnce(pieces)
    expectInsidePages(spec, pieces)
    for (const piece of pieces) expect(piece.lane?.side).toBe(column)
  })

  it('prints the block beside it once, on the first page', () => {
    const layout = layoutDocument(
      spec,
      (id) => (id === 'condition_map' ? 300 + MARKS * 24 + 2 : 40),
      { splitOf: (id) => (id === 'condition_map' ? measured : null) }
    )
    const pieces = layout.rows.filter((r) => r.slice)
    const beside = layout.rects.get('job_details')!
    expect(beside.page).toBe(pieces[0].page)
    const map = layout.rects.get('condition_map')!
    const contentWidth = 595 - spec.page.margin.left - spec.page.margin.right
    expect(map.width).toBeCloseTo((contentWidth - BLOCK_GAP) / 2)
    expect(map.x < beside.x).toBe(column === 'left')
  })
})

/**
 * The map sharing its column with other blocks: the customer above it, the
 * vehicle under it, the job details in the other column.
 */
describe.each([
  ['left', true, false],
  ['left', false, true],
  ['left', true, true],
  ['right', true, false],
  ['right', false, true],
  ['right', true, true],
] as const)('a condition map in the %s column, block above: %s, block below: %s', (column, above, below) => {
  const other = column === 'left' ? 'right' : 'left'
  const spec = specWith({
    condition_map: { column },
    customer: { column },
    vehicle: { column },
    job_details: { visible: true, column: other },
  })
  // Side by side, in this order: customer, map, vehicle in one column, the
  // job details in the other; a block left out moves far down the sheet.
  const order = (spec.blocks.find((b) => b.id === 'condition_map')!.placement as any).order
  const at: Record<string, number> = {
    customer: above ? order - 0.3 : 1e6,
    vehicle: below ? order + 0.2 : 1e6 + 1,
    job_details: order + 0.3,
  }
  for (const b of spec.blocks) if (b.id in at) (b.placement as any).order = at[b.id]

  const layout = (heights: Record<string, number> = {}) =>
    layoutDocument(spec, (id) => heights[id] ?? heightOf(false)(id), {
      splitOf: (id) => (id === 'condition_map' ? measured : null),
    })
  const pieces = (l: ReturnType<typeof layout>) =>
    l.rows.filter((r) => r.lane?.cut === 'condition_map' && r.slice)

  it('goes on in its lane with every legend row once, nothing past a page foot', () => {
    const l = layout()
    const cut = pieces(l)
    expectEveryRowOnce(cut)
    expectInsidePages(spec, cut)
    for (const r of cut) expect(r.lane?.side).toBe(column)
    // The job details stay in the other column.
    expect(l.rows.find((r) => r.lane?.ids[0] === 'job_details')?.lane?.side).toBe(other)
  })

  it('keeps the block above over its first piece and the one below under its last', () => {
    const l = layout()
    const cut = pieces(l)
    const map = l.rects.get('condition_map')!
    if (above) {
      const customer = l.rects.get('customer')!
      expect(customer.page).toBe(cut[0].page)
      expect(customer.x).toBe(map.x)
      expect(customer.y + customer.height).toBeLessThan(map.y)
    }
    // The column's rows in reading order: what it holds, top to bottom.
    const order = l.rows
      .filter((r) => r.lane?.side === column)
      .sort((a, b) => a.page - b.page || a.y - b.y)
      .map((r) => r.lane?.ids[0])
    expect(order).toEqual([
      ...(above ? ['customer'] : []),
      ...cut.map(() => 'condition_map'),
      ...(below ? ['vehicle'] : []),
    ])
    const last = cut[cut.length - 1]
    if (below) {
      const vehicle = l.rects.get('vehicle')!
      expect(vehicle.x).toBe(map.x)
      // Under the table's last rows on its page, or on the next one when the
      // last piece leaves too little room.
      if (vehicle.page === last.page) expect(vehicle.y).toBeGreaterThan(last.y + last.height)
      else expect(vehicle.page).toBe(last.page + 1)
    }
    // The other column prints once, beside the first piece.
    expect(l.rects.get('job_details')!.page).toBe(cut[0].page)
  })

  if (below) {
    it('moves the block below to a fresh page when it does not fit under the last piece', () => {
      const l = layout({ vehicle: 700 })
      const cut = pieces(l)
      const vehicle = l.rects.get('vehicle')!
      expect(vehicle.page).toBe(cut[cut.length - 1].page + 1)
      const spill = l.rows.find((r) => r.lane?.ids.includes('vehicle'))!
      expect(spill.slice).toBeUndefined()
      expect(spill.page).toBe(vehicle.page)
      expect(l.rects.get('condition_map')!.x).toBe(vehicle.x)
    })
  }
})

/**
 * A box placed by hand on a sheet the cut map's column goes on to: the
 * table's piece starts under it, and the block below the map steps past it,
 * as the flow does around such a box.
 */
describe.each([
  'left',
  'right',
] as const)('a box placed on a later page beside the %s-column map', (column) => {
  const other = column === 'left' ? 'right' : 'left'
  const build = () => {
    const spec = specWith({
      condition_map: { column },
      customer: { column },
      vehicle: { column },
      job_details: { visible: true, column: other },
    })
    const order = (spec.blocks.find((b) => b.id === 'condition_map')!.placement as any).order
    const at: Record<string, number> = {
      customer: order - 0.3,
      vehicle: order + 0.2,
      job_details: order + 0.3,
    }
    for (const b of spec.blocks) if (b.id in at) (b.placement as any).order = at[b.id]
    return spec
  }
  const STAMP = 80
  const layoutWith = (
    spec: ReturnType<typeof specWith>,
    anchor?: any,
    heights: Record<string, number> = {}
  ) => {
    if (anchor) {
      spec.blocks.push({
        id: 'stamp',
        label: 'stamp',
        placement: { mode: 'anchored', anchor },
        content: { kind: 'text', text: 'Stamp' },
      } as any)
    }
    const height = (id: string) => (id === 'stamp' ? STAMP : (heights[id] ?? heightOf(false)(id)))
    return layoutDocument(spec, height, {
      splitOf: (id) => (id === 'condition_map' ? measured : null),
    })
  }
  const pieces = (l: ReturnType<typeof layoutWith>) =>
    l.rows.filter((r) => r.lane?.cut === 'condition_map' && r.slice)
  const overlaps = (a: any, b: any) =>
    a.page === b.page &&
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y

  it('starts a later piece of the table under the box', () => {
    const plain = build()
    const before = pieces(layoutWith(plain))
    const spec = build()
    const map = layoutWith(plain).rects.get('condition_map')!
    const box = { x: map.x, y: before[1].y, width: map.width, page: before[1].page }
    const l = layoutWith(spec, box)
    const cut = pieces(l)
    expectEveryRowOnce(cut)
    expectInsidePages(spec, cut)
    const second = cut.find((r) => r.page === box.page)!
    expect(second.y).toBeGreaterThanOrEqual(box.y + STAMP)
  })

  it('steps the block below the map past the box, in its column', () => {
    const plain = build()
    const first = layoutWith(plain)
    const last = pieces(first).at(-1)!
    const vehicleBefore = first.rects.get('vehicle')!
    // A box right where the vehicle would print, under the last piece.
    const box = {
      x: vehicleBefore.x,
      y: vehicleBefore.y - 4,
      width: vehicleBefore.width,
      page: vehicleBefore.page,
    }
    expect(vehicleBefore.page).toBe(last.page)
    const spec = build()
    const l = layoutWith(spec, box)
    const vehicle = l.rects.get('vehicle')!
    const stamp = { ...box, height: STAMP }
    expect(overlaps(vehicle, stamp)).toBe(false)
    expect(vehicle.x).toBe(vehicleBefore.x)
    // Drawn where the layout put it: its row starts at the block's top.
    const row = l.rows.find((r) => r.lane?.ids[0] === 'vehicle')!
    expect(row.page).toBe(vehicle.page)
    expect(row.y).toBe(vehicle.y)
    expect(row.y + row.height).toBeLessThanOrEqual(spec.page.height - spec.page.margin.bottom)
  })

  it('moves the block below on again when a box on its fresh page pushes it past the foot', () => {
    const tall = { vehicle: 700 }
    const plain = layoutWith(build(), undefined, tall)
    const moved = plain.rects.get('vehicle')!
    // It already moved to a fresh page of its own, under no piece of the table.
    expect(moved.page).toBe(pieces(plain).at(-1)!.page + 1)
    // A box at the top of that page, where the vehicle would start.
    const box = { x: moved.x, y: moved.y, width: moved.width, page: moved.page }
    const spec = build()
    const l = layoutWith(spec, box, tall)
    const vehicle = l.rects.get('vehicle')!
    expect(vehicle.page).toBe(moved.page + 1)
    expect(overlaps(vehicle, { ...box, height: STAMP })).toBe(false)
    expect(vehicle.y + vehicle.height).toBeLessThanOrEqual(
      spec.page.height - spec.page.margin.bottom
    )
  })

  it('stops the first piece above a box midway down its page and goes on under it', () => {
    const plain = build()
    const first = pieces(layoutWith(plain))[0]
    const map = layoutWith(plain).rects.get('condition_map')!
    // Below the drawing and one legend row, well above the foot.
    const box = {
      x: map.x,
      y: Math.round(first.y + measured.head + 24 + BLOCK_GAP + 2),
      width: map.width,
      page: first.page,
    }
    expect(box.y + STAMP + BLOCK_GAP + measured.header + 24).toBeLessThan(first.y + first.height)
    const spec = build()
    const l = layoutWith(spec, box)
    const cut = pieces(l)
    // Every legend row once, in order.
    let next = 0
    for (const piece of cut) {
      expect(piece.slice?.from).toBe(next)
      next = piece.slice?.to ?? next
    }
    expect(next).toBe(MARKS)
    expectInsidePages(spec, cut)
    // No piece over the box, and the table goes on under it on the same page.
    const stamp = { ...box, height: STAMP }
    for (const piece of cut) {
      expect(overlaps({ x: map.x, width: map.width, ...piece }, stamp)).toBe(false)
    }
    expect(cut.some((piece) => piece.page === box.page && piece.y >= box.y + STAMP)).toBe(true)
    expect(cut[0].page).toBe(box.page)
    expect(cut[0].y + cut[0].height).toBeLessThanOrEqual(box.y)
  })
})
