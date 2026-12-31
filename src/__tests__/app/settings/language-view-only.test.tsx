/**
 * Settings, Localization, for a role that may look at settings but not change
 * them. The three language choices save as they are changed. They could still
 * be switched, showed the new choice, saved nothing and said nothing.
 */
import { render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('@/features/settings/Actions/settingsActions', () => ({ setSettings: vi.fn() }))
vi.mock('@/i18n/actions', () => ({ setLocale: vi.fn() }))

import { LocalizationSettings } from '@/app/(authenticated)/settings/localization/localization-settings'
import { SettingsPermissionProvider } from '@/app/(authenticated)/settings/settings-permission-context'

function languageControls(canEdit: boolean) {
  const { container } = render(
    <SettingsPermissionProvider canEdit={canEdit}>
      <LocalizationSettings settings={{}} />
    </SettingsPermissionProvider>
  )
  return [
    screen.getByRole('combobox', { name: 'Language' }),
    container.querySelector('#localization-force-customer-locale [role=switch]'),
    container.querySelector('#localization-document-second-locale [role=combobox]'),
  ] as HTMLElement[]
}

it('locks the language choices for someone who may only look', () => {
  for (const control of languageControls(false)) expect(control).toBeDisabled()
})

it('leaves them open for someone who may change settings', () => {
  for (const control of languageControls(true)) expect(control).toBeEnabled()
})
