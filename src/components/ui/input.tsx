import * as React from 'react'

import { cn } from '@/lib/utils'

function Input({
  className,
  type,
  onWheel,
  onFocus,
  onMouseUp,
  onKeyDown,
  onPaste,
  ...props
}: React.ComponentProps<'input'>) {
  const isNumber = type === 'number'
  // The mouse-up that ends the click which focused the field would put the
  // caret back where the click landed and undo the selection made on focus.
  const keepSelection = React.useRef(false)
  const pendingSelect = React.useRef<number | null>(null)
  const cancelPendingSelect = () => {
    if (pendingSelect.current !== null) cancelAnimationFrame(pendingSelect.current)
    pendingSelect.current = null
  }
  React.useEffect(() => cancelPendingSelect, [])

  const handleWheel = isNumber
    ? (e: React.WheelEvent<HTMLInputElement>) => {
        e.currentTarget.blur()
        onWheel?.(e)
      }
    : onWheel

  // A number field usually holds a figure that is replaced, not edited (a
  // quantity of 1, a price of 0), so focusing it selects the figure and the
  // first key typed replaces it. Selected at once, and again a frame later
  // because some fields swap their shown value on focus and setting the value
  // drops a selection. Typing or pasting before that frame cancels it, or the
  // digits just typed would be selected and replaced by the next key.
  const handleFocus = isNumber
    ? (e: React.FocusEvent<HTMLInputElement>) => {
        onFocus?.(e)
        const input = e.currentTarget
        keepSelection.current = true
        input.select()
        cancelPendingSelect()
        pendingSelect.current = requestAnimationFrame(() => {
          pendingSelect.current = null
          if (document.activeElement === input) input.select()
        })
      }
    : onFocus

  const handleKeyDown = isNumber
    ? (e: React.KeyboardEvent<HTMLInputElement>) => {
        cancelPendingSelect()
        onKeyDown?.(e)
      }
    : onKeyDown

  const handlePaste = isNumber
    ? (e: React.ClipboardEvent<HTMLInputElement>) => {
        cancelPendingSelect()
        onPaste?.(e)
      }
    : onPaste

  const handleMouseUp = isNumber
    ? (e: React.MouseEvent<HTMLInputElement>) => {
        if (keepSelection.current) {
          keepSelection.current = false
          e.preventDefault()
        }
        onMouseUp?.(e)
      }
    : onMouseUp

  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        'file:text-foreground placeholder:text-muted-foreground selection:bg-primary selection:text-primary-foreground dark:bg-input-fill/30 border-input h-9 w-full min-w-0 rounded-md border bg-transparent px-3 py-1 text-base shadow-xs transition-[color,box-shadow] outline-none file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 md:text-sm',
        'focus-visible:border-ring focus-visible:ring-ring-soft focus-visible:ring-[3px]',
        'aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive',
        className
      )}
      onWheel={handleWheel}
      onFocus={handleFocus}
      onMouseUp={handleMouseUp}
      onKeyDown={handleKeyDown}
      onPaste={handlePaste}
      {...props}
    />
  )
}

export { Input }
