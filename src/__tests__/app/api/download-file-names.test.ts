/**
 * A download is named after what people typed: the vehicle, the number prefix,
 * a file a customer sent. A header takes Latin-1 only, so a Škoda's certificate
 * or an invoice "СФ-1001" used to answer 500 instead of the file.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fileNameFromDisposition } from '@/lib/content-disposition'

vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('@/lib/get-auth-context', () => ({
  getAuthContext: async () => ({ organizationId: 'org', userId: 'user', isAdmin: true }),
}))
vi.mock('@/i18n/locale-from-request', () => ({
  resolveDocumentLocale: async () => 'en',
  resolveCustomerLocale: async () => 'en',
}))
vi.mock('@/lib/portal-slug', () => ({ resolvePortalOrg: async () => ({ id: 'org' }) }))
vi.mock('@/lib/share-link-route', () => ({ refuseClosedShareLink: async () => null }))
vi.mock('@/lib/db', () => ({
  db: {
    inspection: { findFirst: vi.fn(async () => ({ id: 'insp' })) },
    serviceRecord: { findFirst: vi.fn(async () => ({ id: 'job' })) },
    quote: { findFirst: vi.fn(async () => ({ id: 'quote' })) },
    whatsappMessage: { findFirst: vi.fn() },
  },
}))
vi.mock('@/features/inspections/Pdf/customerCertificatePdf', () => ({
  buildCustomerCertificatePdf: async () => ({
    body: new ArrayBuffer(1),
    fileName: 'Inspection-2019-Škoda-Octavia.pdf',
  }),
}))
vi.mock('@/features/inspections/Pdf/buildCertificatePdfBuffer', () => ({
  buildCertificatePdfBuffer: async () => ({
    body: new ArrayBuffer(1),
    fileName: 'Inspection-2019-Škoda-Octavia.pdf',
  }),
}))
vi.mock('@/features/invoices/Pdf/buildWorkOrderPdfBuffer', () => ({
  buildWorkOrderPdfBuffer: async () => ({
    buffer: new Uint8Array(1),
    filename: 'СФ-1001-work-order.pdf',
  }),
}))
vi.mock('@/lib/whatsapp', () => ({
  getWhatsappConfig: async () => ({
    context: {},
    adapter: {
      id: 'meta',
      fetchMedia: async () => ({ body: new ArrayBuffer(1), contentType: 'application/pdf' }),
    },
  }),
}))

import { db } from '@/lib/db'
import { GET as inspectionPdf } from '@/app/api/protected/inspections/[id]/pdf/route'
import { GET as workOrderPdf } from '@/app/api/protected/services/[id]/work-order-pdf/route'
import { GET as whatsappMedia } from '@/app/api/protected/whatsapp/media/[messageId]/route'
import { GET as sharedInspectionPdf } from '@/app/api/public/share/inspection/[orgId]/[token]/pdf/route'

const request = new Request('http://app.test/')
const params = <T extends object>(value: T) => ({ params: Promise.resolve(value) })
const nameOf = (res: Response) => fileNameFromDisposition(res.headers.get('Content-Disposition'))

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

describe('a download whose name is not Latin-1', () => {
  it('gives the workshop its certificate', async () => {
    const res = await inspectionPdf(request, params({ id: 'insp' }))
    expect(res.status).toBe(200)
    expect(nameOf(res)).toBe('Inspection-2019-Škoda-Octavia.pdf')
  })

  it('gives the customer the certificate from the share link', async () => {
    const res = await sharedInspectionPdf(request, params({ orgId: 'org', token: 'tok' }))
    expect(res.status).toBe(200)
    expect(nameOf(res)).toBe('Inspection-2019-Škoda-Octavia.pdf')
  })

  it('gives a work order numbered with a Cyrillic prefix', async () => {
    const res = await workOrderPdf(request, params({ id: 'job' }))
    expect(res.status).toBe(200)
    expect(nameOf(res)).toBe('СФ-1001-work-order.pdf')
  })

  it('shows a document a customer sent over WhatsApp', async () => {
    vi.mocked(db.whatsappMessage.findFirst).mockResolvedValue({
      mediaUrl: 'media',
      mediaType: 'document',
      mediaFilename: 'Счёт.pdf',
      provider: 'meta',
    } as never)
    const res = await whatsappMedia(request, params({ messageId: 'msg' }))
    expect(res.status).toBe(200)
    expect(nameOf(res)).toBe('Счёт.pdf')
  })
})
