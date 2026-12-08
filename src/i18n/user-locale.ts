import { cache } from 'react'
import { getCachedSession } from '@/lib/cached-session'
import { db } from '@/lib/db'
import { type Locale, locales } from './config'

/**
 * The language the signed-in person saved on their account, or undefined when
 * nobody is signed in or they never picked one. Read once per request.
 */
export const savedUserLocale = cache(async (): Promise<Locale | undefined> => {
  try {
    const session = await getCachedSession()
    if (!session?.user?.id) return undefined
    const user = await db.user.findUnique({
      where: { id: session.user.id },
      select: { locale: true },
    })
    const saved = user?.locale
    return saved && locales.includes(saved as Locale) ? (saved as Locale) : undefined
  } catch {
    // Outside a request, or the database is unreachable: the cookie decides.
    return undefined
  }
})
