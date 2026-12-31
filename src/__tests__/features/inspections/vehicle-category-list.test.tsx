/** The workshop's own vehicle categories, on the checklists' settings page. */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/features/inspections/Actions/saveVehicleCategories', () => ({
  saveVehicleCategories: vi.fn(async () => ({ success: true })),
}))

import { toast } from 'sonner'
import { saveVehicleCategories } from '@/features/inspections/Actions/saveVehicleCategories'
import { VehicleCategoryList } from '@/features/inspections/Components/VehicleCategoryList'

const press = async (name: string) =>
  act(async () => void fireEvent.click(screen.getByRole('button', { name })))

beforeEach(() => vi.clearAllMocks())

describe('vehicle categories', () => {
  it('says the EU categories are used until the workshop adds its own', async () => {
    render(<VehicleCategoryList categories={[]} />)
    expect(screen.getByText(/EU categories: M1, M2, M3/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument()

    await press('Add category')
    fireEvent.change(screen.getByLabelText('Category 1'), {
      target: { value: 'Class 1 light vehicle' },
    })
    await press('Add category')
    await press('Save')
    expect(saveVehicleCategories).toHaveBeenCalledWith(['Class 1 light vehicle'])
    // The line left empty is gone, and there is nothing more to save.
    expect(screen.queryByLabelText('Category 2')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument()
  })

  it('keeps what was typed when it could not be saved', async () => {
    vi.mocked(saveVehicleCategories).mockRejectedValueOnce(new Error('offline'))
    render(<VehicleCategoryList categories={['Class 1', 'Class 2']} />)
    fireEvent.click(screen.getAllByRole('button', { name: 'Move down' })[0])
    await press('Save')
    expect(saveVehicleCategories).toHaveBeenCalledWith(['Class 2', 'Class 1'])
    expect(toast.error).toHaveBeenCalled()
    expect(screen.getByLabelText('Category 1')).toHaveValue('Class 2')
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument()
  })
})
