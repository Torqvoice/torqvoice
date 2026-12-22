/**
 * Photos printed on an invoice and a quote. An iPhone uploads every photo as
 * "image.jpg", and only the first of them reached the paper.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { attachments, printed, readsPhotos } = vi.hoisted(() => {
  const photo = (stored: string, folder: string) => ({
    fileName: 'image.jpg',
    fileUrl: `/api/protected/files/org/${folder}/${stored}.jpg`,
    fileType: 'image/jpeg',
    description: stored,
    includeInInvoice: true,
  })
  const readsPhotos = async (original: () => Promise<unknown>) => {
    const actual = (await original()) as typeof import('node:fs/promises')
    const readFile = async () => Buffer.from('photo')
    return { ...actual, readFile, default: { ...actual, readFile } }
  }
  return {
    readsPhotos,
    // Two photos, and the second of them again as it was copied from the quote.
    attachments: [photo('front', 'services'), photo('rear', 'services'), photo('rear', 'quotes')],
    printed: vi.fn(),
  }
})

vi.mock('server-only', () => ({}))
vi.mock('fs/promises', readsPhotos)
vi.mock('node:fs/promises', readsPhotos)
vi.mock('@/lib/resolve-upload-path', () => ({ resolveUploadPath: (url: string) => url }))
vi.mock('@/features/invoices/Lib/printableImage', () => ({ isPrintableImage: () => true }))
vi.mock('@/lib/get-auth-context', () => ({
  getAuthContext: async () => ({ organizationId: 'org', userId: 'user' }),
}))
vi.mock('@/i18n/locale-from-request', () => ({ resolveDocumentLocale: async () => 'en' }))
vi.mock('@/lib/db', () => ({
  db: { serviceRecord: { findFirst: vi.fn(async () => ({ id: 'job' })) } },
}))
vi.mock('@/features/onboarding/Lib/markInvoiceIssued', () => ({ markInvoiceIssued: vi.fn() }))
vi.mock('@/features/invoices/Lib/assembleInvoicePrint', () => ({
  assembleInvoicePrint: async () => ({ record: { id: 'job', attachments } }),
  invoiceNumberOf: () => '1001',
}))
vi.mock('@/features/invoices/Pdf/buildInvoicePdfBuffer', () => ({
  renderInvoicePdf: async (_assembly: unknown, _locale: string, files: unknown) => {
    printed(files)
    return new Uint8Array(1)
  },
}))
vi.mock('@/features/quotes/Pdf/assembleQuotePrint', () => ({
  assembleQuotePrint: async () => ({ quote: { attachments }, settingsMap: {}, input: {} }),
  quoteNumberOf: () => 'Q-1',
}))
vi.mock('@/features/vehicles/Components/invoice-pdf/fonts', () => ({
  pdfFontsReady: async () => undefined,
}))
vi.mock('@react-pdf/renderer', async (original) => ({
  ...(await original<typeof import('@react-pdf/renderer')>()),
  renderToBuffer: async (element: { props: unknown }) => {
    printed(element.props)
    return new Uint8Array(1)
  },
}))

import { GET as invoicePdf } from '@/app/api/protected/services/[id]/pdf/route'
import { buildQuotePdfBuffer } from '@/features/quotes/Pdf/buildQuotePdfBuffer'

const photosPrinted = () =>
  (
    printed.mock.calls[0][0] as { imageAttachments: { description: string }[] }
  ).imageAttachments.map((image) => image.description)

beforeEach(() => printed.mockClear())

describe('photos that share a file name', () => {
  it('are all on the invoice, a copied one once', async () => {
    const res = await invoicePdf(new Request('http://app.test/'), {
      params: Promise.resolve({ id: 'job' }),
    })
    expect(res.status).toBe(200)
    expect(photosPrinted()).toEqual(['front', 'rear'])
  })

  it('are all on the quote, a copied one once', async () => {
    await buildQuotePdfBuffer('quote', 'org', 'en')
    expect(photosPrinted()).toEqual(['front', 'rear'])
  })
})
