'use client'

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useTranslations } from 'next-intl'
import { z } from 'zod'
import { useServiceType } from '@/components/service-type-context'
import { cn } from '@/lib/utils'
import { AI_NOTICE_NEEDED_EVENT } from '../constants'

const statusSchema = z.object({
  success: z.literal(true),
  data: z.object({ included: z.boolean() }),
})

/** How long a screen waits for the answer before it takes the safe one. */
const CHECK_TIMEOUT_MS = 5_000

interface IncludedAi {
  /** Whether this workshop could be on the AI in its plan at all. */
  possible: boolean
  /** Whether it is, as far as this tab knows. */
  included: boolean
  /** Asks the server, and answers with what is now known. Never rejects. */
  check: () => Promise<boolean>
}

const IncludedAiContext = createContext<IncludedAi>({
  possible: false,
  included: false,
  check: async () => false,
})

/**
 * Whose AI this tab is on: the one in the workshop's plan, or a provider of
 * its own.
 *
 * The layout says it once, and Next keeps the layout while people move about,
 * so what it said may be hours old: the plan's AI was switched on since, or
 * the workshop connected a provider. Every place that sends something asks
 * again when it opens (`useAiSurface`), and one that asks and gets no answer
 * takes it that the plan's AI is used, which shows the notice. A workshop that
 * cannot have it never asks.
 */
export function IncludedAiProvider({
  workshop,
  possible,
  included,
  status,
  children,
}: {
  /** The workshop's id: another workshop starts from what its layout says. */
  workshop: string
  possible: boolean
  included: boolean
  /** The server action that answers for right now. */
  status: () => Promise<unknown>
  children: ReactNode
}) {
  const said = `${workshop}:${possible}:${included}`
  const [known, setKnown] = useState({ said, possible, included })
  // What the layout says anew replaces what was found out since.
  if (known.said !== said) setKnown({ said, possible, included })

  const now = useRef({ said, possible: known.possible })
  now.current = { said, possible: known.possible }
  const inFlight = useRef<{ of: string; answer: Promise<boolean> } | null>(null)
  /** Raised when something newer was learned, so a slower answer is dropped. */
  const version = useRef(0)

  const learn = useCallback((isIncluded: boolean) => {
    version.current += 1
    inFlight.current = null
    setKnown((was) => ({
      said: was.said,
      possible: was.possible || isIncluded,
      included: isIncluded,
    }))
  }, [])

  const check = useCallback((): Promise<boolean> => {
    if (!now.current.possible) return Promise.resolve(false)
    const askedOf = now.current.said
    if (inFlight.current?.of === askedOf) return inFlight.current.answer
    const asked = ++version.current
    let timer: ReturnType<typeof setTimeout> | undefined
    const answer = Promise.race([
      status().then((result) => statusSchema.parse(result).data.included),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(true), CHECK_TIMEOUT_MS)
      }),
    ])
      .catch(() => true)
      .then((isIncluded) => {
        clearTimeout(timer)
        if (asked === version.current && askedOf === now.current.said) learn(isIncluded)
        return isIncluded
      })
    inFlight.current = { of: askedOf, answer }
    return answer
  }, [status, learn])

  // The server refused a request because this tab had not said where it goes.
  useEffect(() => {
    const needed = () => learn(true)
    window.addEventListener(AI_NOTICE_NEEDED_EVENT, needed)
    return () => window.removeEventListener(AI_NOTICE_NEEDED_EVENT, needed)
  }, [learn])

  const value = useMemo(
    () => ({ possible: known.possible, included: known.included, check }),
    [known.possible, known.included, check]
  )
  return <IncludedAiContext.Provider value={value}>{children}</IncludedAiContext.Provider>
}

/** Whether AI here runs on the platform's account, and how to ask again. */
export function useIncludedAi(): IncludedAi {
  return useContext(IncludedAiContext)
}

/**
 * For a place that sends something to AI while it is open: asks whose AI it is
 * each time it opens, and is `ready` once that is known. Nothing is sent
 * before, and `included` goes along with what is sent, so the server knows the
 * notice was on screen. A place that holds one of several things at a time (a
 * panel, a file) names the one it holds, and asks again for the next.
 */
export function useAiSurface(surface: string | boolean | null): {
  included: boolean
  ready: boolean
} {
  const { possible, included, check } = useIncludedAi()
  const [answeredFor, setAnsweredFor] = useState<string | boolean | null>(null)

  useEffect(() => {
    if (!surface || !possible) return
    let active = true
    check().then(() => {
      if (active) setAnsweredFor(surface)
    })
    return () => {
      active = false
      setAnsweredFor(null)
    }
  }, [surface, possible, check])

  return { included, ready: !possible || (Boolean(surface) && answeredFor === surface) }
}

export type IncludedAiUse =
  | 'askVehicle'
  | 'askCustomer'
  | 'serviceDescription'
  | 'historySummary'
  | 'commonIssues'
  | 'document'
  | 'partPhoto'
  | 'supplierInvoice'
  | 'importMapping'

/**
 * What is sent where, at each place the included AI is used. Nothing for a
 * workshop with its own provider: what it connected, it knows about.
 */
export function IncludedAiNotice({ use, className }: { use: IncludedAiUse; className?: string }) {
  const t = useTranslations('aiChat.included')
  const marine = useServiceType() === 'marine'
  if (!useIncludedAi().included) return null

  const key =
    marine && (use === 'askVehicle' || use === 'serviceDescription' || use === 'historySummary')
      ? (`${use}Marine` as const)
      : use
  return (
    <p className={cn('text-xs text-muted-foreground', className)} data-testid="included-ai-notice">
      {t(key)}
    </p>
  )
}
