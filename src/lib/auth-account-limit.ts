import { db } from '@/lib/db'
import { type Attempt, takeAttempt } from '@/lib/attempt-budget'
import { readDeviceCookie } from '@/lib/device-cookie'
import { sameEmail } from '@/lib/email-address'

/**
 * The per-account half of the sign-in limit; auth-rate-limit.ts has the
 * per-address half.
 */

const PASSWORD_PATH = '/api/public/auth/sign-in/email'
const MAIL_PATHS = [
  '/api/public/auth/request-password-reset',
  '/api/public/auth/send-verification-email',
]

/**
 * The address in the body, read the way better-auth reads it: JSON or a form,
 * the last value winning when a field is repeated. Reads a copy.
 */
async function emailIn(request: Request): Promise<string | null> {
  const text = await request
    .clone()
    .text()
    .catch(() => '')
  let email: unknown
  try {
    email = (JSON.parse(text) as { email?: unknown } | null)?.email
  } catch {
    email = new URLSearchParams(text).getAll('email').at(-1)
  }
  return typeof email === 'string' && email.trim() ? email.trim().toLowerCase() : null
}

/**
 * A browser that has signed in to this account before counts on its own, so
 * a stranger guessing at the account cannot lock its owner out of the
 * computer they use every day.
 */
async function knownDevice(request: Request, email: string): Promise<string | null> {
  const deviceKey = readDeviceCookie(request.headers)
  if (!deviceKey) return null
  const device = await db.userDevice.findFirst({
    where: { deviceKey, user: { email: sameEmail(email) } },
    select: { id: true },
  })
  return device?.id ?? null
}

/** Null when the request names no account, or is not one that counts against it. */
export async function takeAccountAttempt(
  request: Request,
  pathname: string
): Promise<Attempt | null> {
  if (pathname.startsWith(PASSWORD_PATH)) {
    const email = await emailIn(request)
    if (!email) return null
    return takeAttempt('password', email, (await knownDevice(request, email)) ?? '')
  }
  if (MAIL_PATHS.some((path) => pathname.startsWith(path))) {
    const email = await emailIn(request)
    return email ? takeAttempt('message', 'account', email) : null
  }
  return null
}
