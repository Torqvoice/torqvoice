/** The Storage Layout page: a location's name can be put right, and one with tires stays. */
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const actions = vi.hoisted(() => ({
  createWarehouse: vi.fn(),
  updateWarehouse: vi.fn(),
  deleteWarehouse: vi.fn(),
  deleteLocation: vi.fn(),
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('@/features/tire-hotel/Actions/storageActions', () => actions)
vi.mock('sonner', () => ({ toast }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('@/features/tire-hotel/Components/LocationFormDialog', () => ({
  LocationFormDialog: () => null,
}))

import { StorageClient } from '@/app/(authenticated)/tire-hotel/storage/storage-client'
import { ConfirmProvider } from '@/components/confirm-dialog'

const show = (used: number) =>
  render(
    <ConfirmProvider>
      <StorageClient
        defaultCapacity={8}
        canEditSettings={false}
        warehouses={[
          {
            id: 'w-1',
            name: 'Contaner 2',
            address: 'Back yard',
            isDefault: true,
            summary: {
              capacity: 8,
              used,
              free: 8 - used,
              locationCount: 0,
              occupiedLocationCount: 0,
              band: 'free',
            },
            locations: [],
          } as never,
        ]}
      />
    </ConfirmProvider>
  )

beforeEach(() => {
  vi.clearAllMocks()
  actions.updateWarehouse.mockResolvedValue({ success: true })
})

describe('a storage location', () => {
  it('can be renamed', async () => {
    const user = userEvent.setup()
    show(0)

    // Drawn twice, for a phone and for a wider screen; CSS shows one of them.
    await user.click(screen.getAllByRole('button', { name: 'Edit location: Contaner 2' })[0])
    expect(screen.getByLabelText('Address')).toHaveValue('Back yard')
    await user.clear(screen.getByLabelText('Name'))
    await user.type(screen.getByLabelText('Name'), 'Container 2')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    expect(actions.updateWarehouse).toHaveBeenCalledWith({
      id: 'w-1',
      name: 'Container 2',
      address: 'Back yard',
    })
    expect(actions.createWarehouse).not.toHaveBeenCalled()
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Storage location updated'))
  })

  it('is not offered for deletion while tires are on its shelves', async () => {
    const user = userEvent.setup()
    show(4)

    await user.click(screen.getAllByRole('button', { name: 'Delete storage location' })[0])

    expect(toast.error).toHaveBeenCalledWith(
      'There are still 4 tires here. Move them or check them out first.'
    )
    expect(screen.queryByText('Delete Contaner 2?')).not.toBeInTheDocument()
    expect(actions.deleteWarehouse).not.toHaveBeenCalled()
  })
})
