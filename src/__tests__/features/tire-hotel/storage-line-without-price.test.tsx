import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const createQuoteFromTireSet = vi.hoisted(() => vi.fn())
vi.mock('@/features/tire-hotel/Actions/tireJobActions', () => ({
  createQuoteFromTireSet,
  createWorkOrderFromTireSet: vi.fn(),
  createInvoiceFromTireSet: vi.fn(),
  addTireSetToWorkOrder: vi.fn(),
  getOpenWorkOrdersForSet: vi.fn(),
  searchTireStock: vi.fn(async () => ({ success: true, data: [] })),
  getJobDraftForSet: vi.fn(async () => ({
    success: true,
    data: {
      quantity: 4,
      size: '205/55R16',
      matches: [],
      prep: [{ type: 'wash_tires', price: 150 }],
    },
  })),
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}))

import { NewTireJobDialog } from '@/features/tire-hotel/Components/NewTireJobDialog'

const quoteWith = async (seasonPrice: number) => {
  render(
    <NewTireJobDialog
      open
      onOpenChange={vi.fn()}
      tireSetId="set-1"
      mode="quote"
      hasVehicle
      currencyCode="NOK"
      defaultStoragePrice={seasonPrice}
    />
  )
  const create = await screen.findByRole('button', { name: 'Create quote' })
  await waitFor(() => expect(create).toBeEnabled())
  fireEvent.click(create)
  await waitFor(() => expect(createQuoteFromTireSet).toHaveBeenCalled())
  return createQuoteFromTireSet.mock.calls[0][0]
}

beforeEach(() => {
  vi.clearAllMocks()
  createQuoteFromTireSet.mockResolvedValue({ success: false, error: 'stop here' })
})

describe('storage on a quote from a stored set', () => {
  it('is left off when the workshop has set no price for it', async () => {
    expect(await quoteWith(0)).toMatchObject({ includeStorage: false })
  })

  it('is on, at the season price, when there is one', async () => {
    expect(await quoteWith(900)).toMatchObject({ includeStorage: true, storageAmount: 900 })
  })
})
