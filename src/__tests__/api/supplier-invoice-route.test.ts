/**
 * @vitest-environment node
 *
 * The route that reads a supplier's invoice: who may use it for a job and for
 * stock, what it takes, and how each refusal reaches the dialog.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ demo: false }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: vi.fn(() => null) }))
vi.mock('@/lib/db', () => ({ db: {} }))
vi.mock('@/lib/get-auth-context', () => ({ getAuthContext: vi.fn() }))
vi.mock('@/lib/cached-session', () => ({ getCachedMembership: vi.fn() }))
vi.mock('@/lib/demo', () => ({
  get isDemoMode() {
    return state.demo
  },
}))
vi.mock('@/features/inventory/Lib/supplierInvoiceScan.server', () => ({
  findReceivedInvoice: vi.fn(),
  scanSupplierInvoice: vi.fn(),
  UnreadableInvoiceError: class extends Error {},
}))

import type { NextRequest } from 'next/server'
import { POST } from '@/app/api/protected/inventory/supplier-invoice/route'
import {
  findReceivedInvoice,
  scanSupplierInvoice,
  UnreadableInvoiceError,
} from '@/features/inventory/Lib/supplierInvoiceScan.server'
import { MAX_INVOICE_PAGE_BYTES, MAX_INVOICE_PAGES } from '@/features/inventory/Lib/supplierInvoice'
import { getCachedMembership } from '@/lib/cached-session'
import { getAuthContext } from '@/lib/get-auth-context'

const page = (type = 'image/jpeg', size = 3) => new File([new Uint8Array(size)], 'p.jpg', { type })

async function send(target: 'job' | 'stock', pages: File[] = [page()]) {
  const body = new FormData()
  for (const file of pages) body.append('pages', file)
  body.append('target', target)
  body.append('text', 'Oil filter')
  const response = await POST(
    new Request('http://app.test/api', { method: 'POST', body }) as NextRequest
  )
  return { status: response.status, body: await response.json() }
}

const member = (...permissions: [string, string][]) => {
  vi.mocked(getAuthContext).mockResolvedValue({
    userId: 'u1',
    organizationId: 'org-1',
    role: 'member',
    isAdmin: false,
    isSuperAdmin: false,
  } as never)
  vi.mocked(getCachedMembership).mockResolvedValue({
    customRole: { permissions: permissions.map(([action, subject]) => ({ action, subject })) },
  } as never)
}

beforeEach(() => {
  vi.clearAllMocks()
  state.demo = false
  vi.spyOn(console, 'error').mockReturnValue(undefined)
  vi.mocked(getAuthContext).mockResolvedValue({
    userId: 'u1',
    organizationId: 'org-1',
    role: 'owner',
    isAdmin: true,
    isSuperAdmin: false,
  } as never)
  vi.mocked(scanSupplierInvoice).mockResolvedValue({ invoiceNumber: '4711', lines: [] } as never)
  vi.mocked(findReceivedInvoice).mockResolvedValue({ note: '4711', at: '2026-01-01T00:00:00Z' })
})

describe('reading a supplier invoice', () => {
  it('reads it for the workshop of the person signed in', async () => {
    const { status, body } = await send('job')
    expect(status).toBe(200)
    expect(body).toEqual({ invoice: { invoiceNumber: '4711', lines: [] }, received: null })
    expect(scanSupplierInvoice).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: 'org-1', pdfText: 'Oil filter' })
    )
  })

  it('says for stock that it was received before', async () => {
    expect((await send('stock')).body.received).toMatchObject({ note: '4711' })
  })

  it('turns away someone who is not signed in, and the demo, before the AI is paid', async () => {
    state.demo = true
    expect((await send('job')).body.code).toBe('demo')
    vi.mocked(getAuthContext).mockResolvedValue(null)
    expect((await send('job')).status).toBe(401)
    expect(scanSupplierInvoice).not.toHaveBeenCalled()
  })

  it('asks for the permission of the place the lines go to', async () => {
    member(['update', 'services'])
    expect((await send('job')).status).toBe(200)
    expect(scanSupplierInvoice).toHaveBeenCalledWith(expect.objectContaining({ matchStock: false }))
    expect((await send('stock')).body.code).toBe('forbidden')

    member(['update', 'inventory'])
    expect((await send('stock')).body.code).toBe('forbidden')
    member(['update', 'inventory'], ['create', 'inventory'])
    expect((await send('stock')).status).toBe(200)
    expect((await send('job')).body.code).toBe('forbidden')
  })

  it.each([
    ['no page', [], 400],
    ['too many pages', Array.from({ length: MAX_INVOICE_PAGES + 1 }, () => page()), 413],
    ['something other than a JPEG', [page('image/svg+xml')], 415],
    ['a page too large', [page('image/jpeg', MAX_INVOICE_PAGE_BYTES + 1)], 413],
  ])('refuses %s', async (_, pages, status) => {
    expect((await send('job', pages)).status).toBe(status)
    expect(scanSupplierInvoice).not.toHaveBeenCalled()
  })

  it('tells the plan, an unreadable file and a provider error apart', async () => {
    const gate = Object.assign(new Error('Daily limit'), {
      name: 'FeatureGatedError',
      feature: 'ai',
      limit: 10,
    })
    vi.mocked(scanSupplierInvoice).mockRejectedValueOnce(gate)
    expect(await send('job')).toMatchObject({
      status: 403,
      body: { code: 'gated', gated: { feature: 'ai', limit: 10 } },
    })
    vi.mocked(scanSupplierInvoice).mockRejectedValueOnce(new UnreadableInvoiceError())
    expect(await send('job')).toMatchObject({ status: 422, body: { code: 'unreadable' } })
    vi.mocked(scanSupplierInvoice).mockRejectedValueOnce(new Error('The key was refused'))
    expect((await send('job')).body).toEqual({ code: 'provider', error: 'The key was refused' })
  })
})
