import { NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { isDemoMode } from '@/lib/demo'
import { takeAccountAttempt } from '@/lib/auth-account-limit'
import { limitAuthRequest } from '@/lib/auth-rate-limit'
import { toNextJsHandler } from 'better-auth/next-js'
import { db } from '@/lib/db'
import { logAudit } from '@/lib/audit'
import { explainInvalidOrigin } from '@/lib/auth-origin-hint'
import { attachDeviceCookie, withDeviceCookie } from '@/lib/device-cookie'

const { POST: authPOST, GET: authGET } = toNextJsHandler(auth)

const authAuditPrefixes = [
  '/api/public/auth/sign-in',
  '/api/public/auth/two-factor/verify',
  '/api/public/auth/passkey',
]

// better-auth's own endpoints bypass server actions, so demoGuard() never sees
// them. Without this, a demo visitor can change the shared demo user's
// password or enroll 2FA/passkeys on it, locking the demo for everyone until
// the next reset.
const demoBlockedPrefixes = [
  '/api/public/auth/change-password',
  '/api/public/auth/set-password',
  '/api/public/auth/two-factor',
  '/api/public/auth/passkey',
]

function getRequestIp(request: Request): string | null {
  // Same precedence as lib/rate-limit.ts: Cloudflare's header cannot be forged
  // by clients on proxied traffic; the first x-forwarded-for entry can.
  return (
    request.headers.get('cf-connecting-ip') ||
    request.headers.get('x-real-ip') ||
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    null
  )
}

/** OAuth callbacks arrive as GET and create sessions too. */
async function GET(incoming: Request) {
  const { request, issued } = withDeviceCookie(incoming)
  return attachDeviceCookie(await authGET(request), issued)
}

async function POST(incoming: Request) {
  // The browser's device id, minted here when it has none, so the session
  // hook can tell a returning device from a new one.
  const { request, issued } = withDeviceCookie(incoming)
  const { pathname } = new URL(request.url)

  if (isDemoMode && demoBlockedPrefixes.some((p) => pathname.startsWith(p))) {
    return NextResponse.json(
      {
        error:
          'This action is disabled on the demo. Install Torqvoice on your own server to use it.',
      },
      { status: 403 }
    )
  }

  // The end-to-end suite signs in on nearly every test and loads the sign-in
  // page more often still, each load a passkey probe on the same prefix; its
  // server runs with the limiter off. Nothing else sets this variable.
  let refund: (() => void) | undefined
  if (process.env.AUTH_RATE_LIMIT !== 'off') {
    const limited = limitAuthRequest(request, pathname)
    if (limited) return limited

    const attempt = await takeAccountAttempt(request, pathname)
    if (attempt?.refused) return attempt.refused
    // Only a wrong password counts against the account. A mail asked for
    // counts whatever came of it.
    if (pathname.startsWith('/api/public/auth/sign-in')) refund = attempt?.refund
  }

  const isAuthAttempt = authAuditPrefixes.some((p) => pathname.startsWith(p))

  if (isAuthAttempt) {
    // Clone body before better-auth consumes it
    const cloned = request.clone()
    const response = attachDeviceCookie(
      await explainInvalidOrigin(cloned, await authPOST(request)),
      issued
    )

    if (response.status !== 401) refund?.()

    // Log failed authentication attempts (fire-and-forget to avoid timing side-channels)
    if (!response.ok) {
      const ip = getRequestIp(cloned)
      const userAgent = cloned.headers.get('user-agent')
      const status = response.status
      void (async () => {
        try {
          const body = await cloned.json().catch(() => null)
          const rawEmail = body?.email
          // Sanitize: must be a string, cap length to prevent log pollution
          const email =
            typeof rawEmail === 'string' && rawEmail.length <= 255 ? rawEmail : 'unknown'
          // Try to find user to attach userId
          const user =
            email !== 'unknown'
              ? await db.user.findFirst({
                  where: { email: email.toLowerCase() },
                  select: { id: true },
                })
              : null
          const membership = user
            ? await db.organizationMember.findFirst({
                where: { userId: user.id },
                select: { organizationId: true },
              })
            : null
          await logAudit(
            { userId: user?.id ?? '', organizationId: membership?.organizationId ?? '' },
            {
              action: 'auth.loginFailed',
              message: `Failed login attempt for ${email}`,
              metadata: { email, statusCode: status, path: pathname },
              ip,
              userAgent,
            }
          )
        } catch {
          /* best-effort */
        }
      })()
    }

    return response
  }

  return attachDeviceCookie(await explainInvalidOrigin(request, await authPOST(request)), issued)
}

export { GET, POST }
