// @vitest-environment node
/**
 * The "Show part numbers" switch on the parts and items tables.
 *
 * Unset prints the part numbers, as every layout always has; switched off,
 * the parts table drops its Part # column and the items table drops the
 * small line under each part's description.
 */
import { describe, expect, it } from 'vitest'
import { themeOf } from '@/features/invoice-designer/Components/designTheme'
import { buildSampleData } from '@/features/invoice-designer/Components/sample'
import { buildDocumentSpec } from '@/features/invoice-designer/Spec/buildSpec'
import {
  type InvoiceLayoutConfig,
  type InvoiceSection,
  mergeWithDefaults,
} from '@/features/settings/Schema/invoiceLayoutSchema'

/* eslint-disable @typescript-eslint/no-explicit-any */

const sample = () =>
  buildSampleData(
    {
      name: 'Shop',
      address: 'A road',
      phone: '555',
      email: 'shop@example.com',
      logoUrl: null,
    } as any,
    [],
    ((key: string) => key) as any,
    {},
    'invoice'
  )

function specWith(patch: (section: InvoiceSection) => Partial<InvoiceSection> | undefined) {
  const layout = mergeWithDefaults({}) as InvoiceLayoutConfig
  layout.sections = layout.sections.map((section) => ({ ...section, ...patch(section) }))
  return buildDocumentSpec(layout, themeOf({} as any, layout), sample()) as any
}

function tableOf(spec: any, id: string): any {
  const content = spec.blocks.find((block: any) => block.content?.id === id)?.content
  if (!content) return undefined
  if (content.kind === 'table') return content
  return content.children?.find((child: any) => child.kind === 'table')
}

const itemsOnly =
  (extra: Partial<InvoiceSection> = {}) =>
  (s: InvoiceSection) =>
    s.id === 'items_table'
      ? { visible: true, ...extra }
      : s.id === 'parts_table' || s.id === 'labor_table'
        ? { visible: false }
        : undefined

describe('showing part numbers on a document', () => {
  it('prints the Part # column in the parts table by default', () => {
    const table = tableOf(
      specWith(() => undefined),
      'parts_table'
    )
    expect(table.columns.map((c: any) => c.key)).toContain('ref')
    expect(table.rows.some((row: any) => row.ref && row.ref !== '-')).toBe(true)
  })

  it('leaves the Part # column out of the parts table when switched off', () => {
    const table = tableOf(
      specWith((s) => (s.id === 'parts_table' ? { partNumbers: false } : undefined)),
      'parts_table'
    )
    expect(table.columns.map((c: any) => c.key)).not.toContain('ref')
    expect(table.columns.map((c: any) => c.key)).toEqual(['desc', 'qty', 'price', 'total'])
  })

  it('prints the part number under the description in the items table by default', () => {
    const table = tableOf(specWith(itemsOnly()), 'items_table')
    expect(table.rows.some((row: any) => row.sub)).toBe(true)
  })

  it('leaves the part number out of the items table when switched off', () => {
    const table = tableOf(specWith(itemsOnly({ partNumbers: false })), 'items_table')
    expect(table.rows.length).toBeGreaterThan(0)
    expect(table.rows.every((row: any) => !row.sub)).toBe(true)
  })
})
