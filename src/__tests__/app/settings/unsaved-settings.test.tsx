/**
 * Leaving a settings page with something typed and not saved.
 *
 * A settings form saves only when Save is pressed. A click on another page in
 * the settings menu used to throw the typing away without a word.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { type MouseEvent, useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfirmProvider } from '@/components/confirm-dialog'
import {
  UnsavedSettingsGuard,
  useUnsavedSettings,
} from '@/app/(authenticated)/settings/unsaved-settings'

const went = vi.fn()

function Form() {
  const [name, setName] = useState('Bergen Auto')
  const [saving, setSaving] = useState(false)
  const markSaved = useUnsavedSettings([name], saving)
  const save = async () => {
    setSaving(true)
    await Promise.resolve()
    setSaving(false)
    markSaved()
  }
  return (
    <>
      <input aria-label="name" value={name} onChange={(e) => setName(e.target.value)} />
      <button type="button" onClick={save}>
        Save
      </button>
    </>
  )
}

function open() {
  const follow = (event: MouseEvent) => {
    event.preventDefault()
    went()
  }
  render(
    <ConfirmProvider>
      <a href="/settings/tax" onClick={follow}>
        Tax
      </a>
      <UnsavedSettingsGuard>
        <Form />
      </UnsavedSettingsGuard>
    </ConfirmProvider>
  )
}
const type = (name: string) =>
  fireEvent.change(screen.getByLabelText('name'), { target: { value: name } })
const leave = () => fireEvent.click(screen.getByText('Tax'))
const question = () => screen.findByRole('alertdialog', { name: 'Leave without saving?' })

beforeEach(() => went.mockReset())

describe('leaving a settings page', () => {
  it('goes straight on when nothing was changed', () => {
    open()
    leave()
    expect(went).toHaveBeenCalledTimes(1)
  })

  it('asks when something was, and staying keeps what was typed', async () => {
    open()
    type('Bergen Autoverksted')
    leave()
    const dialog = await question()
    expect(went).not.toHaveBeenCalled()

    fireEvent.click(within(dialog).getAllByRole('button')[0])
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(screen.getByLabelText('name')).toHaveValue('Bergen Autoverksted')
    expect(went).not.toHaveBeenCalled()

    // And asks again the next time.
    leave()
    await question()
  })

  it('leaves when told to', async () => {
    open()
    type('Bergen Autoverksted')
    leave()
    const dialog = await question()
    const buttons = within(dialog).getAllByRole('button')
    fireEvent.click(buttons[buttons.length - 1])
    await waitFor(() => expect(went).toHaveBeenCalledTimes(1))
  })

  it('does not ask once it is saved, or typed back to what it was', async () => {
    open()
    type('Bergen Autoverksted')
    fireEvent.click(screen.getByText('Save'))
    await waitFor(() => {
      leave()
      expect(went).toHaveBeenCalled()
    })
    went.mockReset()
    type('Oslo')
    type('Bergen Autoverksted')
    leave()
    expect(went).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })
})
