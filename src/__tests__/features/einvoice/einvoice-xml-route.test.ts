/**
 * The XML of a job's e-invoice carries the buyer, every price and the bank
 * account. It is downloaded by whoever may read the job, the same people
 * who see its e-invoice lines, and by nobody else in the workshop.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/get-auth-context', () => ({ getAuthContext: vi.fn() }))
vi.mock('@/lib/cached-session', () => ({ getCachedMembership: vi.fn() }))
vi.mock('@/lib/db', () => ({ db: { eInvoice: { findFirst: vi.fn() } } }))

import { getCachedMembership } from '@/lib/cached-session'
import { db } from '@/lib/db'
import { getAuthContext } from '@/lib/get-auth-context'
import { GET } from '@/app/api/protected/services/[id]/einvoices/[eInvoiceId]/route'

const member = (permissions: { action: string; subject: string }[]) => {
  vi.mocked(getAuthContext).mockResolvedValue({
    userId: 'u1',
    organizationId: 'org1',
    role: 'member',
    isSuperAdmin: false,
    isAdmin: false,
  })
  vi.mocked(getCachedMembership).mockResolvedValue({
    organizationId: 'org1',
    customRole: { permissions },
  } as never)
}

const download = () =>
  GET(new Request('http://localhost/x'), {
    params: Promise.resolve({ id: 'job1', eInvoiceId: 'e1' }),
  })

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(db.eInvoice.findFirst).mockResolvedValue({
    number: '2027-1043',
    kind: 'invoice',
    xml: '<Invoice>…</Invoice>',
  } as never)
})

describe('downloading an e-invoice as XML', () => {
  it('is refused to a member who may not read jobs, and reads nothing', async () => {
    member([{ action: 'read', subject: 'customers' }])
    const response = await download()
    expect(response.status).toBe(403)
    expect(db.eInvoice.findFirst).not.toHaveBeenCalled()
  })

  it('gives a member who may read jobs the stored XML, from their own workshop', async () => {
    member([{ action: 'read', subject: 'services' }])
    const response = await download()
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('<Invoice>…</Invoice>')
    expect(response.headers.get('content-disposition')).toContain('invoice-2027-1043.xml')
    expect(db.eInvoice.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'e1', serviceRecordId: 'job1', organizationId: 'org1' },
      })
    )
  })
})
