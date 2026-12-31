/**
 * A customer's answer to a status report. When it could not be sent the page
 * used to look as if nothing had happened, so the customer waited for a
 * workshop that had never heard from them.
 */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'

const { refresh, submit } = vi.hoisted(() => ({ refresh: vi.fn(), submit: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))
vi.mock('@/features/status-reports/Actions/submitFeedback', () => ({
  submitStatusReportFeedback: submit,
}))

import { StatusReportView } from '@/app/(public)/share/status-report/[orgId]/[token]/status-report-view'

const props = {
  report: {
    id: 'r1',
    title: 'Brake pads',
    message: null,
    videoUrl: null,
    videoFileName: null,
    status: 'sent',
    createdDay: '01/12/2026',
    customerFeedback: null,
    feedbackAt: null,
  },
  service: { title: 'Brakes' },
  vehicle: null,
  workshopName: 'Fjord Auto',
  workshopPhone: '+47 22 33 44 55',
  primaryColor: '#d97706',
  token: 'tok',
} as unknown as Parameters<typeof StatusReportView>[0]

beforeEach(() => {
  refresh.mockReset()
  submit.mockReset()
})

async function send(text: string) {
  await userEvent.type(screen.getByRole('textbox'), text)
  await userEvent.click(screen.getByRole('button', { name: 'Submit Feedback' }))
}

it('says so when the answer could not be sent, and keeps what was written', async () => {
  submit.mockRejectedValue(new Error('offline'))
  render(<StatusReportView {...props} />)
  await send('Go ahead')
  expect(await screen.findByRole('alert')).toHaveTextContent('Failed to submit feedback')
  expect(screen.getByRole('textbox')).toHaveValue('Go ahead')
  expect(refresh).toHaveBeenCalled()
})

it('shows the customer what they answered', async () => {
  submit.mockResolvedValue({ success: true })
  render(<StatusReportView {...props} />)
  await send('Go ahead')
  expect(await screen.findByText('Go ahead')).toBeInTheDocument()
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
})
