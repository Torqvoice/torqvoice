/**
 * @vitest-environment node
 *
 * The certificate that came with an invoice, downloaded from the portal. The
 * portal shows a cancelled invoice with its certificate, so that button has
 * to work too; a job still under way gives nothing.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const findUnique = vi.fn()
vi.mock('@/lib/db', () => ({
  db: { serviceRecord: { findUnique: (...args: unknown[]) => findUnique(...args) } },
}))
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => null }))
vi.mock('@/lib/portal-slug', () => ({ resolvePortalOrg: async () => ({ id: 'org-1' }) }))
vi.mock('@/lib/customer-session', () => ({
  getCustomerSession: async () => ({ customerId: 'cust-1', organizationId: 'org-1' }),
}))
vi.mock('@/i18n/locale-from-request', () => ({ resolveCustomerLocale: async () => 'en' }))
vi.mock('@/features/customer-reference/Lib/referenceSetting', () => ({
  invoiceHeldFromCustomer: async () => false,
}))
vi.mock('@/features/inspections/Pdf/customerCertificatePdf', () => ({
  linkedCertificatePdf: async () => ({}),
  certificateDownload: () => new Response('pdf', { status: 200 }),
}))

import { GET } from '@/app/(public)/portal/[orgId]/invoices/[invoiceId]/certificate/route'

async function download(over: Record<string, unknown>) {
  findUnique.mockResolvedValue({
    status: 'completed',
    customerId: 'cust-1',
    organizationId: 'org-1',
    inspectionId: 'insp-1',
    vehicle: null,
    ...over,
  })
  const response = await GET(new Request('https://app.test/portal/org-1/invoices/i/certificate'), {
    params: Promise.resolve({ orgId: 'org-1', invoiceId: 'i' }),
  })
  return response.status
}

beforeEach(() => vi.clearAllMocks())

describe('the certificate beside a portal invoice', () => {
  it('downloads for a finished invoice and for a cancelled one', async () => {
    expect(await download({ status: 'completed' })).toBe(200)
    expect(await download({ status: 'cancelled' })).toBe(200)
  })

  it('is not there before the job is an invoice, or for another customer', async () => {
    expect(await download({ status: 'in-progress' })).toBe(404)
    expect(await download({ customerId: 'cust-2' })).toBe(403)
  })
})
