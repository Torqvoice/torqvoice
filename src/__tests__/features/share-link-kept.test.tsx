/**
 * A link the customer has already been sent keeps working. Emailing or
 * texting a document makes its link, while the page's Share dialog still
 * remembered there was none: it offered to make one, and that replaced the
 * link in the customer's inbox with a new one. The old one then opened
 * nothing.
 */
import { render, screen } from '@testing-library/react'
import type { ReactElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  quote: { findFirst: vi.fn(), update: vi.fn() },
  inspection: { findFirst: vi.fn(), update: vi.fn() },
  serviceRecord: { findFirst: vi.fn(), update: vi.fn() },
}))
vi.mock('@/lib/db', () => ({ db }))
vi.mock('@/lib/with-auth', () => ({
  withAuth: async (fn: (ctx: { organizationId: string; userId: string }) => Promise<unknown>) => ({
    success: true,
    data: await fn({ organizationId: 'org', userId: 'user' }),
  }),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
vi.mock('@/lib/document-lock.server', () => ({
  markQuoteSent: vi.fn(),
  assertInvoiceEditable: vi.fn(),
}))
vi.mock('@/features/invoices/Lib/issueInvoice', () => ({ issueInvoice: vi.fn() }))
vi.mock('@/features/customer-reference/Lib/invoiceGuard.server', () => ({
  assertInvoiceHasRequiredReference: vi.fn(),
}))
vi.mock('@/features/meters/Lib/requiredMeters.server', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  assertRequiredMetersRead: vi.fn(),
}))
vi.mock('@/features/share-links/Components/ShareExpiryControl', () => ({
  ShareExpiryLine: () => null,
}))

import { ConfirmProvider } from '@/components/confirm-dialog'
import { generateInspectionPublicLink } from '@/features/inspections/Actions/inspectionShareActions'
import { InspectionShareDialog } from '@/features/inspections/Components/InspectionShareDialog'
import { generateQuotePublicLink } from '@/features/quotes/Actions/quoteShareActions'
import { QuoteShareDialog } from '@/features/quotes/Components/QuoteShareDialog'
import { generatePublicLink } from '@/features/vehicles/Actions/serviceActions'
import { ShareDialog } from '@/features/vehicles/Components/service-detail/ShareDialog'

beforeEach(() => vi.clearAllMocks())

describe('making a link for a document that has one', () => {
  it.each([
    ['quote', db.quote, generateQuotePublicLink],
    ['inspection', db.inspection, generateInspectionPublicLink],
    ['invoice', db.serviceRecord, generatePublicLink],
  ] as const)('hands back the one the customer has (%s)', async (_kind, table, generate) => {
    table.findFirst.mockResolvedValue({ id: 'doc', publicToken: 'emailed' })
    const result = (await generate('doc')) as { data?: { token: string } }
    expect(result.data?.token).toBe('emailed')
    expect(table.update.mock.calls[0][0].data.publicToken).toBe('emailed')
  })

  it('makes one for a quote that has none, as after it was revoked', async () => {
    db.quote.findFirst.mockResolvedValue({ id: 'doc', publicToken: null })
    const result = (await generateQuotePublicLink('doc')) as { data?: { token: string } }
    expect(result.data?.token).toMatch(/^[0-9a-f-]{36}$/)
  })
})

describe('the share dialog, after the document was emailed from the same page', () => {
  const quote = (token: string | null) => (
    <QuoteShareDialog
      open
      onOpenChange={vi.fn()}
      quoteId="q"
      organizationId="org"
      initialToken={token}
    />
  )
  const invoice = (token: string | null) => (
    <ShareDialog
      open
      onOpenChange={vi.fn()}
      recordId="r"
      organizationId="org"
      initialToken={token}
    />
  )
  const inspection = (token: string | null) => (
    <InspectionShareDialog
      open
      onOpenChange={vi.fn()}
      inspectionId="i"
      organizationId="org"
      publicToken={token}
    />
  )

  it.each([
    ['quote', quote],
    ['invoice', invoice],
    ['inspection', inspection],
  ] as [
    string,
    (token: string | null) => ReactElement,
  ][])('shows the link that was sent (%s)', (_kind, dialog) => {
    const page = render(dialog(null), { wrapper: ConfirmProvider })
    page.rerender(dialog('emailed'))
    expect(screen.getByDisplayValue(/\/share\/.*\/emailed$/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Generate/ })).toBeNull()
  })
})
