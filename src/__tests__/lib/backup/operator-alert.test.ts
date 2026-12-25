// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/db', () => ({ db: {} }))

import { renderAccountMail } from '@/lib/account-mail'
import { type OverdueFacts, overdueMail } from '@/lib/backup/operator-alert'

const now = new Date('2026-10-29T10:00:00Z')

function facts(over: Partial<OverdueFacts> = {}): OverdueFacts {
  return {
    organizationId: 'org1',
    workshopName: 'Fjord Auto & Sons',
    planName: 'Pro',
    owner: { name: 'Kari Berg', email: 'kari@example.com' },
    lastGoodAt: new Date('2026-10-26T01:40:00Z'),
    resumedAt: null,
    createdAt: new Date('2026-09-01T00:00:00Z'),
    failedRuns: 81,
    lastFailure: { at: new Date('2026-10-29T09:40:00Z'), error: 'The storage refused the keys' },
    openRun: null,
    restorePoints: 42,
    ...over,
  }
}

const mail = (over?: Partial<OverdueFacts>) => {
  const built = overdueMail('ops@example.com', facts(over), now)
  return { subject: built.subject, ...renderAccountMail(built) }
}

describe('the operator mail about overdue platform backups', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://app.example.com')
    vi.stubEnv('TORQVOICE_COM_URL', 'https://site.example.com')
  })
  afterEach(() => vi.unstubAllEnvs())

  it('names the workshop, its owner, how long it has been and the error', () => {
    const { subject, text, html } = mail()
    expect(subject).toBe('Backups failing for Fjord Auto & Sons: none for 3 days')
    expect(text).toContain('Owner: Kari Berg (kari@example.com)')
    expect(text).toContain('Plan: Pro')
    expect(text).toContain('Last good backup: 26 Oct 2026, 01:40 UTC, 3 days ago')
    expect(text).toContain('Failed runs since: 81')
    expect(text).toContain('The storage refused the keys (29 Oct 2026, 09:40 UTC)')
    expect(text).toContain('Workshop id: org1')
    expect(html).toContain('Fjord Auto &amp; Sons')
  })

  it("links to the workshop's backups in the admin of the same environment", () => {
    expect(mail().text).toContain('https://site.example.com/auth/admin/workshops/org1?tab=backups')
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://staging.app.example.com')
    expect(mail().text).toContain(
      'https://site.example.com/auth/admin/staging/workshops/org1?tab=backups'
    )
  })

  it('counts from the day the workshop came back to the plan', () => {
    const { subject, text } = mail({
      lastGoodAt: new Date('2026-10-01T01:40:00Z'),
      resumedAt: new Date('2026-10-27T21:00:00Z'),
    })
    expect(subject).toContain('none for 37 hours')
    expect(text).toContain('Last good backup: 1 Oct 2026, 01:40 UTC, 28 days ago')
    expect(text).toContain('Back on the plan: 27 Oct 2026, 21:00 UTC')
  })

  it('says when there has never been one, and when a run is stuck in the queue', () => {
    const { text } = mail({
      lastGoodAt: null,
      createdAt: new Date('2026-10-27T10:00:00Z'),
      failedRuns: 0,
      lastFailure: null,
      openRun: { status: 'queued', since: new Date('2026-10-27T10:00:00Z') },
    })
    expect(text).toContain('Last good backup: None yet')
    expect(text).toContain('Current run: Waiting in the queue since 27 Oct 2026, 10:00 UTC')
    expect(text).not.toContain('Latest error')
  })
})
