/**
 * Opening a scheduled message to change it: the customer it goes to is shown,
 * and one that failed or was cancelled is scheduled again when it is saved.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { ConfirmProvider } from '@/components/confirm-dialog'

const updateScheduledMessage = vi.hoisted(() => vi.fn())
vi.mock('@/features/scheduled-messages/Actions/scheduledMessageActions', () => ({
  updateScheduledMessage,
  createScheduledMessage: vi.fn(),
}))
vi.mock('@/features/whatsapp/Actions/whatsappActions', () => ({
  getWhatsappTemplateState: vi.fn(),
}))
vi.mock('@/features/customers/Actions/customerActions', () => ({
  searchCustomers: vi.fn(async () => ({ success: true, data: [] })),
  getCustomerOption: vi.fn(async () => ({ success: true, data: null })),
}))
vi.mock('@/components/date-settings-context', () => ({
  useDateSettings: () => ({
    dateFormat: 'yyyy-MM-dd',
    timeFormat: '24h',
    timezone: 'UTC',
    weekStartDay: 1,
  }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { toast } from 'sonner'
import { ScheduleMessageDialog } from '@/features/scheduled-messages/Components/ScheduleMessageDialog'

const message = (status: string) => ({
  id: 'm1',
  status,
  channel: 'email',
  subject: 'Your car is ready',
  body: 'Come and get it',
  recipient: null,
  sendAt: new Date('2099-01-01T09:00:00Z'),
  frequency: 'once',
  endDate: null,
  customer: { id: 'cust_1', name: 'Kari Nordmann' },
})

const show = (status: string) =>
  render(
    <ConfirmProvider>
      <ScheduleMessageDialog
        open
        onOpenChange={vi.fn()}
        availableChannels={['email']}
        message={message(status)}
      />
    </ConfirmProvider>
  )

beforeEach(() => {
  vi.clearAllMocks()
  updateScheduledMessage.mockResolvedValue({ success: true })
})

it('shows the customer it goes to', () => {
  show('scheduled')
  expect(screen.getByText('Kari Nordmann')).toBeInTheDocument()
  expect(screen.queryByText('Select customer')).toBeNull()
})

it.each(['failed', 'cancelled'])('schedules one that %s again', async (status) => {
  show(status)
  fireEvent.click(screen.getByRole('button', { name: 'Schedule' }))
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Message scheduled'))
  expect(updateScheduledMessage).toHaveBeenCalledWith(
    expect.objectContaining({ id: 'm1', status: 'scheduled', sendAt: '2099-01-01T09:00' })
  )
})

it('leaves the state of one still waiting alone', async () => {
  show('scheduled')
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
  await waitFor(() => expect(updateScheduledMessage).toHaveBeenCalled())
  expect(updateScheduledMessage.mock.calls[0][0]).not.toHaveProperty('status')
})
