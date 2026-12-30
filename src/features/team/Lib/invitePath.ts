import { safeRedirectPath } from '@/lib/safe-redirect'

/**
 * The page an invitation link opens. Sign-in and Google carry it as their
 * `redirect`, so the invitation is not lost on the way through them.
 */
export function invitePath(token: string, redirectTo?: string): string {
  const params = new URLSearchParams({ invite: token })
  if (redirectTo) params.set('redirect', safeRedirectPath(redirectTo))
  return `/auth/sign-up?${params}`
}

/** Whether a path taken from `redirect` leads back to an invitation. */
export function isInvitePath(path: string): boolean {
  return /^\/auth\/sign-up\?(?:[^#]*&)?invite=[^&#]/.test(path)
}
