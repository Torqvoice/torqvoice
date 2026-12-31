/**
 * Everybody has a password to change. Only people with settings access could
 * open their own account page; the others are now taken there, and nowhere
 * near the workshop's settings.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { EVERYBODY, PEOPLE, type Person } from '../../helpers/roles'

const redirect = vi.hoisted(() =>
  vi.fn((to: string) => {
    throw new Error(`to ${to}`)
  })
)
vi.mock('next/navigation', () => ({ redirect }))
vi.mock('@/lib/get-layout-data', () => ({ getLayoutData: vi.fn() }))
vi.mock('@/lib/cached-session', () => ({ getCachedMembership: vi.fn() }))
vi.mock('@/app/(authenticated)/settings/settings-shell', () => ({ SettingsShell: () => null }))

import OwnSettingsLayout from '@/app/(authenticated)/(own-settings)/settings/layout'
import WorkshopSettingsLayout from '@/app/(authenticated)/settings/layout'
import { getCachedMembership } from '@/lib/cached-session'
import { getLayoutData } from '@/lib/get-layout-data'

function actAs(person: Person) {
  vi.mocked(getCachedMembership).mockResolvedValue(PEOPLE[person] as never)
  vi.mocked(getLayoutData).mockResolvedValue({
    status: 'ok',
    userId: 'user-1',
    role: PEOPLE[person].role,
    organizationId: 'org-1',
    organizationCreatedAt: new Date('2026-01-01'),
  } as never)
}

const RUNS_THE_WORKSHOP: Person[] = ['owner', 'admin', 'custom full access']
// Somebody with no role sees "No access yet" before any of these layouts.
const people = EVERYBODY.filter((person) => person !== 'no role')

beforeEach(() => vi.clearAllMocks())

describe('settings by role', () => {
  it.each(people)('%s may open their own account', async (person) => {
    actAs(person)
    const shell = await OwnSettingsLayout({ children: null })
    expect(redirect).not.toHaveBeenCalled()
    // The list beside it holds the workshop's pages only for those they open for.
    expect(shell.props.ownOnly).toBe(!RUNS_THE_WORKSHOP.includes(person))
  })

  it.each(people)('%s and the workshop’s settings', async (person) => {
    actAs(person)
    const page = WorkshopSettingsLayout({ children: null })
    if (RUNS_THE_WORKSHOP.includes(person)) await expect(page).resolves.toBeTruthy()
    else await expect(page).rejects.toThrow('to /settings/account')
  })
})
