'use client'

import { type RefObject, useCallback, useEffect, useRef } from 'react'
import { useTranslations } from 'next-intl'
import { PenLine } from 'lucide-react'
import { useConfirm } from '@/components/confirm-dialog'

type Options = {
  open: boolean
  /** Opens and closes the dialog without a question; a save calls this one. */
  onOpenChange: (open: boolean) => void
  /**
   * What the form holds, for fields kept in state. Compared with what it held
   * before the person first touched anything, so values filled in on opening
   * do not count. `undefined` while the form is still loading.
   */
  values?: () => unknown
  /**
   * The element around fields that keep their own text. Anything typed in it
   * counts; a search box in a list that opens over the dialog does not.
   */
  within?: RefObject<HTMLElement | null>
  /** For a dialog that knows by itself that closing would lose something. */
  dirty?: boolean
  /** Said instead of "What you typed will be lost." */
  description?: string
}

/** What a field takes by being typed in, and not a box being ticked. */
const isTypedIn = (target: EventTarget | null) =>
  !(target instanceof HTMLInputElement && ['checkbox', 'radio'].includes(target.type))

/**
 * A form in a dialog that does not lose what was typed in it.
 *
 * Once something is filled in, a click outside does nothing, and Escape, the
 * X and Cancel ask first. Untouched, the dialog closes at once. Hand the
 * returned `onOpenChange` to the dialog and to Cancel, `onInteractOutside` to
 * its content, and keep the plain `onOpenChange` for closing after a save.
 */
export function useDialogGuard(options: Options) {
  const confirm = useConfirm()
  const t = useTranslations('common.leaveForm')
  const latest = useRef(options)
  latest.current = options
  /** The form as it was before the first touch; null until then. */
  const before = useRef<string | null>(null)
  const typed = useRef(false)

  const { open } = options
  useEffect(() => {
    if (!open) return
    before.current = null
    typed.current = false
    // Heard on the way down, before the field itself has changed anything.
    const onTouch = (event: Event) => {
      const { values, within } = latest.current
      if (before.current === null) {
        const now = values?.()
        if (now !== undefined) before.current = JSON.stringify(now)
      }
      if (
        event.type === 'input' &&
        isTypedIn(event.target) &&
        within?.current?.contains(event.target as Node)
      ) {
        typed.current = true
      }
    }
    const events = ['pointerdown', 'keydown', 'input']
    for (const name of events) document.addEventListener(name, onTouch, true)
    return () => {
      for (const name of events) document.removeEventListener(name, onTouch, true)
    }
  }, [open])

  const isDirty = useCallback(() => {
    const { dirty, values } = latest.current
    if (dirty || typed.current) return true
    return before.current !== null && JSON.stringify(values?.()) !== before.current
  }, [])

  /** For fields filled in by something other than typing, such as a scan. */
  const markEdited = useCallback(() => {
    typed.current = true
  }, [])

  const onOpenChange = useCallback(
    async (next: boolean) => {
      if (!next && isDirty()) {
        const leave = await confirm({
          title: t('title'),
          description: latest.current.description ?? t('body'),
          confirmLabel: t('leave'),
          cancelLabel: t('stay'),
          icon: PenLine,
          defaultFocus: 'cancel',
        })
        // A save that finished meanwhile has closed the dialog already.
        if (!leave || !latest.current.open) return
      }
      latest.current.onOpenChange(next)
    },
    [confirm, isDirty, t]
  )

  const onInteractOutside = useCallback(
    (event: { preventDefault: () => void }) => {
      if (isDirty()) event.preventDefault()
    },
    [isDirty]
  )

  return { onOpenChange, onInteractOutside, markEdited }
}
