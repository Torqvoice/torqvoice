import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { Input } from '@/components/ui/input'

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve(null)))

describe('Input', () => {
  it('selects the figure in a number field when it is clicked, so typing replaces it', async () => {
    const user = userEvent.setup()
    render(<Input type="number" aria-label="Quantity" defaultValue={1} />)
    const input = screen.getByLabelText('Quantity') as HTMLInputElement

    await user.click(input)
    await nextFrame()
    await user.keyboard('4')

    expect(input.value).toBe('4')
  })

  it('selects the figure when tabbed into', async () => {
    const user = userEvent.setup()
    render(
      <>
        <Input aria-label="Name" />
        <Input type="number" aria-label="Unit cost" defaultValue={0} />
      </>
    )
    await user.click(screen.getByLabelText('Name'))
    await user.tab()
    await nextFrame()
    await user.keyboard('12.5')

    expect((screen.getByLabelText('Unit cost') as HTMLInputElement).value).toBe('12.5')
  })

  it('keeps digits typed before the next frame: the next key adds to them', async () => {
    const user = userEvent.setup()
    render(
      <>
        <Input aria-label="Name" />
        <Input type="number" aria-label="Hours" defaultValue={0} />
      </>
    )
    await user.click(screen.getByLabelText('Name'))
    await user.tab()
    await user.keyboard('4')
    await nextFrame()
    await user.keyboard('2')

    expect((screen.getByLabelText('Hours') as HTMLInputElement).value).toBe('42')
  })

  it('leaves a text field alone: a click puts the caret, nothing is selected', async () => {
    const user = userEvent.setup()
    render(<Input aria-label="Name" defaultValue="Brake pads" />)
    const input = screen.getByLabelText('Name') as HTMLInputElement

    await user.click(input)
    await nextFrame()

    expect(input.selectionEnd! - input.selectionStart!).toBe(0)
  })

  it('still calls the onFocus and onMouseUp it is given', () => {
    const onFocus = vi.fn()
    const onMouseUp = vi.fn()
    render(<Input type="number" aria-label="Qty" onFocus={onFocus} onMouseUp={onMouseUp} />)
    const input = screen.getByLabelText('Qty')

    fireEvent.focus(input)
    fireEvent.mouseUp(input)

    expect(onFocus).toHaveBeenCalledOnce()
    expect(onMouseUp).toHaveBeenCalledOnce()
  })
})
