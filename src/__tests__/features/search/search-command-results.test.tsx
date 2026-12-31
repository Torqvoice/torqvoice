/**
 * What a row of the search box says and where it goes. A part opened the whole
 * inventory instead of the part, "in stock" was English in every language,
 * quotes and inspections showed the stored word ("in_progress"), and ten jobs
 * were listed with nothing saying there were more.
 */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const noop = () => undefined
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe = noop
    unobserve = noop
    disconnect = noop
  }
)
Element.prototype.scrollIntoView = noop

const go = vi.hoisted(() => vi.fn())
const globalSearch = vi.hoisted(() => vi.fn())
vi.mock('@/hooks/use-guarded-push', () => ({ useGuardedPush: () => go }))
vi.mock('@/features/search/Actions/searchActions', () => ({
  globalSearch,
  getRecentCustomers: vi.fn(async () => ({ success: true, data: [] })),
}))
vi.mock('@/features/fault-codes/Actions/searchFaultCodes', () => ({ searchFaultCodes: vi.fn() }))
vi.mock('@/features/search/Lib/settingsItems', () => ({
  CRUMB: ' › ',
  useSettingsSearchItems: () => [],
}))
vi.mock('@/features/shortcuts/Components/ShortcutsProvider', () => ({
  useShortcut: vi.fn(),
  useShortcuts: () => ({ openHelp: vi.fn() }),
}))
vi.mock('@/features/shortcuts/Components/ShortcutKeys', () => ({ ShortcutKeys: () => null }))

import { SearchCommand } from '@/features/search/Components/SearchCommand'
import { openSearch } from '@/features/search/Lib/open'

const NOTHING = {
  vehicles: [],
  customers: [],
  services: [],
  parts: [],
  quotes: [],
  reminders: [],
  inspections: [],
  tireSets: [],
  appointments: [],
}
const car = { id: 'car', make: 'Volvo', model: 'V70', year: 2012, licensePlate: 'HU 12345' }
const jobs = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    id: `job-${i}`,
    title: `Brakes ${i}`,
    invoiceNumber: null,
    vehicle: { ...car, customer: { name: 'Kari Hansen' } },
  }))

async function search(
  query: string,
  found: Partial<Record<keyof typeof NOTHING, unknown[]>>,
  visibleSubjects?: string[]
) {
  globalSearch.mockResolvedValue({ success: true, data: { ...NOTHING, ...found } })
  render(<SearchCommand visibleSubjects={visibleSubjects} />)
  act(() => {
    openSearch()
  })
  fireEvent.change(await screen.findByRole('combobox'), { target: { value: query } })
}

beforeEach(() => {
  go.mockReset()
  window.localStorage.clear()
})

describe('the search box', () => {
  it('opens the inventory on the part that was clicked', async () => {
    await search('brake', {
      parts: [
        { id: 'p1', name: 'Brake Pad Set', partNumber: 'BP 1/2', quantity: 4, unit: null },
        { id: 'p2', name: 'Brake & clutch fluid', partNumber: null, quantity: 1, unit: null },
      ],
    })
    expect(await screen.findByText('4 in stock')).toBeInTheDocument()
    fireEvent.click(screen.getByText('Brake Pad Set'))
    expect(go).toHaveBeenLastCalledWith('/inventory?search=BP%201%2F2')
  })

  it('searches the inventory by name for a part without a number', async () => {
    await search('brake', {
      parts: [
        { id: 'p2', name: 'Brake & clutch fluid', partNumber: null, quantity: 1, unit: null },
      ],
    })
    fireEvent.click(await screen.findByText('Brake & clutch fluid'))
    expect(go).toHaveBeenLastCalledWith('/inventory?search=Brake%20%26%20clutch%20fluid')
  })

  it('says the status of a quote and an inspection in words', async () => {
    await search('volvo', {
      quotes: [{ id: 'q1', title: 'New brakes', quoteNumber: 'Q-1', status: 'changes_requested' }],
      inspections: [
        {
          id: 'i1',
          status: 'in_progress',
          createdAt: new Date(),
          template: { name: 'Yearly check' },
          vehicle: car,
        },
      ],
    })
    expect(await screen.findByText('Changes Requested')).toBeInTheDocument()
    expect(screen.getByText(/In Progress/)).toBeInTheDocument()
    expect(screen.queryByText(/in_progress|changes_requested/)).toBeNull()
  })

  it('names the customer on a job, and offers the rest of the jobs when there may be more', async () => {
    await search('hansen & co', { services: jobs(10) })
    expect((await screen.findAllByText(/Kari Hansen/)).length).toBe(10)
    fireEvent.click(screen.getByText('See all in Work Orders'))
    expect(go).toHaveBeenLastCalledWith('/work-orders?status=all&search=hansen%20%26%20co')
  })

  it('offers no more jobs when all of them are shown', async () => {
    await search('hansen', { services: jobs(9) })
    await screen.findAllByText(/Kari Hansen/)
    expect(screen.queryByText('See all in Work Orders')).toBeNull()
  })

  it('does not offer the work order list to a role that cannot open it', async () => {
    await search('hansen', { services: jobs(10) }, ['services'])
    await screen.findAllByText(/Kari Hansen/)
    expect(screen.queryByText('See all in Work Orders')).toBeNull()
  })

  it('offers the observations page', async () => {
    await search('observations', {})
    fireEvent.click(await screen.findByText('Observations'))
    expect(go).toHaveBeenLastCalledWith('/observations')
  })
})
