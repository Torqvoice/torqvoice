/**
 * The box a customer is told something from. It opened with nothing ticked
 * and a grey Send that did not say why, and closed when sending failed, taking
 * the message that had been written with it.
 */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const sendSms = vi.fn()
const sendMail = vi.fn()
const channels = vi.hoisted(() => ({ sms: 'ready', email: 'ready' }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/components/upgrade-gate', () => ({ handleGated: () => false }))
vi.mock('@/features/messaging/Lib/useShareChannels', () => ({
  useShareChannels: () => channels,
}))
vi.mock('@/features/sms/Actions/smsActions', () => ({
  sendSmsToCustomer: async (input: unknown) => sendSms(input),
}))
vi.mock('@/features/email/Actions/emailActions', () => ({
  sendNotificationEmail: async (input: unknown) => sendMail(input),
}))

import { NotifyCustomerDialog } from '@/components/notify-customer-dialog'

const onOpenChange = vi.fn()

const dialog = (over: Partial<React.ComponentProps<typeof NotifyCustomerDialog>> = {}) => (
  <NotifyCustomerDialog
    open
    onOpenChange={onOpenChange}
    customer={{ id: 'c1', name: 'Kari', email: 'kari@example.com', phone: '+4790000000' }}
    defaultMessage="Work has started."
    emailSubject="Your vehicle"
    smsEnabled
    emailEnabled
    {...over}
  />
)

const sms = () => screen.getByRole('checkbox', { name: /SMS/ })
const email = () => screen.getByRole('checkbox', { name: /Email/ })
const send = () =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
  })

beforeEach(() => {
  vi.clearAllMocks()
  channels.sms = 'ready'
  sendSms.mockResolvedValue({ success: true })
  sendMail.mockResolvedValue({ success: true })
})

describe('what is ticked when it opens', () => {
  it('is the text message, so Send works at once', () => {
    render(dialog())
    expect(sms()).toBeChecked()
    expect(email()).not.toBeChecked()
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled()
  })

  it('is the email when a text cannot be sent', () => {
    render(dialog({ customer: { id: 'c1', name: 'Kari', email: 'kari@example.com', phone: null } }))
    expect(sms()).not.toBeChecked()
    expect(email()).toBeChecked()
  })

  it('is the email when no SMS provider is connected', () => {
    channels.sms = 'not_connected'
    render(dialog())
    expect(sms()).not.toBeChecked()
    expect(sms()).toBeDisabled()
    expect(email()).toBeChecked()
  })

  it('is nothing when neither can be used', () => {
    render(dialog({ smsEnabled: false, emailEnabled: false }))
    expect(sms()).not.toBeChecked()
    expect(email()).not.toBeChecked()
  })
})

it('does not show the last message when it opens with an empty one', () => {
  const { rerender } = render(dialog())
  rerender(dialog({ open: false }))
  rerender(dialog({ defaultMessage: '' }))
  expect(screen.getByRole('textbox')).toHaveValue('')
})

describe('sending', () => {
  it('closes when the message went out', async () => {
    render(dialog())
    await send()
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('stays open with the typed message when sending fails', async () => {
    sendSms.mockResolvedValue({ success: false, error: 'The number is not valid.' })
    render(dialog())
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Come at four.' } })
    await send()
    expect(toast.error).toHaveBeenCalledWith('The number is not valid.')
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(screen.getByRole('textbox')).toHaveValue('Come at four.')
  })

  it('stays open when the request never reached the server', async () => {
    sendSms.mockImplementation(() => {
      throw new TypeError('Failed to fetch')
    })
    render(dialog())
    await send()
    expect(toast.error).toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled()
  })

  it('leaves only what did not go out ticked', async () => {
    sendMail.mockResolvedValue({ success: false, error: 'No mail server.' })
    render(dialog())
    fireEvent.click(email())
    await send()
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(sms()).not.toBeChecked()
    expect(email()).toBeChecked()
  })
})
