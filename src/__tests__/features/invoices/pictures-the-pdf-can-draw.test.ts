/**
 * @vitest-environment node
 *
 * The PDF renderer draws PNG and JPEG only. A workshop's logo may be uploaded
 * as WebP, and the paper then carried neither logo nor name; a WebP photo on a
 * quote left a caption under nothing, and one damaged photo left the quote
 * without a PDF at all. These render the real documents.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { extractText, getDocumentProxy } from 'unpdf'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  dir: '',
  settings: {} as Record<string, string>,
  attachments: [] as { fileName: string; fileUrl: string; fileType: string }[],
}))

vi.mock('@/lib/db', () => ({ db: {} }))
vi.mock('@/lib/resolve-upload-path', () => ({
  resolveUploadPath: (url: string) => join(state.dir, url),
}))
vi.mock('@/lib/features', () => ({ getFeatures: async () => ({ brandingRemoved: true }) }))
vi.mock('@/features/invoices/Lib/telegramQr', () => ({
  documentCustomerId: () => null,
  telegramQrForPrint: async () => undefined,
}))
vi.mock('@/features/condition-map/Lib/loadMarks.server', () => ({
  visitConditionMapIn: async () => null,
}))
vi.mock('@/features/invoices/Lib/assembleInvoicePrint', () => ({
  assembleInvoicePrint: async () => null,
  invoiceNumberOf: () => 'INV-1',
}))

const customer = { name: 'Alex Carter', email: null, phone: null, address: null, company: null }
const sheet = {
  title: 'Service',
  customer,
  vehicle: null,
  partItems: [{ name: 'Oil', quantity: 1, unitPrice: 10, total: 10 }],
  laborItems: [],
  subtotal: 10,
  taxRate: 0,
  taxAmount: 0,
  totalAmount: 10,
  discountType: null,
  discountValue: 0,
  discountAmount: 0,
}

vi.mock('@/features/quotes/Pdf/assembleQuotePrint', () => ({
  assembleQuotePrint: async () => ({
    quote: { id: 'q', attachments: state.attachments },
    settingsMap: state.settings,
    input: {
      data: { ...sheet, quoteNumber: 'Q-1', createdAt: new Date('2026-08-14'), validUntil: null },
      workshop: { name: 'Shop', address: '', phone: '', email: '' },
      labels: {},
    },
  }),
  quoteNumberOf: () => 'Q-1',
}))

const { buildQuotePdfBuffer } = await import('@/features/quotes/Pdf/buildQuotePdfBuffer')
const { renderInvoicePdf } = await import('@/features/invoices/Pdf/buildInvoicePdfBuffer')

const picture = () =>
  sharp({ create: { width: 60, height: 40, channels: 4, background: '#1144aa' } })

beforeAll(async () => {
  state.dir = await mkdtemp(join(tmpdir(), 'pdf-pictures-'))
  await writeFile(join(state.dir, 'photo.jpg'), await picture().jpeg().toBuffer())
  await writeFile(join(state.dir, 'photo.webp'), await picture().webp().toBuffer())
  const png = await picture().png().toBuffer()
  // The pixels are damaged, as a half-finished upload leaves them.
  png.fill(0x55, png.indexOf('IDAT') + 8, png.indexOf('IDAT') + 24)
  await writeFile(join(state.dir, 'damaged.png'), png)
})
afterAll(() => rm(state.dir, { recursive: true, force: true }))

/** Pictures drawn on the pages of a PDF. */
const pictures = (pdf: Uint8Array) =>
  Buffer.from(pdf)
    .toString('latin1')
    .match(/\/Subtype \/Image\b(?![\s\S]{0,200}DeviceGray)/g)?.length ?? 0

const words = async (pdf: Uint8Array) =>
  (await extractText(await getDocumentProxy(new Uint8Array(pdf)), { mergePages: true })).text

const file = (fileName: string, fileType: string) => ({ fileName, fileUrl: fileName, fileType })

async function quote(
  attachments: typeof state.attachments,
  settings: typeof state.settings = {}
): Promise<Uint8Array> {
  state.attachments = attachments
  state.settings = settings
  return (await buildQuotePdfBuffer('q', 'org', 'en'))!.buffer
}

describe('pictures on printed documents', () => {
  it('draws a WebP logo on the invoice, a frozen one included', async () => {
    const webp = await picture().webp().toBuffer()
    const pdf = await renderInvoicePdf(
      {
        organizationId: 'org',
        settingsMap: {},
        labelSettings: {},
        record: { id: 'job' },
        data: { ...sheet, invoiceNumber: 'INV-1', serviceDate: new Date('2026-08-14') },
        workshop: { name: 'Shop', address: '', phone: '', email: '' },
        invoiceSettings: {},
        logoDataUri: `data:image/webp;base64,${webp.toString('base64')}`,
      } as never,
      'en'
    )
    expect(pictures(pdf)).toBe(1)
  })

  it('draws a WebP logo on the quote', async () => {
    expect(pictures(await quote([], { 'workshop.logo': 'photo.webp' }))).toBe(1)
  })

  it('draws a WebP photo on the quote beside a JPEG', async () => {
    const pdf = await quote([file('photo.jpg', 'image/jpeg'), file('photo.webp', 'image/webp')])
    expect(pictures(pdf)).toBe(2)
  })

  it('makes the quote and names a photo that cannot be read', async () => {
    const pdf = await quote([file('photo.jpg', 'image/jpeg'), file('damaged.png', 'image/png')])
    expect(pictures(pdf)).toBe(1)
    expect(await words(pdf)).toContain('damaged.png')
  })
})
