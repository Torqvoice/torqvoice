/**
 * Changing a status from the work order list offers to tell the customer. The
 * mail's subject named the status as it is stored ("waiting-parts"), in the
 * language of whoever changed it. It now comes with the message, both in the
 * workshop's language.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/work-orders',
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const order = {
  id: 'job_1',
  title: 'Brakes',
  status: 'in-progress',
  serviceDate: new Date('2026-05-01T10:00:00Z'),
  startDateTime: null,
  promisedAt: null,
  updatedAt: new Date('2026-05-01T10:00:00Z'),
  techName: null,
  totalAmount: 0,
  invoiceNumber: null,
  customer: { id: 'cust_1', name: 'Kari', email: 'kari@example.com', phone: null },
  vehicle: null,
}
vi.mock('@/components/infinite-list/use-infinite-rows', () => ({
  useInfiniteRows: () => ({ rows: [order], firstPage: { statusCounts: {} } }),
}))
vi.mock('@/components/infinite-list/infinite-list-footer', () => ({
  InfiniteListCount: () => null,
  InfiniteListFooter: () => null,
  InfiniteTableFooter: () => null,
}))
vi.mock('@/features/vehicles/Actions/getWorkOrderRows', () => ({ getWorkOrderRows: vi.fn() }))
vi.mock('@/features/vehicles/Actions/serviceActions', () => ({
  updateServiceStatus: async () => ({ success: true }),
}))
const getSmsTemplates = vi.hoisted(() => vi.fn())
vi.mock('@/features/sms/Actions/smsActions', () => ({ getSmsTemplates }))
// The row's right-click menu, open.
vi.mock('@/components/ui/context-menu', () => {
  const Box = ({ children }: { children?: React.ReactNode }) => <>{children}</>
  return {
    ContextMenu: Box,
    ContextMenuTrigger: Box,
    ContextMenuContent: ({ children }: { children?: React.ReactNode }) => <td>{children}</td>,
    ContextMenuItem: ({
      children,
      onClick,
    }: {
      children?: React.ReactNode
      onClick?: () => void
    }) => (
      <button type="button" role="menuitem" onClick={onClick}>
        {children}
      </button>
    ),
    ContextMenuSeparator: () => null,
  }
})
vi.mock('@/components/vehicle-picker-dialog', () => ({ VehiclePickerDialog: () => null }))
vi.mock('@/components/notify-customer-dialog', () => ({
  NotifyCustomerDialog: ({ emailSubject }: { emailSubject: string }) => (
    <p data-testid="subject">{emailSubject}</p>
  ),
}))

import { WorkOrdersClient } from '@/app/(authenticated)/work-orders/work-orders-client'

async function subjectAfterWaitingForParts() {
  render(
    <WorkOrdersClient
      data={{} as never}
      search=""
      statusFilter=""
      columns={[]}
      sortBy=""
      sortOrder="desc"
    />
  )
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Waiting Parts' }))
  return (await waitFor(() => screen.getByTestId('subject'))).textContent
}

it("mails with the subject the workshop's language gives", async () => {
  getSmsTemplates.mockResolvedValue({
    success: true,
    data: {
      templates: {},
      notify: {
        statusChangeSubjects: { 'waiting-parts': 'Kjøretøystatus oppdatert: Venter på deler' },
      },
    },
  })
  expect(await subjectAfterWaitingForParts()).toBe('Kjøretøystatus oppdatert: Venter på deler')
})

it('still names the status when the texts cannot be read', async () => {
  getSmsTemplates.mockResolvedValue({ success: false })
  expect(await subjectAfterWaitingForParts()).toBe('Vehicle Status Update: Waiting Parts')
})
