// @vitest-environment node
/**
 * The parts usage page of the report PDF.
 *
 * Three oil changes of 4.4 l came to 13.200000000000001 on the screen, in the
 * PDF and in the CSV file.
 */
import { renderToBuffer } from '@react-pdf/renderer'
import { extractText, getDocumentProxy } from 'unpdf'
import { expect, it } from 'vitest'
import { ReportPDF } from '@/features/reports/Components/ReportPDF'
import { pdfFontsReady } from '@/features/vehicles/Components/invoice-pdf/fonts'

it('prints 4.4 l three times over as 13.2', async () => {
  await pdfFontsReady()
  const used = 4.4 + 4.4 + 4.4
  const buffer = await renderToBuffer(
    <ReportPDF
      dateRange="01/12/2026 – 31/12/2026"
      currencyCode="GBP"
      primaryColor="#d97706"
      labels={{}}
      partsData={{
        parts: [
          {
            name: 'Engine oil',
            partNumber: null,
            usageCount: 3,
            totalQuantity: used,
            totalRevenue: 132,
            totalCost: 66,
            netProfit: 66,
          },
        ],
        totalPartsRevenue: 132,
        totalPartsCost: 66,
        totalPartsNetProfit: 66,
        totalPartsUsed: used,
      }}
    />
  )
  const { text } = await extractText(await getDocumentProxy(new Uint8Array(buffer)), {
    mergePages: true,
  })

  expect(text).toMatch(/PARTS USED\s+13\.2\s/i)
  expect(text).toMatch(/Engine oil\s+-\s+3\s+13\.2\s/)
})
