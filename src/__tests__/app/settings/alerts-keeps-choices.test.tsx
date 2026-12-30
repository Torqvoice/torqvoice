/**
 * What is chosen under Settings, Alerts is still chosen after a reload.
 *
 * Turning the technician status alert off was saved, but the page never asked
 * for the setting and showed the switch on again. "0 disables the limit" for
 * low stock emails was turned into 24 hours, both when saved and when read.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const store = vi.hoisted(() => ({ values: {} as Record<string, string> }))

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('@/lib/page-title', () => ({ settingsPageTitle: vi.fn() }))
vi.mock('@/features/settings/Actions/settingsActions', () => ({
  // Answers as the real one does: only the keys asked for.
  getSettings: vi.fn(async (keys: string[]) => ({
    success: true,
    data: Object.fromEntries(
      keys.filter((key) => key in store.values).map((key) => [key, store.values[key]])
    ),
  })),
  setSettings: vi.fn(async (entries: Record<string, string>) => {
    Object.assign(store.values, entries)
    return { success: true }
  }),
}))

import AlertsSettingsPage from '@/app/(authenticated)/settings/alerts/page'

const openPage = async () => render(await AlertsSettingsPage())

beforeEach(() => {
  store.values = {}
})

describe('Settings, Alerts', () => {
  it('shows the technician status alert off after it was turned off', async () => {
    const page = await openPage()
    const control = document.getElementById('technicianStatus') as HTMLElement
    expect(control).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(control)
    fireEvent.click(screen.getAllByRole('button', { name: /save/i })[0])
    await waitFor(() => expect(Object.values(store.values)).toContain('false'))
    page.unmount()

    await openPage()
    expect(document.getElementById('technicianStatus')).toHaveAttribute('aria-checked', 'false')
  })

  it('keeps 0 hours between low stock emails', async () => {
    store.values = {
      'inventory.lowStockAlerts.enabled': 'true',
      'inventory.lowStockAlerts.email': 'true',
    }
    const page = await openPage()
    fireEvent.change(document.getElementById('lowStockInterval') as HTMLElement, {
      target: { value: '0' },
    })
    const card = document.getElementById('alerts-low-stock') as HTMLElement
    fireEvent.click(card.querySelector('[data-save-shortcut]') as HTMLElement)
    await waitFor(() =>
      expect(store.values['inventory.lowStockAlerts.emailMinIntervalHours']).toBe('0')
    )
    page.unmount()

    await openPage()
    expect(document.getElementById('lowStockInterval')).toHaveValue(0)
  })
})
