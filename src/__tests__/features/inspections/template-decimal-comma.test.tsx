/**
 * The limits of a measured check are typed with a comma in most of Europe.
 * The comma used to be refused as it was typed, so "1,6" became a limit of 16.
 */
import { act, fireEvent, render as renderBare, screen } from '@testing-library/react'
import type { ReactElement } from 'react'
import { ConfirmProvider } from '@/components/confirm-dialog'
import { expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/features/inspections/Actions/templateActions', () => ({
  createTemplate: vi.fn(async () => ({ success: true })),
  updateTemplate: vi.fn(async () => ({ success: true })),
}))

import { updateTemplate } from '@/features/inspections/Actions/templateActions'
import { TemplateForm } from '@/features/inspections/Components/TemplateForm'

// The forms ask before closing through the shared confirm dialog, so every
// render sits inside its provider, as the app's layout does.
const render = (ui: ReactElement) => renderBare(ui, { wrapper: ConfirmProvider })

vi.stubGlobal(
  'ResizeObserver',
  class {
    observe = vi.fn()
    unobserve = vi.fn()
    disconnect = vi.fn()
  }
)

it('takes 1,6 as the limit 1.6', async () => {
  render(
    <TemplateForm
      open
      onOpenChange={() => undefined}
      template={{
        id: 'tpl',
        name: 'Tyres',
        description: null,
        isDefault: false,
        sections: [
          {
            name: 'Wheels',
            sortOrder: 0,
            items: [{ name: 'Tread', sortOrder: 0, inputType: 'measurement', unit: 'mm' }],
          },
        ],
      }}
    />
  )
  fireEvent.click(screen.getByRole('button', { name: /^Configure/ }))
  const minimum = screen.getByLabelText<HTMLInputElement>('Minimum')
  for (const key of '1,6') fireEvent.change(minimum, { target: { value: minimum.value + key } })
  expect(minimum).toHaveValue('1,6')

  await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Save changes' })))
  expect(vi.mocked(updateTemplate).mock.calls[0][0]).toMatchObject({
    sections: [{ items: [{ minValue: 1.6, maxValue: null }] }],
  })
})
