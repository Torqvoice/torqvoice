// @vitest-environment node
/**
 * The report PDF names its fonts by their address on the site, which only a
 * browser can fetch. The reports page also loads it on the server, where the
 * fonts are shared by every PDF the server makes: named first there, no PDF
 * in Roboto could be made until the server restarted.
 */
import { Font } from '@react-pdf/renderer'
import { expect, it } from 'vitest'

it('leaves the fonts the server reads from disk alone, whichever loads first', async () => {
  await import('@/features/reports/Components/ReportPDF')
  await import('@/features/vehicles/Components/invoice-pdf/fonts')

  for (const face of [
    { fontFamily: 'Roboto', fontWeight: 400 },
    { fontFamily: 'Roboto', fontWeight: 700 },
    { fontFamily: 'Roboto-Bold' },
  ]) {
    await expect(Font.load(face)).resolves.not.toThrow()
    expect(Font.getFont(face)?.data).toBeTruthy()
  }
})
