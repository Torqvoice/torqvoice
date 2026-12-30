// @vitest-environment node
/** A long email address stays inside the customer's box on paper instead of running out of it. */
import { Document, Page, renderToBuffer } from '@react-pdf/renderer'
import { getDocumentProxy } from 'unpdf'
import { describe, expect, it } from 'vitest'
import '@/features/vehicles/Components/invoice-pdf/fonts'
import { nodeHeight } from '@/features/invoice-designer/Pdf/estimateHeights'
import { RenderNodePdf } from '@/features/invoice-designer/Pdf/renderPdf'
import { buildInvoicePrintSpec } from '@/features/invoice-designer/Pdf/buildInvoicePrint'
import { getDefaultInvoiceLayout } from '@/features/settings/Schema/invoiceLayoutSchema'
import type { InvoiceData } from '@/features/vehicles/Components/invoice-pdf/types'

const LANE = 251.5

function customerBox(email: string) {
  const spec = buildInvoicePrintSpec({
    data: {
      id: 'svc_12345678',
      title: 'Brakes',
      type: 'repair',
      serviceDate: new Date('2026-08-14T10:00:00Z'),
      partItems: [],
      laborItems: [],
      subtotal: 0,
      taxRate: 0,
      totalAmount: 0,
      cost: 0,
      vehicle: null,
      customer: { name: 'Alex Carter', email, phone: null, address: null, company: null },
    } as unknown as InvoiceData,
    template: { layoutConfig: { ...getDefaultInvoiceLayout(), version: 3 } },
  })
  return spec.blocks.find((b) => b.id === 'customer')!.content
}

async function print(email: string) {
  const buffer = await renderToBuffer(
    <Document>
      <Page size={[LANE, 400]}>
        <RenderNodePdf
          node={customerBox(email)}
          base={{ fontSize: 9, fontFamily: 'Helvetica', color: '#111827' }}
        />
      </Page>
    </Document>
  )
  const page = await (await getDocumentProxy(new Uint8Array(buffer))).getPage(1)
  const { items } = await page.getTextContent()
  return items.flatMap((item) =>
    'str' in item && item.str.trim()
      ? [{ str: item.str, right: item.transform[4] + item.width }]
      : []
  )
}

describe('an email address in the customer box', () => {
  const long = 'accounts.payable.department@international-transportation-logistics.example.com'

  it('wraps inside the box when it is wider than the box, as typed', async () => {
    const items = await print(long)
    for (const item of items) expect(item.right).toBeLessThanOrEqual(LANE - 10 + 0.5)
    expect(items.map((item) => item.str.trim()).join('')).toContain(long)
  })

  it('takes the height it prints at, so the box below is not covered', () => {
    const base = { fontSize: 9, fontFamily: 'Helvetica' }
    const one = nodeHeight(customerBox('alex@example.com'), LANE, base)
    expect(nodeHeight(customerBox(long), LANE, base)).toBeGreaterThan(one + 9)
  })

  it('leaves an ordinary address alone', () => {
    expect(JSON.stringify(customerBox('alex@example.com'))).not.toContain('breakWordsAt')
  })
})
