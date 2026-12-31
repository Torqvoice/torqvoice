/**
 * The labor presets page keeps its form mounted. A preset just saved was still
 * filled in when Add was pressed again, with no word that it had been saved,
 * so it looked as if nothing had happened and was saved twice.
 */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { expect, it, vi } from 'vitest'

const createLaborPreset = vi.hoisted(() => vi.fn(async () => ({ success: true, data: {} })))
const success = vi.hoisted(() => vi.fn())
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { success } }))
vi.mock('@/components/glass-modal', () => ({ useGlassModal: () => ({ open: vi.fn() }) }))
vi.mock('@/features/labor-presets/Actions/laborPresetActions', () => ({
  createLaborPreset,
  updateLaborPreset: vi.fn(),
}))

import { LaborPresetForm } from '@/features/labor-presets/Components/LaborPresetForm'

function Page() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Add
      </button>
      <LaborPresetForm
        open={open}
        onOpenChange={setOpen}
        defaultLaborRate={900}
        inventoryParts={[]}
        currencyCode="NOK"
      />
    </>
  )
}

it('says the preset was saved, and opens empty for the next one', async () => {
  render(<Page />)
  fireEvent.click(screen.getByRole('button', { name: 'Add' }))
  fireEvent.change(await screen.findByRole('textbox', { name: 'Name' }), {
    target: { value: 'Oil change' },
  })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Create Preset' }))
  })
  expect(createLaborPreset).toHaveBeenCalledTimes(1)
  expect(success).toHaveBeenCalledWith('Preset saved')
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { name: 'Add' }))
  expect(await screen.findByRole('textbox', { name: 'Name' })).toHaveValue('')
})
