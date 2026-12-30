/**
 * A tire set's quotes and work orders name their status as every other list
 * does. The card printed the stored value: "changes_requested", "in-progress".
 */
import { render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }))

import { TireJobsCard } from '@/features/tire-hotel/Components/TireJobsCard'

it('says the status in words', () => {
  const on = new Date('2026-12-01T12:00:00Z')
  render(
    <TireJobsCard
      tireSetId="set-1"
      hasVehicle
      hasCustomer
      currencyCode="EUR"
      onCreate={vi.fn()}
      jobs={{
        quotes: [
          {
            id: 'q-1',
            quoteNumber: 'QT-1',
            status: 'changes_requested',
            totalAmount: 100,
            createdAt: on,
            convertedToId: null,
          },
        ],
        workOrders: [
          {
            id: 'j-1',
            invoiceNumber: 'INV-1',
            status: 'in-progress',
            totalAmount: 100,
            serviceDate: on,
            vehicleId: 'v-1',
          },
        ],
      }}
    />
  )
  expect(screen.getByText('Changes Requested')).toBeInTheDocument()
  expect(screen.getByText('In Progress')).toBeInTheDocument()
})
