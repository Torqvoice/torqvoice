/**
 * The language list in the account menu. With more languages than fit at a
 * glance, it has the same search box as the app's other dropdowns, and finds
 * a language by its own name, its English name or its code.
 */

import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { LocaleMenuSearch } from '@/components/locale-menu-search'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@/components/ui/dropdown-menu'

// biome-ignore lint/suspicious/noEmptyBlockStatements: a stub that measures nothing
const noop = () => {}
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe = noop
    unobserve = noop
    disconnect = noop
  }
)
Element.prototype.scrollIntoView = noop

function search(text: string) {
  fireEvent.change(screen.getByPlaceholderText('Search...'), { target: { value: text } })
}

function names() {
  return screen.getAllByRole('option').map((o) => o.textContent)
}

describe('LocaleMenuSearch', () => {
  it('lists every language and marks the current one', () => {
    render(<LocaleMenuSearch value="de" onSelect={vi.fn()} />)
    expect(names()).toContain('English')
    expect(names()).toContain('Lietuvių')
    expect(screen.getByRole('option', { name: 'Deutsch' }).querySelector('svg')).toHaveClass(
      'opacity-100'
    )
  })

  it('finds a language by its own name', () => {
    render(<LocaleMenuSearch value="en" onSelect={vi.fn()} />)
    search('liet')
    expect(names()).toEqual(['Lietuvių'])
  })

  it('finds a language typed without its accents', () => {
    render(<LocaleMenuSearch value="en" onSelect={vi.fn()} />)
    search('lietuviu')
    expect(names()).toEqual(['Lietuvių'])
    search('turkce')
    expect(names()).toEqual(['Türkçe'])
  })

  it('finds a language by its English name or its code', () => {
    render(<LocaleMenuSearch value="en" onSelect={vi.fn()} />)
    search('lithuan')
    expect(names()).toEqual(['Lietuvių'])
    search('german')
    expect(names()).toEqual(['Deutsch'])
    search('nb')
    expect(names()).toEqual(['Norsk Bokmål'])
    search('latvian')
    expect(names()).toEqual(['Latviešu'])
  })

  it('says so when nothing matches', () => {
    render(<LocaleMenuSearch value="en" onSelect={vi.fn()} />)
    search('klingon')
    expect(screen.queryAllByRole('option')).toHaveLength(0)
    expect(screen.getByText('Nothing matches')).toBeInTheDocument()
  })

  it('picks a language by click and by Enter', () => {
    const onSelect = vi.fn()
    render(<LocaleMenuSearch value="en" onSelect={onSelect} />)
    fireEvent.click(screen.getByRole('option', { name: 'Polski' }))
    expect(onSelect).toHaveBeenLastCalledWith('pl')
    search('francais')
    expect(screen.getByRole('option', { name: 'Français' })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    fireEvent.keyDown(screen.getByPlaceholderText('Search...'), { key: 'Enter' })
    expect(onSelect).toHaveBeenLastCalledWith('fr')
  })

  it('keeps typed keys from reaching the menu around it, but lets Escape through', () => {
    const outer = vi.fn()
    render(
      <div onKeyDown={(e) => outer(e.key)}>
        <LocaleMenuSearch value="en" onSelect={vi.fn()} />
      </div>
    )
    const input = screen.getByPlaceholderText('Search...')
    fireEvent.keyDown(input, { key: 'a' })
    fireEvent.keyDown(input, { key: 'ArrowLeft' })
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(outer.mock.calls).toEqual([['Escape']])
  })

  it('has the search box focused when the submenu is opened from the keyboard', async () => {
    render(
      <DropdownMenu open>
        <DropdownMenuContent>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>English</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <LocaleMenuSearch value="en" onSelect={vi.fn()} />
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        </DropdownMenuContent>
      </DropdownMenu>
    )
    const trigger = screen.getByRole('menuitem', { name: 'English' })
    trigger.focus()
    fireEvent.keyDown(trigger, { key: 'ArrowRight' })
    const input = await screen.findByPlaceholderText('Search...')
    await waitFor(() => expect(input).toHaveFocus())
  })
})
