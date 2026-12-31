/**
 * Editing a scheduled message. The customer box said "Select customer" for a
 * message that has one, so it looked as if the message went to nobody, and
 * WhatsApp asked for an email address.
 */
import { render as renderBare, screen } from '@testing-library/react'
import type { ReactElement } from 'react'
import { ConfirmProvider } from '@/components/confirm-dialog'
import { expect, it, vi } from 'vitest'

vi.mock('@/features/scheduled-messages/Actions/scheduledMessageActions', () => ({}))
vi.mock('@/features/whatsapp/Actions/whatsappActions', () => ({
  getWhatsappTemplateState: async () => ({ success: true, data: { hasTextTemplate: true } }),
}))
vi.mock('@/features/customers/Actions/customerActions', () => ({
  searchCustomers: async () => ({ success: true, data: [] }),
}))

import { ConfirmProvider } from '@/components/confirm-dialog'
import { ScheduleMessageDialog } from '@/features/scheduled-messages/Components/ScheduleMessageDialog'

// Deleting and leaving ask first through the shared confirm dialog, so every
// render sits inside its provider, as the app's layout does.
const render = (ui: ReactElement) => renderBare(ui, { wrapper: ConfirmProvider })

const message = {
  id: 'm1',
  channel: 'whatsapp',
  subject: null,
  body: 'Your winter tires are booked.',
  recipient: null,
  sendAt: new Date('2030-05-04T07:00:00Z'),
  frequency: 'once',
  endDate: null,
}

const edit = (customer: { id: string; name: string } | null) =>
  render(
    <ConfirmProvider>
      <ScheduleMessageDialog
        open
        onOpenChange={vi.fn()}
        availableChannels={['sms', 'whatsapp']}
        message={{ ...message, customer }}
      />
    </ConfirmProvider>
  )

it('names the customer the message goes to', async () => {
  edit({ id: 'c1', name: 'James Mitchell' })
  expect(await screen.findByText('James Mitchell')).toBeInTheDocument()
  expect(screen.queryByText('Select customer')).not.toBeInTheDocument()
})

it('asks for a phone number for WhatsApp', async () => {
  edit(null)
  expect(await screen.findByPlaceholderText('Phone number')).toBeInTheDocument()
})
