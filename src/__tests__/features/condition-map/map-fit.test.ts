/**
 * The condition map fits the room it is given: across the row by default, a
 * set width makes the whole block (drawing and legend) that wide on the side
 * the alignment picks, and in a left or right column it is drawn at the
 * column's width rather than shrunk inside a box of the full-width height.
 */
import { describe, expect, it } from 'vitest'
import { themeOf } from '@/features/invoice-designer/Components/designTheme'
import { buildSampleData } from '@/features/invoice-designer/Components/sample'
import { BLOCK_GAP } from '@/features/invoice-designer/Render/layoutEngine'
import { buildDocumentSpec } from '@/features/invoice-designer/Spec/buildSpec'
import {
  COLUMN_ELIGIBLE_SECTIONS,
  FULL_WIDTH_ONLY_SECTIONS,
  getDefaultLayout,
  type InvoiceSection,
} from '@/features/settings/Schema/invoiceLayoutSchema'

/* eslint-disable @typescript-eslint/no-explicit-any */

const sample = () =>
  buildSampleData(
    { name: 'Shop', address: 'A road', phone: '555', email: 's@example.com', logoUrl: '' } as any,
    [],
    ((key: string) => key) as any,
    {},
    'work_order'
  )

function mapWith(patch: Partial<InvoiceSection>) {
  const layout = getDefaultLayout('work_order')
  layout.sections = layout.sections.map((s) =>
    s.id === 'condition_map' ? { ...s, visible: true, ...patch } : s
  )
  const theme = themeOf({} as any, layout)
  const spec = buildDocumentSpec(layout, theme, sample()) as any
  const contentWidth = 595 - theme.margin * 2
  return { content: spec.blocks.find((b: any) => b.id === 'condition_map').content, contentWidth }
}

function find(node: any, kind: string): any {
  if (!node || typeof node !== 'object') return null
  if (node.kind === kind) return node
  for (const child of node.children ?? []) {
    const hit = find(child.node ?? child, kind)
    if (hit) return hit
  }
  return null
}

describe('the condition map fits its box', () => {
  it('can be placed in a left or right column', () => {
    expect(COLUMN_ELIGIBLE_SECTIONS.has('condition_map')).toBe(true)
    expect(FULL_WIDTH_ONLY_SECTIONS.has('condition_map')).toBe(false)
  })

  it('spans the row by default', () => {
    const { content, contentWidth } = mapWith({})
    expect(content.kind).toBe('stack')
    expect(find(content, 'drawing').width).toBe(contentWidth)
  })

  it.each([
    ['left', 'start'],
    ['center', 'center'],
    ['right', 'end'],
  ] as const)('with a set width, drawing and legend sit %s at that width', (align, justify) => {
    const { content } = mapWith({ style: { width: 260, align } })
    expect(content.kind).toBe('row')
    expect(content.justify).toBe(justify)
    expect(content.children).toHaveLength(1)
    expect(content.children[0].width).toBe(260)
    // The legend is inside the narrowed box, not across the row under it.
    const box = content.children[0].node
    expect(find(box, 'drawing').width).toBe(260)
    expect(find(box, 'table')).not.toBeNull()
  })

  it.each([
    'left',
    'right',
  ] as const)('in the %s column it is drawn at the column width', (column) => {
    const full = mapWith({})
    const { content, contentWidth } = mapWith({ column })
    const lane = (contentWidth - BLOCK_GAP) / 2
    const drawing = find(content, 'drawing')
    expect(drawing.width).toBe(lane)
    // Shorter in proportion, so no empty band above and below the views.
    expect(drawing.height).toBeLessThan(find(full.content, 'drawing').height * 0.6)
    // The legend still leaves the area and the note room to read.
    const table = find(content, 'table')
    const fixed = table.columns
      .filter((c: any) => c.width !== 'flex')
      .reduce((sum: number, c: any) => sum + c.width, 0)
    const flex = table.columns.filter((c: any) => c.width === 'flex').length
    expect((lane - fixed) / flex).toBeGreaterThan(60)
  })
})
