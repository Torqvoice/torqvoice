/**
 * A form in a dialog keeps what was typed in it: once something is filled in,
 * a click outside does nothing and Escape, the X and Cancel ask first. An
 * untouched form closes at once, and a save never asks.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useEffect, useRef, useState } from 'react'
import { ConfirmProvider } from '@/components/confirm-dialog'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useDialogGuard } from '@/hooks/use-dialog-guard'

const closed = vi.fn()

/** One field in state, filled in on opening, and one that keeps its own text. */
function Form() {
  const [open, setOpen] = useState(true)
  const [title, setTitle] = useState('')
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => {
    if (open) setTitle('Oil change')
  }, [open])
  const onOpenChange = (next: boolean) => {
    setOpen(next)
    if (!next) closed()
  }
  const guard = useDialogGuard({ open, onOpenChange, values: () => [title], within: form })
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open again
      </button>
      <Dialog open={open} onOpenChange={guard.onOpenChange}>
        <DialogContent aria-describedby={undefined} onInteractOutside={guard.onInteractOutside}>
          <DialogTitle>Form</DialogTitle>
          <input aria-label="Title" value={title} onChange={(e) => setTitle(e.target.value)} />
          <form ref={form}>
            <input aria-label="Notes" defaultValue="" />
            <Popover>
              <PopoverTrigger>Pick a customer</PopoverTrigger>
              <PopoverContent>
                <input aria-label="Search" />
              </PopoverContent>
            </Popover>
          </form>
          <button type="button" onClick={() => guard.onOpenChange(false)}>
            Cancel form
          </button>
          <button type="button" onClick={() => onOpenChange(false)}>
            Save
          </button>
        </DialogContent>
      </Dialog>
    </>
  )
}

const type = (label: string, value: string) =>
  fireEvent.input(screen.getByLabelText(label), { target: { value } })
const pressEscape = () =>
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
/** A press on the dimmed page beside the dialog. */
const pressOutside = async () => {
  // Radix starts listening for it a moment after the dialog opens.
  await new Promise((resolve) => setTimeout(resolve, 10))
  const overlay = document.querySelector('[data-slot="dialog-overlay"]') as HTMLElement
  fireEvent.pointerDown(overlay, { button: 0, pointerType: 'mouse' })
  fireEvent.click(overlay)
}
const question = () => screen.queryByRole('alertdialog', { name: 'Leave without saving?' })

describe('a dialog with a form', () => {
  beforeEach(() => {
    closed.mockClear()
    render(<Form />, { wrapper: ConfirmProvider })
  })

  it('closes at once when nothing was typed, however it is closed', async () => {
    pressEscape()
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByText('Open again'))
    fireEvent.click(screen.getByText('Cancel form'))
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(2))
    fireEvent.click(screen.getByText('Open again'))
    await pressOutside()
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(3))
    expect(question()).not.toBeInTheDocument()
  })

  it.each([
    ['a field in state', 'Title'],
    ['a field that keeps its own text', 'Notes'],
  ])('stays open on a click outside once %s was typed in', async (_, label) => {
    type(label, 'Brakes')
    await pressOutside()
    expect(closed).not.toHaveBeenCalled()
    expect(question()).not.toBeInTheDocument()
    expect(screen.getByLabelText(label)).toHaveValue('Brakes')
  })

  it.each([
    ['Escape', pressEscape],
    ['the X', () => fireEvent.click(screen.getByRole('button', { name: 'Close' }))],
    ['Cancel', () => fireEvent.click(screen.getByText('Cancel form'))],
  ])('asks on %s, and Keep editing keeps the text', async (_, close) => {
    type('Title', 'Brakes')
    close()
    const asked = await screen.findByRole('alertdialog', { name: 'Leave without saving?' })
    expect(asked).toHaveTextContent('What you typed will be lost.')
    fireEvent.click(within(asked).getByRole('button', { name: /^Keep editing/ }))
    await waitFor(() => expect(question()).not.toBeInTheDocument())
    expect(closed).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Title')).toHaveValue('Brakes')
  })

  it('closes on Leave, and does not ask about it the next time', async () => {
    type('Notes', 'Brakes')
    pressEscape()
    const asked = await screen.findByRole('alertdialog', { name: 'Leave without saving?' })
    fireEvent.click(within(asked).getByRole('button', { name: /^Leave/ }))
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByText('Open again'))
    fireEvent.click(screen.getByText('Cancel form'))
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(2))
  })

  it('does not ask after a change is typed back', async () => {
    type('Title', 'Oil')
    type('Title', 'Oil change')
    fireEvent.click(screen.getByText('Cancel form'))
    await waitFor(() => expect(closed).toHaveBeenCalled())
    expect(question()).not.toBeInTheDocument()
  })

  it('does not count a search in a list opened from the form', async () => {
    fireEvent.click(screen.getByText('Pick a customer'))
    fireEvent.input(await screen.findByLabelText('Search'), { target: { value: 'Nor' } })
    fireEvent.click(screen.getByText('Cancel form'))
    await waitFor(() => expect(closed).toHaveBeenCalled())
    expect(question()).not.toBeInTheDocument()
  })

  it('never asks when saving', () => {
    type('Title', 'Brakes')
    fireEvent.click(screen.getByText('Save'))
    expect(closed).toHaveBeenCalledTimes(1)
    expect(question()).not.toBeInTheDocument()
  })
})
