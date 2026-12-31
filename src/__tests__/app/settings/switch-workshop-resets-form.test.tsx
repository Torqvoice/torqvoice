/**
 * Switching workshop while a settings page is open.
 *
 * The page asked the server again and got the new workshop's settings, but a
 * form keeps what it started with. It went on showing the first workshop's
 * name, address and VAT number, and Save wrote them to the second one.
 */
import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'

const workshop = vi.hoisted(() => ({ id: 'org-1' }))

vi.mock('@/lib/get-layout-data', () => ({
  getLayoutData: async () => ({
    status: 'ok',
    userId: 'u1',
    role: 'owner',
    organizationId: workshop.id,
    organizationCreatedAt: null,
  }),
}))
vi.mock('@/lib/features', () => ({ getFeatures: async () => ({}) }))
vi.mock('@/lib/torqvoice-com-link', () => ({ isCloudLinked: async () => false }))
vi.mock('@/lib/support', () => ({ isSupportEnabled: async () => false }))
vi.mock('@/lib/cached-session', () => ({ getCachedMembership: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: vi.fn() }))
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }))
vi.mock('@/components/page-header', () => ({ PageHeader: () => null }))
vi.mock('@/app/(authenticated)/settings/settings-nav', () => ({ SettingsNav: () => null }))
vi.mock('@/features/settings/Components/SettingsSpotlight', () => ({
  SettingsSpotlight: () => null,
}))

import { ConfirmProvider } from '@/components/confirm-dialog'
import SettingsLayout from '@/app/(authenticated)/settings/layout'
import { SettingsShell } from '@/app/(authenticated)/settings/settings-shell'

/** Holds what it was first given, as the settings forms do. */
function Form({ name }: { name: string }) {
  const [value, setValue] = useState(name)
  return <input aria-label="name" value={value} onChange={(e) => setValue(e.target.value)} />
}
/** The layout answers with the settings frame, a server component of its own. */
const page = async (name: string) => {
  const frame = await SettingsLayout({ children: <Form name={name} /> })
  return SettingsShell(frame.props)
}

describe('a settings form', () => {
  it("shows the other workshop's values after switching to it", async () => {
    workshop.id = 'org-1'
    const { rerender } = render(await page('Bergen Auto'), { wrapper: ConfirmProvider })
    workshop.id = 'org-2'
    rerender(await page('Oslo Auto'))
    expect(screen.getByLabelText('name')).toHaveValue('Oslo Auto')
  })

  it('keeps what is being typed when the same workshop refreshes', async () => {
    workshop.id = 'org-1'
    const { rerender } = render(await page('Bergen Auto'), { wrapper: ConfirmProvider })
    fireEvent.change(screen.getByLabelText('name'), { target: { value: 'Bergen Autoverksted' } })
    rerender(await page('Bergen Auto'))
    expect(screen.getByLabelText('name')).toHaveValue('Bergen Autoverksted')
  })
})
