// @vitest-environment node
/**
 * A note on a printed document wraps between words only. A note typed with
 * two spaces after a full stop, or a line break after a space, ended lines
 * with a hyphen that was never typed ("worn-" over the next line), which reads
 * as a word cut across two lines. Every line now holds whole words, as typed,
 * and starts at the column's edge.
 */
import { Document, Page, renderToBuffer } from '@react-pdf/renderer'
import { getDocumentProxy } from 'unpdf'
import { describe, expect, it } from 'vitest'
import '@/features/vehicles/Components/invoice-pdf/fonts'
import { RenderNodePdf } from '@/features/invoice-designer/Pdf/renderPdf'
import type { Node } from '@/features/invoice-designer/Spec/documentSpec'

const NOTE = [
  'Front brake pads are worn down to about three millimetres.  The discs show heavy scoring on both sides.',
  'We recommend replacing discs and pads together at the next visit.  Otherwise the braking will continue to deteriorate. ',
  'Knocking noise from the rear suspension bushings,  checked on the ramp.',
].join('\n')

const findings = (notes: string): Node => ({
  kind: 'table',
  columns: [
    { key: 'severity', label: 'Severity', width: 80 },
    { key: 'description', label: 'Description', width: 'flex' },
    { key: 'notes', label: 'Notes', width: 'flex' },
  ],
  rows: [{ severity: 'Needs Work', description: 'Brakes', notes }],
})

async function linesOf(node: Node) {
  const buffer = await renderToBuffer(
    <Document>
      <Page size="A4" style={{ padding: 40 }}>
        <RenderNodePdf node={node} base={{ fontSize: 9, fontFamily: 'Roboto', color: '#111827' }} />
      </Page>
    </Document>
  )
  const pdf = await getDocumentProxy(new Uint8Array(buffer))
  const content = await (await pdf.getPage(1)).getTextContent()
  return (content.items as { str: string; transform: number[] }[])
    .filter((item) => item.str.trim())
    .map((item) => ({ str: item.str, x: item.transform[4] }))
}

describe('a note printed in a column', () => {
  it('breaks lines between words only, with no hyphen added', async () => {
    const typed = new Set(NOTE.split(/\s+/))
    const lines = await linesOf(findings(NOTE))
    const noteLines = lines.filter(
      (l) => !['Severity', 'Description', 'Notes', 'Needs Work', 'Brakes'].includes(l.str)
    )
    // The note wrapped, so there are line ends to get wrong.
    expect(noteLines.length).toBeGreaterThan(4)
    for (const line of noteLines) {
      for (const word of line.str.trim().split(/\s+/)) expect(typed).toContain(word)
    }
    // Every line starts at the column's edge, not after a run of spaces.
    const left = Math.min(...noteLines.map((l) => l.x))
    for (const line of noteLines) expect(line.x).toBeCloseTo(left, 0)
  })
})
