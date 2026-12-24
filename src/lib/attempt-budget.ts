import { createHash } from 'node:crypto'
import { NextResponse } from 'next/server'

/**
 * Budgets counted against the account or the recipient, not the caller.
 *
 * rate-limit.ts counts by address, and a caller can have many addresses. What
 * they cannot vary is whose password they are guessing or whose phone they
 * are texting, so that is counted here as well.
 *
 * A name is spent whether or not anybody has it, so running out says nothing
 * about who has an account. Kept in memory and hashed, like rate-limit.ts.
 */

const WINDOW_MS = 15 * 60_000

const LIMITS = {
  /** Wrong passwords for one account. Room for a bad morning, none for a word list. */
  password: 20,
  /** Sign-in codes, sign-in links and reset mails to one phone or inbox. */
  message: 5,
} as const

const store = new Map<string, { count: number; resetAt: number }>()

setInterval(() => {
  const now = Date.now()
  for (const [key, entry] of store) if (now > entry.resetAt) store.delete(key)
}, 5 * 60_000).unref()

export interface Attempt {
  /** A 429 to answer with, or null when the attempt may go ahead. */
  refused: NextResponse | null
  /** Gives the attempt back, for one that turned out not to count. */
  refund?: () => void
}

/**
 * Takes one attempt from `subject`'s budget. Taken before the work and given
 * back afterwards, so a burst sent all at once cannot get past the count.
 */
export function takeAttempt(kind: keyof typeof LIMITS, ...subject: string[]): Attempt {
  const key = createHash('sha256')
    .update(JSON.stringify([kind, ...subject]))
    .digest('hex')
  const now = Date.now()
  let entry = store.get(key)
  if (!entry || now > entry.resetAt) {
    entry = { count: 0, resetAt: now + WINDOW_MS }
    store.set(key, entry)
  }
  if (entry.count >= LIMITS[kind]) {
    return {
      refused: NextResponse.json(
        { error: 'Too many requests. Please try again later.' },
        {
          status: 429,
          headers: { 'Retry-After': String(Math.ceil((entry.resetAt - now) / 1000)) },
        }
      ),
    }
  }
  const taken = entry
  taken.count++
  return {
    refused: null,
    refund: () => {
      taken.count--
    },
  }
}
