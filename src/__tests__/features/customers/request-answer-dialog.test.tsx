/**
 * After a request is accepted or dismissed, the message to the customer opens
 * ready to send. The workshop is never held up by it: leaving it, or a
 * customer who cannot be reached, goes on to where the button was going.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const getRequestAnswer = vi.hoisted(() => vi.fn())
const sendRequestAnswer = vi.hoisted(() => vi.fn())
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }))
vi.mock('@/features/customers/Actions/getRequestAnswer', () => ({ getRequestAnswer }))
vi.mock('@/features/customers/Actions/sendRequestAnswer', () => ({ sendRequestAnswer }))
vi.mock('sonner', () => ({ toast }))

import { useRequestAnswer } from '@/features/customers/Components/useRequestAnswer'

const then = vi.fn()
function Page() {
  const { answerRequest, answerDialog } = useRequestAnswer()
  return (
    <>
      <button type="button" onClick={() => answerRequest('req-1', then)}>
        accept
      </button>
      {answerDialog}
    </>
  )
}

const answer = {
  accepted: true,
  customerName: 'Alex Carter',
  channel: 'email',
  to: 'alex@example.com',
  text: 'Your car is booked.',
  calendarTime: null,
}

beforeEach(() => {
  vi.clearAllMocks()
  getRequestAnswer.mockResolvedValue({ success: true, data: answer })
  sendRequestAnswer.mockResolvedValue({ success: true, data: {} })
})

const open = async () => {
  render(<Page />)
  fireEvent.click(screen.getByText('accept'))
  return (await screen.findByLabelText('Message')) as HTMLTextAreaElement
}

describe('telling a customer about their request', () => {
  it('shows who gets it and sends what was typed, then goes on', async () => {
    const box = await open()
    expect(screen.getByText('Goes by email to alex@example.com')).toBeInTheDocument()
    expect(box.value).toBe('Your car is booked.')
    expect(then).not.toHaveBeenCalled()
    fireEvent.change(box, { target: { value: 'Come at nine.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(then).toHaveBeenCalledTimes(1))
    expect(sendRequestAnswer).toHaveBeenCalledWith({ requestId: 'req-1', text: 'Come at nine.' })
  })

  it('says where the job is when the message names no time', async () => {
    getRequestAnswer.mockResolvedValue({
      success: true,
      data: { ...answer, calendarTime: '2026-12-10T09:00:00Z' },
    })
    await open()
    expect(screen.getByText(/The job is in the calendar for .*2026/)).toHaveTextContent(
      'if you want Alex Carter to come then'
    )
  })

  it('goes on without sending when it is left', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: "Don't send" }))
    expect(then).toHaveBeenCalledTimes(1)
    expect(sendRequestAnswer).not.toHaveBeenCalled()
  })

  it('stays open with the words when sending fails', async () => {
    sendRequestAnswer.mockRejectedValue(new Error('offline'))
    const box = await open()
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(box).toBeInTheDocument()
    expect(then).not.toHaveBeenCalled()
  })

  it('says to call a customer who cannot be reached', async () => {
    getRequestAnswer.mockResolvedValue({
      success: true,
      data: { ...answer, channel: null, to: null },
    })
    render(<Page />)
    fireEvent.click(screen.getByText('accept'))
    await waitFor(() => expect(then).toHaveBeenCalled())
    expect(toast.warning.mock.calls[0][0]).toContain('Remember to call them')
    expect(screen.queryByLabelText('Message')).not.toBeInTheDocument()
  })
})
