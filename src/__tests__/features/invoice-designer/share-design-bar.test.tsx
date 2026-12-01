/**
 * The bar a workshop sees over a document it has shared: only a signed-in
 * member acting in that workshop, with the way into the designer only for
 * somebody who may use it. Anybody else's page carries nothing, and no
 * failure behind the bar reaches a customer.
 */
import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// The bar picks its own language, so the real translator runs here.
vi.unmock('next-intl')
const request = vi.hoisted(() => ({
  cookie: 'better-auth.session_token=abc' as string | null,
  locale: undefined as string | undefined,
}))
vi.mock('next/headers', () => ({
  headers: async () =>
    new Headers({ 'accept-language': 'en', ...(request.cookie ? { cookie: request.cookie } : {}) }),
  cookies: async () => ({
    get: (name: string) =>
      name === 'locale' && request.locale ? { value: request.locale } : undefined,
  }),
}))
const getCachedSession = vi.fn()
const getCachedMembership = vi.fn()
vi.mock('@/lib/cached-session', () => ({
  getCachedSession: () => getCachedSession(),
  getCachedMembership: (id: string) => getCachedMembership(id),
}))
const getLayoutData = vi.fn()
vi.mock('@/lib/get-layout-data', () => ({ getLayoutData: () => getLayoutData() }))
const getFeatures = vi.fn()
vi.mock('@/lib/features', () => ({ getFeatures: (id: string) => getFeatures(id) }))
vi.mock('@/lib/workshop-timezone', () => ({
  workshopTimeZone: async () => 'Pacific/Auckland',
}))
vi.mock('@/lib/db', () => ({ db: {} }))

import {
  type SharedDocumentDesign,
  shareDesignBar,
} from '@/features/invoice-designer/Lib/shareDesignBar.server'

const ORG = 'org-1'
const owner = { organizationId: ORG, role: 'owner', roleId: null, customRole: null }
const memberWith = (...permissions: { action: string; subject: string }[]) => ({
  organizationId: ORG,
  role: 'member',
  roleId: 'role-1',
  customRole: { isAdmin: false, permissions },
})
const SETTINGS = { action: 'update', subject: 'settings' }
const READ_JOBS = { action: 'read', subject: 'services' }

const invoice = (over: Partial<SharedDocumentDesign> = {}) =>
  vi.fn(
    async (): Promise<SharedDocumentDesign> => ({
      type: 'invoice',
      recordId: 'rec-1',
      locked: null,
      ...over,
    })
  )

function as(membership: Record<string, unknown> | null) {
  getCachedMembership.mockResolvedValue(membership)
  getLayoutData.mockResolvedValue({
    status: 'ok',
    userId: 'user-1',
    organizationId: membership?.organizationId ?? '',
    role: membership?.role ?? 'member',
    dateFormat: 'dd/MM/yyyy',
  })
}

async function show(design = invoice(), org = ORG) {
  const node: ReactNode = await shareDesignBar(org, design)
  render(<>{node}</>)
  return node
}
const button = () => screen.queryByRole('link', { name: 'Open in designer' })

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  request.cookie = 'better-auth.session_token=abc'
  request.locale = undefined
  getCachedSession.mockResolvedValue({ user: { id: 'user-1' } })
  getFeatures.mockResolvedValue({ customTemplates: true })
  as(owner)
})

describe('who sees the bar', () => {
  it('shows it to the workshop’s owner, with the way into the designer', async () => {
    await show()
    expect(screen.getByText('This invoice follows your default design')).toBeInTheDocument()
    expect(button()).toHaveAttribute('href', '/invoice-designer?doc=invoice&record=rec-1')
  })

  it.each([
    ['nobody signed in', () => getCachedSession.mockResolvedValue(null)],
    ['no cookie at all', () => (request.cookie = null)],
    ['a member of no workshop', () => as(null)],
    ['a member of another workshop', () => as({ ...owner, organizationId: 'org-2' })],
  ])('sends nothing to %s, and asks nothing about the document', async (_who, arrange) => {
    arrange()
    const design = invoice()
    expect(await show(design)).toBeNull()
    expect(design).not.toHaveBeenCalled()
  })

  it('sends nothing to a member of this workshop who is acting in another', async () => {
    // Their active workshop is org-1; the document is org-2's.
    const design = invoice()
    expect(await show(design, 'org-2')).toBeNull()
    expect(design).not.toHaveBeenCalled()
  })

  it.each([
    ['session', () => getCachedSession.mockRejectedValue(new Error('down'))],
    ['membership', () => getCachedMembership.mockRejectedValue(new Error('down'))],
    ['plan', () => getFeatures.mockRejectedValue(new Error('down'))],
    ['viewer', () => getLayoutData.mockRejectedValue(new Error('down'))],
  ])('shows no bar when the %s lookup fails', async (_what, arrange) => {
    arrange()
    expect(await show()).toBeNull()
  })

  it('shows no bar when the design cannot be worked out', async () => {
    expect(await show(vi.fn().mockRejectedValue(new Error('down')))).toBeNull()
  })
})

describe('who may open the designer', () => {
  it('shows the notice alone to a member whose role may not change settings', async () => {
    as(memberWith(READ_JOBS))
    await show()
    expect(screen.getByText('This invoice follows your default design')).toBeInTheDocument()
    expect(button()).toBeNull()
  })

  it('shows the button to a role that may change settings and read the document', async () => {
    as(memberWith(SETTINGS, READ_JOBS))
    await show()
    expect(button()).toBeInTheDocument()
  })

  it('does not to one that may change settings and not read the document', async () => {
    as(memberWith(SETTINGS))
    await show()
    expect(button()).toBeNull()
  })

  it('shows the notice alone to a member with no role, who has no permissions', async () => {
    as({ organizationId: ORG, role: 'member', roleId: null, customRole: null })
    await show()
    expect(screen.getByText('This invoice follows your default design')).toBeInTheDocument()
    expect(button()).toBeNull()
  })

  it('shows the notice alone on a plan without the designer', async () => {
    getFeatures.mockResolvedValue({ customTemplates: false })
    await show()
    expect(screen.getByText('This invoice follows your default design')).toBeInTheDocument()
    expect(button()).toBeNull()
  })
})

describe('what it says', () => {
  it('names the day a locked invoice went out, on the workshop’s clock', async () => {
    // Still the 23rd in UTC; already the 24th in Auckland.
    await show(invoice({ locked: { at: new Date('2026-11-23T20:00:00Z') } }))
    expect(screen.getByText('This invoice is locked')).toBeInTheDocument()
    expect(
      screen.getByText(/Keeps the design it was sent with on 24\/11\/2026\./)
    ).toBeInTheDocument()
    expect(button()).toBeInTheDocument()
  })

  it('names the design of an open invoice that has its own', async () => {
    await show(invoice({ designName: 'Fleet customers' }))
    expect(screen.getByText('This invoice follows “Fleet customers”')).toBeInTheDocument()
    expect(screen.getByText(/Design changes show here as soon as you save\./)).toBeInTheDocument()
  })

  it('says an inspection’s design changes are for new certificates', async () => {
    await show(
      vi.fn(async () => ({
        type: 'certificate' as const,
        recordId: 'insp-1',
        locked: { at: new Date('2026-11-23T20:00:00Z') },
      }))
    )
    expect(screen.getByText('This inspection certificate is locked')).toBeInTheDocument()
    expect(screen.getByText(/Design changes apply to new certificates\./)).toBeInTheDocument()
    expect(button()).toHaveAttribute('href', '/invoice-designer?doc=certificate&record=insp-1')
  })

  it('names no day for a completed inspection that was opened again', async () => {
    await show(
      vi.fn(async () => ({
        type: 'certificate' as const,
        recordId: 'insp-1',
        locked: { at: null },
      }))
    )
    expect(screen.getByText(/until the inspection is completed again\./)).toBeInTheDocument()
  })

  it('speaks the viewer’s language', async () => {
    request.locale = 'nb'
    await show()
    expect(screen.getByText('Denne fakturaen følger standarddesignet')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Åpne i designeren' })).toBeInTheDocument()
  })
})
