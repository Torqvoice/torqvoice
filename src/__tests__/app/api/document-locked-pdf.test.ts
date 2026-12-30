/**
 * @vitest-environment node
 *
 * PDFs attached to a job or a quote are put behind the document. One with a
 * password on it cannot be opened, and the invoice still said "see appended
 * pages" about pages that were not there.
 */
import { PDFDocument } from 'pdf-lib'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const { attachments, files, printed, reads } = vi.hoisted(() => {
  const files = new Map<string, Uint8Array>()
  return {
    files,
    printed: vi.fn(),
    attachments: ['report.pdf', 'locked.pdf'].map((fileName) => ({
      fileName,
      fileUrl: fileName,
      fileType: 'application/pdf',
    })),
    reads: async (original: () => Promise<unknown>) => {
      const actual = (await original()) as typeof import('node:fs/promises')
      const readFile = async (path: string) => Buffer.from(files.get(path)!)
      return { ...actual, readFile, default: { ...actual, readFile } }
    },
  }
})

vi.mock('fs/promises', reads)
vi.mock('node:fs/promises', reads)
vi.mock('@/lib/resolve-upload-path', () => ({ resolveUploadPath: (url: string) => url }))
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
  renderInvoicePdf: async (_assembly: unknown, _locale: string, props: unknown) => {
    printed(props)
    return files.get('report.pdf')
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
    return files.get('report.pdf')
  },
}))

import { GET as invoicePdf } from '@/app/api/protected/services/[id]/pdf/route'
import { buildQuotePdfBuffer } from '@/features/quotes/Pdf/buildQuotePdfBuffer'

beforeAll(async () => {
  const plain = await PDFDocument.create()
  plain.addPage()
  files.set('report.pdf', await plain.save())

  const locked = await PDFDocument.create()
  locked.addPage()
  locked.context.trailerInfo.Encrypt = locked.context.register(
    locked.context.obj({ Filter: 'Standard' })
  )
  files.set('locked.pdf', await locked.save({ useObjectStreams: false }))
})
beforeEach(() => printed.mockClear())

/** What the document says about its attached files, and its pages in all. */
async function printedWith(pdf: ArrayBuffer | Uint8Array) {
  const props = printed.mock.calls[0][0] as {
    pdfAttachmentNames: string[]
    otherAttachments: { fileName: string }[]
  }
  return {
    appended: props.pdfAttachmentNames,
    named: props.otherAttachments.map((file) => file.fileName),
    pages: (await PDFDocument.load(pdf)).getPageCount(),
  }
}

describe('an attached PDF with a password on it', () => {
  const expected = { appended: ['report.pdf'], named: ['locked.pdf'], pages: 2 }

  it('is named on the invoice without promising its pages', async () => {
    const res = await invoicePdf(new Request('http://app.test/'), {
      params: Promise.resolve({ id: 'job' }),
    })
    expect(await printedWith(await res.arrayBuffer())).toEqual(expected)
  })

  it('is named on the quote without promising its pages', async () => {
    const pdf = await buildQuotePdfBuffer('quote', 'org', 'en')
    expect(await printedWith(pdf!.buffer)).toEqual(expected)
  })
})
