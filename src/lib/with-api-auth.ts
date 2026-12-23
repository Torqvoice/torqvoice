import { NextResponse } from 'next/server'
import { runAsActor } from '@/lib/realtime/actor.server'
import { ZodError } from 'zod'
import { auth } from './auth'
import { db } from './db'
import { hasAllPermissions, type PermissionInput } from './permissions'
import { rateLimit } from './rate-limit'
import { DocumentLockedError } from './document-lock'
import { sessionOrganizationScope } from './session-scope'
import { RESTORE_IN_PROGRESS_MESSAGE, isRestoring } from './backup/freeze'

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

/**
 * Request wrapper for the token-authenticated API the technician app talks to.
 *
 * Deliberately not a copy of `withAuth`. That one serves server actions: it
 * reads a cookie, returns `{ success, data }` and lets the error text through
 * to a caller that is our own UI. This one faces a client we do not control on
 * a device we do not own, so it authenticates from a header, answers in HTTP
 * status codes, and never lets an internal message reach the wire.
 *
 * What it does NOT do is reimplement session handling. The bearer plugin is
 * registered in `./auth`, so `auth.api.getSession` resolves an
 * `Authorization: Bearer <token>` header through Better Auth's own machinery.
 * Querying the session table directly would work right up until a session is
 * revoked, a password changes, or a token is rotated, and then it would keep
 * on working, which is the bug.
 */

export type ApiAuthContext = {
  userId: string
  organizationId: string
  role: string
  isSuperAdmin: boolean
  isAdmin: boolean
  /**
   * Every technician row this user owns in the active organization. A person
   * can hold more than one (a shop that lanes its board by speciality gives
   * the same mechanic a row per lane), so jobs are always looked up with
   * `in: technicianIds`, never by a single id.
   */
  technicianIds: string[]
}

type WithApiAuthOptions = {
  requiredPermissions?: PermissionInput[]
  /**
   * Refuse the request unless the user is an active technician in the active
   * organization. The technician app has no screen that means anything for an
   * office user, and an empty job list would read as "no work today" rather
   * than "you are not set up as a technician".
   */
  requireTechnician?: boolean
  /** Per-IP-and-path budget. Defaults to the shared 30-per-minute. */
  rateLimit?: { limit?: number; windowMs?: number }
}

/** Machine-readable codes so the app can branch without parsing prose. */
export type ApiErrorCode =
  | 'unauthorized'
  | 'forbidden'
  | 'not_technician'
  | 'no_organization'
  | 'not_found'
  | 'invalid_request'
  | 'conflict'
  | 'document_locked'
  /** A job not completed until the meters in `details.meters` have readings. */
  | 'meters_required'
  /** An inspection not completed until the checks in `details.blockers` are done. */
  | 'checks_outstanding'
  | 'server_error'

export function apiError(status: number, code: ApiErrorCode, message: string, extra?: unknown) {
  return NextResponse.json(
    { error: { code, message, ...(extra ? { details: extra } : {}) } },
    { status }
  )
}

/**
 * The 409 for an edit refused because the job's invoice (or a quote) is
 * locked: the English message, and `details.reason`, the lock's own reason
 * ('sent', 'paid' or 'accepted', LockReason) for the app to word itself.
 * Takes the error by shape, since a route may catch it by name.
 */
export function documentLockedResponse(error: Error & { reason?: unknown }) {
  return apiError(
    409,
    'document_locked',
    error.message,
    typeof error.reason === 'string' ? { reason: error.reason } : undefined
  )
}

export function apiOk<T>(data: T, status = 200) {
  return NextResponse.json({ data }, { status })
}

export async function withApiAuth(
  request: Request,
  handler: (ctx: ApiAuthContext) => Promise<NextResponse>,
  options: WithApiAuthOptions = {}
): Promise<NextResponse> {
  // Cheap rejections first: a flood of unauthenticated requests should cost a
  // map lookup, not a database round trip.
  //
  // Note this limiter is per-process and in-memory. Behind more than one app
  // container the effective budget is the limit times the container count.
  // Good enough to blunt a runaway client; not a defence against a determined
  // attacker, which would need a shared store.
  const limited = rateLimit(request, options.rateLimit)
  if (limited) return limited

  const authHeader = request.headers.get('authorization')
  if (!authHeader?.toLowerCase().startsWith('bearer ')) {
    return apiError(401, 'unauthorized', 'Missing bearer token.')
  }

  let session: Awaited<ReturnType<typeof auth.api.getSession>>
  try {
    session = await auth.api.getSession({ headers: request.headers })
  } catch {
    // A malformed token is a client mistake, not a server fault.
    return apiError(401, 'unauthorized', 'Invalid or expired token.')
  }

  if (!session?.user?.id) {
    return apiError(401, 'unauthorized', 'Invalid or expired token.')
  }

  const userId = session.user.id

  // A session minted from a setup code or a one-time code is bound to the
  // workshop that minted it (lib/session-scope.ts). It is that workshop and
  // nothing else, and it carries none of the account's platform rights.
  const scope = sessionOrganizationScope(session)

  const user = await db.user.findUnique({
    where: { id: userId },
    select: { isSuperAdmin: true },
  })
  const isSuperAdmin = !scope && (user?.isSuperAdmin ?? false)

  // The app names which workshop it is talking to, because a user may belong
  // to several. The header only selects; it never grants. Membership is what
  // decides, and an id the user is not a member of falls through to their
  // default rather than erroring, so a stale header cannot lock the app out.
  //
  // A bound session does not get to select. Its workshop is the only answer,
  // and if the person has left it there is nothing to fall back to.
  const requestedOrgId = scope ?? request.headers.get('x-org-id')

  const memberSelect = {
    organizationId: true,
    role: true,
    roleId: true,
    customRole: {
      select: { isAdmin: true, permissions: { select: { action: true, subject: true } } },
    },
  } as const

  let membership = requestedOrgId
    ? await db.organizationMember.findFirst({
        where: { userId, organizationId: requestedOrgId },
        select: memberSelect,
      })
    : null

  // 401 rather than 403: this session can never work again, and the app
  // treats a 401 as the cue to sign in afresh.
  if (!membership && scope) {
    return apiError(401, 'unauthorized', 'You are no longer a member of this workshop.')
  }

  if (!membership) {
    membership = await db.organizationMember.findFirst({
      where: { userId },
      select: memberSelect,
    })
  }

  if (!membership?.organizationId) {
    return apiError(403, 'no_organization', 'This account is not a member of any workshop.')
  }

  const organizationId = membership.organizationId
  const isOwnerOrAdmin = membership.role === 'owner' || membership.role === 'admin'
  const roleIsAdmin = membership.customRole?.isAdmin === true

  // Mirrors `withAuth` exactly, and must continue to: an API that disagrees
  // with the web app about who may do what is a hole shaped like a client.
  if (!isSuperAdmin && options.requiredPermissions?.length) {
    if (!isOwnerOrAdmin && !roleIsAdmin) {
      const granted = membership.customRole?.permissions ?? []
      if (!hasAllPermissions(granted, options.requiredPermissions)) {
        return apiError(403, 'forbidden', 'Your role does not allow this.')
      }
    }
  }

  // The phone app's writes wait for a restore of the workshop like the web
  // app's do; reads are fine.
  if (!SAFE_METHODS.has(request.method) && isRestoring(organizationId)) {
    return apiError(409, 'conflict', RESTORE_IN_PROGRESS_MESSAGE)
  }

  const technicians = await db.technician.findMany({
    where: { organizationId, userId, isActive: true },
    select: { id: true },
  })
  const technicianIds = technicians.map((t) => t.id)

  if (options.requireTechnician && technicianIds.length === 0) {
    return apiError(
      403,
      'not_technician',
      'This account is not set up as a technician in this workshop. Ask the workshop to add you.'
    )
  }

  try {
    // Inside the actor, so a write from the phone tells the desk's screens
    // that it came from the app and who made it (lib/realtime).
    return await runAsActor({ userId, name: null, source: 'app' }, () =>
      handler({
        userId,
        organizationId,
        role: isSuperAdmin ? 'super_admin' : (membership.role ?? 'member'),
        isSuperAdmin,
        isAdmin: isSuperAdmin || isOwnerOrAdmin || roleIsAdmin,
        technicianIds,
      })
    )
  } catch (err) {
    // Zod messages describe the caller's own payload, so they are safe and
    // genuinely useful to return. Everything else is ours and stays here.
    // A locked document is a refusal, not a fault: the technician needs to be
    // told the job is locked (and to see the office about it), not to retry a
    // request that can never succeed. The message names the rule that applied
    // and is written for the caller, so it is safe to return.
    if (err instanceof DocumentLockedError) {
      return documentLockedResponse(err)
    }
    // The job's invoice was cancelled: final, and said in the caller's terms.
    if (err instanceof Error && err.name === 'CancelledInvoiceError') {
      return apiError(409, 'conflict', err.message)
    }
    if (err instanceof ZodError) {
      return apiError(
        400,
        'invalid_request',
        'The request body was not valid.',
        err.issues.map((e) => ({ path: e.path.join('.'), message: e.message }))
      )
    }
    if (err instanceof SyntaxError) {
      return apiError(400, 'invalid_request', 'The request body was not valid JSON.')
    }
    console.error('[api]', request.method, new URL(request.url).pathname, err)

    // In development the app is the fastest place to read the failure: the
    // person holding the phone is the person who can fix it, and making them
    // go and find the server console for every 500 is a slow way to debug a
    // client that runs somewhere else. Production says nothing, because an
    // internal message is a map of the server drawn for whoever asked.
    if (process.env.NODE_ENV !== 'production') {
      return apiError(
        500,
        'server_error',
        err instanceof Error ? err.message : 'Something went wrong. Try again.'
      )
    }
    return apiError(500, 'server_error', 'Something went wrong. Try again.')
  }
}
