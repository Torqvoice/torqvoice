/**
 * A status report whose link has run out stays with the workshop.
 *
 * The clean-up used to delete the whole report, and the customer's reply with
 * it. Only the video goes, to save space; the list marks the report as expired
 * and no longer offers to send or open a link that is closed.
 */

import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/db', () => ({
  db: { statusReport: { findMany: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn() } },
}))
vi.mock('@/lib/files/manager', () => ({ releaseFiles: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }))
vi.mock('@/hooks/use-native-camera', () => ({ useNativeCamera: () => false }))
vi.mock('@/components/confirm-dialog', () => ({ useConfirm: () => vi.fn() }))
vi.mock('@/features/status-reports/Actions/createStatusReport', () => ({
  createStatusReport: vi.fn(),
}))
vi.mock('@/features/status-reports/Actions/deleteStatusReport', () => ({
  deleteStatusReport: vi.fn(),
}))
vi.mock('@/features/status-reports/Actions/sendStatusReport', () => ({
  sendStatusReport: vi.fn(),
}))

import { cleanupExpiredReports } from '@/features/status-reports/Actions/cleanupExpiredReports'
import { StatusReportList } from '@/features/status-reports/Components/StatusReportList'
import { db } from '@/lib/db'
import { releaseFiles } from '@/lib/files/manager'

const reports = vi.mocked(db.statusReport)

beforeEach(() => vi.clearAllMocks())

describe('the clean-up of expired status reports', () => {
  it('lets the videos go, per workshop, and deletes no report', async () => {
    reports.findMany.mockResolvedValue([
      { id: 'r1', videoUrl: '/a.webm', organizationId: 'org-1' },
      { id: 'r2', videoUrl: '/b.webm', organizationId: 'org-2' },
    ] as never)
    reports.updateMany.mockResolvedValue({ count: 2 })

    await expect(cleanupExpiredReports()).resolves.toEqual({ videosDeleted: 2 })

    expect(reports.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['r1', 'r2'] } },
      data: { videoUrl: null },
    })
    expect(reports.deleteMany).not.toHaveBeenCalled()
    expect(releaseFiles).toHaveBeenCalledWith(
      ['/a.webm'],
      expect.objectContaining({ organizationId: 'org-1' })
    )
    expect(releaseFiles).toHaveBeenCalledWith(
      ['/b.webm'],
      expect.objectContaining({ organizationId: 'org-2' })
    )
  })

  it('has nothing to do once the videos are gone', async () => {
    reports.findMany.mockResolvedValue([])
    await expect(cleanupExpiredReports()).resolves.toEqual({ videosDeleted: 0 })
    expect(reports.updateMany).not.toHaveBeenCalled()
  })
})

const report = (over: Record<string, unknown>) => ({
  id: 'r1',
  title: 'ZZ Front pads are worn',
  message: 'Under 2 mm.',
  status: 'viewed',
  videoUrl: null,
  videoFileName: 'pads.webm',
  createdAt: '2026-01-02T10:00:00.000Z',
  expiresAt: '2026-01-16T10:00:00.000Z',
  publicToken: 'tok',
  customerFeedback: 'Yes, change them.',
  feedbackAt: '2026-01-03T10:00:00.000Z',
  sentVia: 'sms',
  sentAt: '2026-01-02T10:00:00.000Z',
  ...over,
})

const list = (over: Record<string, unknown> = {}) =>
  render(
    <StatusReportList
      serviceRecordId="job-1"
      organizationId="org-1"
      vehicleName="ZZ19 TST"
      customer={{ id: 'c1', name: 'ZZ Jane', email: null, phone: '1', telegramChatId: null }}
      smsEnabled
      emailEnabled={false}
      telegramEnabled={false}
      initialReports={[report(over)] as never}
    />
  )

describe('an expired status report in the list', () => {
  it('is marked as expired and keeps what was said, without its video', async () => {
    list()
    const table = screen.getByRole('table')
    expect(within(table).getByText('Expired')).toBeInTheDocument()
    expect(within(table).queryByRole('button', { name: 'Send' })).toBeNull()
    expect(within(table).queryByRole('button', { name: 'Copy Link' })).toBeNull()
    expect(within(table).getByRole('button', { name: 'Delete' })).toBeInTheDocument()

    await userEvent.click(within(table).getByText('ZZ Front pads are worn'))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('Yes, change them.')).toBeInTheDocument()
    expect(
      within(dialog).getByText('The video was deleted when the link expired.')
    ).toBeInTheDocument()
  })

  it('is as before while its link is open', () => {
    list({ expiresAt: '2999-01-16T10:00:00.000Z', videoUrl: '/pads.webm' })
    const table = screen.getByRole('table')
    expect(within(table).queryByText('Expired')).toBeNull()
    expect(within(table).getByRole('button', { name: 'Send' })).toBeInTheDocument()
  })
})
