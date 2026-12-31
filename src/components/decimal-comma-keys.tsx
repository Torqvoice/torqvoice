'use client'

import { useEffect } from 'react'
import { pointFromComma, writesDecimalComma } from '@/lib/decimal-comma'

/**
 * Lets a workshop that writes "1,5" type it that way in every number box.
 *
 * What a number box does with a comma is up to the browser and the language
 * the browser is in, not the page's. A Norwegian workshop with its browser in
 * English had the comma dropped without a word, and an hour and a half of
 * labour, "1,5", went on the invoice as 15 hours. The comma is put in as the
 * point every browser takes, before the box gets to drop it.
 *
 * One listener for the page rather than something in each box, so a box added
 * tomorrow has it too.
 */
export function DecimalCommaKeys({ currencyCode }: { currencyCode: string }) {
  useEffect(() => {
    if (!writesDecimalComma(currencyCode, navigator.language)) return

    const onBeforeInput = (event: InputEvent) => {
      const box = event.target
      if (!(box instanceof HTMLInputElement) || box.type !== 'number') return
      if (!event.cancelable || event.defaultPrevented) return

      let text: string | null = null
      if (event.inputType === 'insertText' && event.data === ',') text = '.'
      if (event.inputType === 'insertFromPaste') {
        text = pointFromComma(event.data ?? event.dataTransfer?.getData('text/plain') ?? '')
      }
      if (text === null) return

      event.preventDefault()
      // The one way to type into a number box from a script that keeps the
      // cursor, the selection, undo and the page's own change handlers: the
      // box hides its cursor, and setting its value cannot leave it at "1.".
      document.execCommand('insertText', false, text)
    }

    document.addEventListener('beforeinput', onBeforeInput)
    return () => document.removeEventListener('beforeinput', onBeforeInput)
  }, [currencyCode])

  return null
}
