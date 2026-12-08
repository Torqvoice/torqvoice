'use server'

import { cookies } from 'next/headers'
import { revalidatePath } from 'next/cache'
import { getCachedSession } from '@/lib/cached-session'
import { db } from '@/lib/db'
import { CUSTOMER_LOCALE_COOKIE, type Locale, locales } from './config'

const YEAR = 60 * 60 * 24 * 365

/**
 * The language the person using this browser reads the app in. Signed in, it
 * is also saved on their account, so it follows them to another device and a
 * colleague on the same computer keeps their own.
 */
export async function setLocale(locale: string) {
  if (!locales.includes(locale as Locale)) {
    return { success: false, error: 'Invalid locale' }
  }

  const cookieStore = await cookies()
  cookieStore.set('locale', locale, {
    path: '/',
    maxAge: YEAR,
    sameSite: 'lax',
  })

  const session = await getCachedSession().catch(() => null)
  if (session?.user?.id) {
    await db.user.update({ where: { id: session.user.id }, data: { locale } })
  }

  revalidatePath('/')
  return { success: true }
}

/**
 * The language a customer picked in the portal. A cookie of its own, never
 * `locale`, which belongs to whoever works in the app on this browser.
 */
export async function setCustomerLocale(locale: string) {
  if (!locales.includes(locale as Locale)) {
    return { success: false, error: 'Invalid locale' }
  }
  const cookieStore = await cookies()
  cookieStore.set(CUSTOMER_LOCALE_COOKIE, locale, {
    path: '/',
    maxAge: YEAR,
    sameSite: 'lax',
  })
  revalidatePath('/portal', 'layout')
  return { success: true }
}
