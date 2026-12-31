'use client'

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'
import { useTranslations } from 'next-intl'
import { PenLine } from 'lucide-react'
import { useConfirm } from '@/components/confirm-dialog'
import { useSaveBeforeLeaving } from '@/hooks/use-save-before-leaving'

type FormState = { dirty: boolean; saving: boolean }

const ReportContext = createContext<((id: string, form: FormState | null) => void) | null>(null)

/**
 * Asks before a link, or closing the tab, throws away changes on a settings
 * page. A setting is only ever saved by its Save button, so nothing is saved
 * on the way out: the person stays and presses it, or leaves without.
 */
export function UnsavedSettingsGuard({ children }: { children: ReactNode }) {
  const confirm = useConfirm()
  const t = useTranslations('common.leaveForm')
  // By form, because a page can hold several, each with its own Save.
  const forms = useRef(new Map<string, FormState>())
  const [active, setActive] = useState(false)
  const lastErrorRef = useRef<string | null>(null)
  const leavingRef = useRef(false)

  const isDirty = useCallback(() => [...forms.current.values()].some((form) => form.dirty), [])

  const report = useCallback(
    (id: string, form: FormState | null) => {
      if (form) forms.current.set(id, form)
      else forms.current.delete(id)
      setActive(isDirty())
    },
    [isDirty]
  )

  const { blockedLeave, stayOnPage, leaveWithoutSaving } = useSaveBeforeLeaving({
    active,
    isDirty,
    // A Save just pressed is waited for: it is not something to ask about.
    isSaving: () => [...forms.current.values()].some((form) => form.saving),
    save: async () => {
      // Only the Save button saves a setting.
    },
    lastErrorRef,
    leavingRef,
    discard: () => {
      forms.current.clear()
      setActive(false)
    },
  })

  // One question for one held link, however often the page renders meanwhile.
  const askedAbout = useRef(blockedLeave)
  useEffect(() => {
    if (askedAbout.current === blockedLeave) return
    askedAbout.current = blockedLeave
    if (!blockedLeave) return
    void confirm({
      title: t('title'),
      description: t('body'),
      confirmLabel: t('leave'),
      cancelLabel: t('stay'),
      icon: PenLine,
      defaultFocus: 'cancel',
    }).then((leave) => (leave ? leaveWithoutSaving() : stayOnPage()))
  }, [blockedLeave, confirm, leaveWithoutSaving, stayOnPage, t])

  useEffect(() => {
    if (!active) return
    const warn = (event: BeforeUnloadEvent) => {
      if (isDirty()) event.preventDefault()
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [active, isDirty])

  return <ReportContext.Provider value={report}>{children}</ReportContext.Provider>
}

/** For a form that knows by itself whether it holds unsaved changes. */
export function useReportUnsaved(dirty: boolean, saving: boolean) {
  const report = useContext(ReportContext)
  const id = useId()
  useEffect(() => report?.(id, { dirty, saving }), [report, id, dirty, saving])
  useEffect(() => () => report?.(id, null), [report, id])
}

/**
 * Compares what a settings form holds with what it held when it opened.
 *
 * Returns the function that says it has been saved. Call it once the save
 * went through: what counts as saved is what the form held when Save was
 * pressed, so something typed meanwhile is still asked about.
 */
export function useUnsavedSettings(values: unknown, saving: boolean): () => void {
  const now = JSON.stringify(values)
  const [saved, setSaved] = useState(now)
  useReportUnsaved(now !== saved, saving)
  return () => setSaved(now)
}
