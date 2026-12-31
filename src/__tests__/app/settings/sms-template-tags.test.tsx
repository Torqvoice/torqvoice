/**
 * The texts under Settings, Templates, SMS.
 *
 * A tag typed a little wrong, such as {companyName}, reached the customer as
 * it was written. The page now says so, and pressing a tag puts it in the text.
 */
import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams('tab=sms'),
}))
vi.mock('@/features/settings/Actions/settingsActions', () => ({ setSettings: vi.fn() }))
vi.mock('@/features/invoice-designer/Actions/documentDesignActions', () => ({
  applyDocumentDesign: vi.fn(),
  setDocumentDesignRule: vi.fn(),
}))
vi.mock('@/features/invoice-designer/Components/PresetPreview', () => ({
  DesignPreview: () => null,
  PresetPreview: () => null,
}))
vi.mock('@/features/inspections/Components/TemplateListClient', () => ({
  TemplateListClient: () => null,
}))
vi.mock('@/features/condition-map/Components/MarkTypeSettings', () => ({
  MarkTypeSettings: () => null,
}))

import { TemplateSettings } from '@/app/(authenticated)/settings/templates/template-settings'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'

const text = () => screen.getByLabelText('Status: Completed') as HTMLTextAreaElement
const tag = (name: string) => {
  const field = text().parentElement as HTMLElement
  fireEvent.click(within(field).getByRole('button', { name }))
}
function open(body: string) {
  render(
    <TemplateSettings
      initialSmsTemplates={{ [SETTING_KEYS.SMS_TEMPLATE_STATUS_COMPLETED]: body }}
    />
  )
}

describe('a text to customers', () => {
  it('gets a pressed tag at its end, or where the cursor is', () => {
    open('Your car is done. ')
    tag('{company_name}')
    expect(text()).toHaveValue('Your car is done. {company_name}')

    text().focus()
    text().setSelectionRange(0, 4)
    tag('{customer_name}')
    expect(text()).toHaveValue('{customer_name} car is done. {company_name}')
  })

  it('warns about a tag the customer would see as it is written', () => {
    open('Hi from {companyName}')
    expect(screen.getByText(/The customer will see \{companyName\} exactly/)).toBeInTheDocument()
    fireEvent.change(text(), { target: { value: 'Hi from {company_name}' } })
    expect(screen.queryByText(/The customer will see/)).toBeNull()
  })
})
