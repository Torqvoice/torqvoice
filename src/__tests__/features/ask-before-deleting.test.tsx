/**
 * What cannot be brought back is not deleted by one click: a reminder, a
 * WhatsApp message and a report schedule each ask first, and Cancel leaves
 * them where they are.
 */
import type { ReactElement } from 'react'
import { act, fireEvent, render as renderBare, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfirmProvider } from '@/components/confirm-dialog'

const deleted = vi.fn()

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))
vi.mock('@/features/vehicles/Actions/reminderActions', () => ({
  createReminder: vi.fn(),
  updateReminder: vi.fn(),
  toggleReminder: vi.fn(),
  deleteReminder: async (id: string) => deleted(id),
}))
vi.mock('@/features/vehicles/Components/ReminderFormDialog', () => ({
  ReminderFormDialog: () => null,
}))
vi.mock('@/features/vehicles/Components/ReminderImportDialog', () => ({
  ReminderImportDialog: () => null,
}))
vi.mock('@/features/whatsapp/Actions/whatsappActions', () => ({
  getWhatsappConversation: async () => ({
    success: true,
    data: [
      {
        id: 'w1',
        direction: 'outbound',
        body: 'Your car is ready',
        status: 'sent',
        createdAt: new Date('2026-11-09T09:00:00Z'),
      },
    ],
  }),
  getWhatsappConversationByPhone: vi.fn(),
  getWhatsappWindowState: async () => ({
    success: true,
    data: { open: true, hasTemplate: true, hasMediaTemplate: true },
  }),
  sendWhatsappToCustomer: vi.fn(),
  deleteWhatsappMessage: async (id: string) => deleted(id),
}))
vi.mock('@/features/report-schedule/Actions/reportScheduleActions', () => ({
  createReportSchedule: vi.fn(),
  updateReportSchedule: vi.fn(),
  toggleReportSchedule: vi.fn(),
  sendReportNow: async () => ({ success: false, error: '' }),
  deleteReportSchedule: async (id: string) => deleted(id),
}))

import { toast } from 'sonner'
import { ReportScheduleSettings } from '@/app/(authenticated)/settings/report-schedule/report-schedule-settings'
import { RemindersPageClient } from '@/features/vehicles/Components/RemindersPageClient'
import { WhatsappConversation } from '@/features/whatsapp/Components/WhatsappConversation'

const render = async (ui: ReactElement) => {
  renderBare(ui, { wrapper: ConfirmProvider })
  await act(async () => undefined)
}

/** Presses delete twice: Cancel the first time, the answer the second. */
async function asksFirst(press: () => void, title: string, id: string) {
  press()
  const answer = async (name: RegExp) => {
    const asked = await screen.findByRole('alertdialog', { name: title })
    await act(async () => {
      fireEvent.click(within(asked).getByRole('button', { name }))
    })
  }
  await answer(/^Cancel/)
  expect(deleted).not.toHaveBeenCalled()
  press()
  await answer(/^Delete/)
  expect(deleted).toHaveBeenCalledWith(id)
}

describe('deleting asks first', () => {
  beforeEach(() => {
    deleted.mockReset().mockResolvedValue({ success: true })
  })

  it('for a reminder', async () => {
    await render(
      <RemindersPageClient
        unitSystem="metric"
        reminders={[
          {
            id: 'r1',
            title: 'Oil change',
            description: null,
            dueDate: null,
            dueMileage: null,
            isCompleted: false,
            notifyInApp: true,
            notifyEmail: false,
            createdAt: new Date('2026-11-09T09:00:00Z'),
            customer: null,
            vehicle: null,
          },
        ]}
      />
    )
    const press = () => {
      fireEvent.contextMenu(screen.getAllByText('Oil change')[0])
      fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
    }
    await asksFirst(press, 'Delete this reminder?', 'r1')
  })

  it('for a WhatsApp message', async () => {
    await render(
      <WhatsappConversation
        thread={{ key: 'c1', customerId: 'c1', name: 'Ada Berg', phone: '+4790000000' }}
      />
    )
    await screen.findByText('Your car is ready')
    await asksFirst(() => fireEvent.click(screen.getByTitle(/^Delete/)), 'Delete message?', 'w1')
    expect(screen.queryByText('Your car is ready')).not.toBeInTheDocument()
  })

  const reportSchedule = (
    <ReportScheduleSettings
      members={[{ id: 'u1', name: 'Ada Berg', email: 'ada@example.com' }]}
      schedules={[
        {
          id: 's1',
          name: 'Weekly report',
          frequency: 'weekly',
          dateRange: 'last30d',
          sections: ['revenue'],
          recipients: ['u1'],
          nextRunDate: new Date('2026-12-01T09:00:00Z'),
          endDate: null,
          isActive: true,
          lastRunAt: null,
          runCount: 0,
        },
      ]}
    />
  )

  it('for a report schedule', async () => {
    await render(reportSchedule)
    await asksFirst(
      () => fireEvent.click(screen.getByRole('button', { name: 'Delete Schedule' })),
      'Delete this report schedule?',
      's1'
    )
  })

  it('and the report schedule says what to check when a report was not sent', async () => {
    await render(reportSchedule)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Send Now' }))
    })
    expect(toast.error).toHaveBeenCalledWith(
      'The report could not be sent. Check that email is set up under Settings, Email.'
    )
  })

  it('and a new report schedule says that it needs someone to go to', async () => {
    await render(reportSchedule)
    fireEvent.click(screen.getByRole('button', { name: 'New Schedule' }))
    expect(screen.getByText('Choose at least one person to send it to.')).toBeInTheDocument()
  })
})
