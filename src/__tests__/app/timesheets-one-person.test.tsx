/**
 * A timesheet narrowed to one person says so after the page is reloaded. It
 * used to come back as "All technicians" with only that person's hours, so the
 * workshop's total read far too low.
 */
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const getTimesheet = vi.hoisted(() => vi.fn())

vi.mock('next/navigation', () => ({
  redirect: vi.fn(),
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => '/timesheets',
}))
vi.mock('@/components/date-settings-context', () => ({
  useDateSettings: () => ({
    dateFormat: 'yyyy-MM-dd',
    timeFormat: '24h',
    timezone: 'UTC',
    weekStartDay: 1,
  }),
}))
vi.mock('@/components/confirm-dialog', () => ({ useConfirm: () => vi.fn() }))
vi.mock('@/components/page-header', () => ({ PageHeader: () => null }))
vi.mock('@/lib/get-layout-data', () => ({
  getLayoutData: async () => ({ status: 'ok', role: 'owner', userId: 'boss' }),
}))
vi.mock('@/lib/cached-session', () => ({ getCachedMembership: vi.fn() }))
vi.mock('@/lib/page-title', () => ({ pageTitle: vi.fn() }))
vi.mock('@/features/time-tracking/Actions/timesheetActions', () => ({ getTimesheet }))
vi.mock('@/features/time-tracking/Components/TimeClockProvider', () => ({
  useClockEvents: () => undefined,
}))
vi.mock('@/features/time-tracking/Components/TimeEntryDialog', () => ({
  TimeEntryDialog: () => null,
}))

import TimesheetsPage from '@/app/(authenticated)/timesheets/page'

const open = async (params: { from?: string; to?: string; tech?: string }) =>
  render(await TimesheetsPage({ searchParams: Promise.resolve(params) }))

const chosen = () => screen.getAllByRole('combobox').map((box) => box.textContent)

beforeEach(() => {
  getTimesheet.mockReset().mockResolvedValue({
    success: true,
    data: {
      timeZone: 'UTC',
      from: '2026-01-12T00:00:00.000Z',
      to: '2026-01-19T00:00:00.000Z',
      fromKey: '2026-01-12',
      toKey: '2026-01-18',
      technicians: [
        { id: 'kari', name: 'Kari', color: '#336699' },
        { id: 'ola', name: 'Ola', color: '#993366' },
      ],
      entries: [],
      canEdit: true,
    },
  })
})

describe('reloading the timesheet', () => {
  it('keeps saying whose hours it shows', async () => {
    await open({ from: '2026-01-12', to: '2026-01-18', tech: 'kari' })
    expect(chosen()).toContain('Kari')
    expect(chosen()).not.toContain('All technicians')
  })

  it('shows everybody when the person asked for has left', async () => {
    await open({ from: '2026-01-12', to: '2026-01-18', tech: 'left-last-year' })
    expect(chosen()).toContain('All technicians')
    expect(getTimesheet.mock.lastCall?.[0].technicianId ?? null).toBeNull()
  })
})
