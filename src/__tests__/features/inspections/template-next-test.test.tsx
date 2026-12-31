/** The next test date a checklist fills in on its inspections. */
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

const template = {
  id: 'tpl',
  name: 'Annual inspection',
  description: null,
  isDefault: false,
  severityScale: 'eu',
  sections: [{ name: 'Wheels', sortOrder: 0, items: [{ name: 'Tread', sortOrder: 0 }] }],
}
const save = () =>
  act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Save changes' })))

it('shows the saved interval and sends it back', async () => {
  render(
    <TemplateForm
      open
      onOpenChange={() => undefined}
      template={{ ...template, nextTestMonths: 6 }}
    />
  )
  expect(screen.getByLabelText('Next test due')).toHaveTextContent('6 months')
  await save()
  expect(vi.mocked(updateTemplate).mock.calls[0][0]).toMatchObject({ nextTestMonths: 6 })
})

it('cites the directive only for an EU checklist', () => {
  const { unmount } = render(
    <TemplateForm open onOpenChange={() => undefined} template={template} />
  )
  expect(screen.getByLabelText('Next test due')).toHaveTextContent('Not set')
  expect(screen.queryByText(/Directive/)).not.toBeInTheDocument()
  unmount()
  render(
    <TemplateForm
      open
      onOpenChange={() => undefined}
      template={{ ...template, standard: 'eu-2014-45' }}
    />
  )
  expect(screen.getByText(/Directive 2014/)).toBeInTheDocument()
})
