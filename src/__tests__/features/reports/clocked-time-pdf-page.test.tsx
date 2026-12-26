// @vitest-environment node
/** What the clocked time page of the report PDF says. */
import { renderToBuffer } from '@react-pdf/renderer'
import { extractText, getDocumentProxy } from 'unpdf'
import { expect, it } from 'vitest'
import { ReportPDF } from '@/features/reports/Components/ReportPDF'
import { pdfFontsReady } from '@/features/vehicles/Components/invoice-pdf/fonts'

const person = { color: '#3b82f6', technicianId: 't' }

it('lists each technician with their hours, efficiency and jobs, under the totals', async () => {
  await pdfFontsReady()
  const buffer = await renderToBuffer(
    <ReportPDF
      dateRange="01/01/2026 – 31/01/2026"
      currencyCode="GBP"
      primaryColor="#d97706"
      labels={{}}
      technicianTimeData={{
        technicians: [
          {
            ...person,
            techName: 'Alex',
            clockedMinutes: 330,
            billedHours: 6.6,
            efficiency: 120,
            jobsClocked: 3,
          },
          {
            ...person,
            techName: 'Robin',
            clockedMinutes: 0,
            billedHours: 2,
            efficiency: null,
            jobsClocked: 0,
          },
        ],
        totalClockedMinutes: 330,
        totalBilledHours: 8.6,
        efficiency: 156.4,
      }}
    />
  )
  const { text } = await extractText(await getDocumentProxy(new Uint8Array(buffer)), {
    mergePages: true,
  })

  expect(text).toMatch(/Alex\s+5\.5\s+6\.6\s+120%\s+3/)
  expect(text).toMatch(/Robin\s+0\.0\s+2\.0\s+No clock\s+0/)
  // Totals: the same four figures as on the screen, one technician clocked in.
  expect(text).toMatch(/5\.5[\s\S]*8\.6[\s\S]*156%/)
  expect(text).toMatch(/TECHNICIANS CLOCKED\s+1\b/i)
})
