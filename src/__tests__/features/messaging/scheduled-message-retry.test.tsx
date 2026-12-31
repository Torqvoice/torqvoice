/**
 * A message that failed can be sent again from the list, and one that failed
 * or was cancelled can be put right and scheduled again. It used to offer
 * nothing but Delete, so the workshop had to write it once more.
 */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'

const sendNow = vi.hoisted(() => vi.fn(async (_id: string) => ({ success: true })))
vi.mock('@/features/scheduled-messages/Actions/scheduledMessageActions', () => ({
  sendScheduledMessageNow: sendNow,
  cancelScheduledMessage: vi.fn(),
  deleteScheduledMessage: vi.fn(),
}))
vi.mock('@/features/scheduled-messages/Components/ScheduleMessageDialog', () => ({
  CHANNEL_ICONS: {},
  ScheduleMessageDialog: ({ open, message }: { open: boolean; message?: { status: string } }) =>
    open ? <p>Editing one that was {message?.status}</p> : null,
}))
vi.mock('@/components/confirm-dialog', () => ({ useConfirm: () => vi.fn() }))
vi.mock('@/lib/use-format-date', () => ({
  useFormatDate: () => ({ formatDate: () => 'May 4', formatTime: () => '09:00' }),
}))

import { ScheduledMessageList } from '@/features/scheduled-messages/Components/ScheduledMessageList'

const message = (status: string) => ({
  id: 'm1',
  channel: 'email',
  subject: 'Your tires',
  body: 'They are stored.',
  recipient: 'kari@example.com',
  status,
  sendAt: new Date('2026-05-04T07:00:00Z'),
  frequency: 'once',
  endDate: null,
  sentAt: null,
  runCount: 1,
  lastRunAt: null,
  errorMessage: status === 'failed' ? 'The address was refused' : null,
  customer: null,
  vehicle: null,
})

async function openMenu(status: string) {
  const user = userEvent.setup()
  render(
    <ScheduledMessageList
      messages={[message(status)]}
      availableChannels={['email']}
      onChanged={vi.fn()}
    />
  )
  await user.click(screen.getByRole('button', { name: /^All/ }))
  await user.click(screen.getByRole('button', { name: 'Message menu' }))
  return user
}

it('offers a failed message for sending again', async () => {
  const user = await openMenu('failed')
  await user.click(await screen.findByRole('menuitem', { name: 'Send now' }))
  expect(sendNow).toHaveBeenCalledWith('m1')
})

it('does not offer one that was sent', async () => {
  await openMenu('sent')
  expect(await screen.findByRole('menuitem', { name: 'Delete' })).toBeVisible()
  expect(screen.queryByRole('menuitem', { name: 'Send now' })).toBeNull()
})

it.each([
  'failed',
  'cancelled',
])('lets one that %s be put right and scheduled again', async (status) => {
  const user = await openMenu(status)
  await user.click(await screen.findByRole('menuitem', { name: 'Edit and schedule again' }))
  expect(screen.getByText(`Editing one that was ${status}`)).toBeInTheDocument()
})

it('opens on the failed ones when the bell led there', () => {
  render(
    <ScheduledMessageList
      messages={[message('failed')]}
      availableChannels={['email']}
      onChanged={vi.fn()}
      initialFilter="failed"
    />
  )
  expect(screen.getByText('The address was refused')).toBeVisible()
})
