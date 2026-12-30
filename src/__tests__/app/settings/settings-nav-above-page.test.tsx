import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SettingsNav } from '@/app/(authenticated)/settings/settings-nav'

let pathname = '/settings/team'
vi.mock('next/navigation', () => ({
  usePathname: () => pathname,
  useRouter: () => ({ push: vi.fn() }),
}))

/**
 * On a phone and an upright tablet the settings menu sits above the page as
 * one button. It names the page that is open and says the rest are behind it,
 * and the list has the same headings as the menu on a computer.
 */
describe('the settings menu above the page', () => {
  const original = Element.prototype.scrollIntoView
  beforeEach(() => {
    Element.prototype.scrollIntoView = () => undefined
  })
  afterEach(() => {
    Element.prototype.scrollIntoView = original
    vi.unstubAllGlobals()
  })

  it('names the open page and says where the others are', () => {
    pathname = '/settings/team'
    render(<SettingsNav isCloud supportEnabled mobile />)

    const menu = screen.getByRole('combobox', { name: 'Team, All settings' })
    expect(menu).toHaveTextContent('Team')
    expect(menu).toHaveTextContent('All settings')
  })

  it('lists the pages under their headings', async () => {
    pathname = '/settings/team'
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {
          // nothing to watch in a test
        }
        unobserve() {
          // nothing to release in a test
        }
        disconnect() {
          // nothing to release in a test
        }
      }
    )
    render(<SettingsNav isCloud supportEnabled mobile />)
    const menu = screen.getByRole('combobox', { name: 'Team, All settings' })
    fireEvent.keyDown(menu, { key: 'Enter' })

    const list = await screen.findByRole('listbox')
    const workshop = within(list).getByRole('group', { name: 'Workshop' })
    expect(
      within(workshop).getByRole('option', { name: 'Opening hours and holidays' })
    ).toBeInTheDocument()
  })

  it('counts one integration as the Integrations page', () => {
    pathname = '/settings/integrations/stripe'
    render(<SettingsNav isCloud supportEnabled mobile />)

    expect(screen.getByRole('combobox', { name: 'Integrations, All settings' })).toBeInTheDocument()
  })
})
