/**
 * The dashboard's inspection cards. A quote for a customer's request is raised
 * by the same action as on the inspection itself, which prices what they
 * ticked and carries their message, and a dangerous defect counts as a check
 * that was done and failed.
 */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { push } = vi.hoisted(() => ({ push: vi.fn() }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/features/inspections/Actions/inspectionActions', () => ({
  createQuoteFromInspection: vi.fn(),
}))
vi.mock('@/features/inspections/Actions/quoteRequestActions', () => ({
  updateQuoteRequestStatus: vi.fn(),
}))
vi.mock('@/features/dashboard/Components/DashboardGrid', () => ({
  DashboardGrid: ({ cardNodes }: { cardNodes: Record<string, React.ReactNode> }) => (
    <div>
      {Object.entries(cardNodes).map(([id, node]) => (
        <section key={id}>{node}</section>
      ))}
    </div>
  ),
}))

import { toast } from 'sonner'
import { DashboardClient } from '@/app/(authenticated)/(dashboard)/dashboard-client'
import { ConfirmProvider } from '@/components/confirm-dialog'
import { createQuoteFromInspection } from '@/features/inspections/Actions/inspectionActions'
import { updateQuoteRequestStatus } from '@/features/inspections/Actions/quoteRequestActions'

type Props = React.ComponentProps<typeof DashboardClient>

const vehicle = { id: 'veh', make: 'Volvo', model: 'V60', year: 2019, licensePlate: 'AB 12345' }
const item = (id: string, condition: string) => ({
  id,
  name: id,
  section: 'Wheels',
  condition,
  notes: null,
})
const items = [item('tyres', 'dangerous'), item('wipers', 'attention'), item('horn', 'pass')]

const show = (props: Partial<Props>) =>
  render(
    <ConfirmProvider>
      <DashboardClient
        stats={{
          isAdmin: true,
          activeJobs: 0,
          pendingJobs: 0,
          totalParts: 0,
          lowStockParts: 0,
          totalCustomers: 0,
          todaysServices: [],
          recentServices: [],
        }}
        {...props}
      />
    </ConfirmProvider>
  )

const requests = [
  {
    id: 'req',
    message: 'Only the tyres',
    selectedItemIds: ['tyres'],
    createdAt: new Date('2026-11-24T10:00:00Z'),
    inspection: { id: 'insp', vehicle: { ...vehicle, customer: { id: 'c', name: 'Alex' } }, items },
  },
] as unknown as Props['quoteRequests']

const createQuote = () =>
  act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Create Quote' })))

beforeEach(() => vi.clearAllMocks())

describe('a quote request on the dashboard', () => {
  it('becomes the quote the inspection page would make', async () => {
    vi.mocked(createQuoteFromInspection).mockResolvedValue({
      success: true,
      data: { id: 'quote', quoteNumber: 'QT-1' },
    })
    show({ quoteRequests: requests })
    await createQuote()
    expect(createQuoteFromInspection).toHaveBeenCalledWith('insp')
    expect(push).toHaveBeenCalledWith('/quotes/quote')
  })

  it('stays a request when no quote could be made', async () => {
    vi.mocked(createQuoteFromInspection).mockResolvedValue({ success: false, error: 'Refused' })
    show({ quoteRequests: requests })
    await createQuote()
    expect(updateQuoteRequestStatus).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledWith('Refused')
    expect(push).not.toHaveBeenCalled()
  })
})

it('counts a dangerous check among those inspected', () => {
  show({
    inProgressInspections: [
      {
        id: 'insp',
        createdAt: new Date('2026-11-24T10:00:00Z'),
        vehicle,
        template: { name: 'Annual test' },
        items: [...items, item('lights', 'not_inspected')],
      },
    ] as unknown as Props['inProgressInspections'],
  })
  expect(screen.getByText(/Annual test · 3\/4/)).toBeInTheDocument()
})
