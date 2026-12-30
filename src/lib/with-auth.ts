import { ZodError } from 'zod'
import { headers } from 'next/headers'
import { getCachedSession, getCachedMembership } from './cached-session'
import { db } from './db'
import type { PermissionInput } from './permissions'
import { hasAllPermissions, hasPermission, PermissionAction } from './permissions'
import { logAudit } from '@/lib/audit'
import type { AuditEvent } from '@/lib/audit'
import type { FeatureGatedError } from '@/lib/features'
import { type FieldError, fieldErrorsFromZod } from '@/lib/field-errors'
import { isInternalError, publicErrorMessage } from '@/lib/public-error-message'
import { refusalText } from '@/lib/refusal-text.server'
import { runAsActor } from '@/lib/realtime/actor.server'
import { SCOPED_SESSION_MESSAGE, sessionOrganizationScope } from './session-scope'
import { isRestoring, RESTORE_IN_PROGRESS_MESSAGE } from '@/lib/backup/freeze'

/** What the plan refused, and the number it stopped at when there is one. */
export type GatedFeature = { feature: string; limit?: number }

export type ActionResult<T = unknown> = {
  success: boolean
  data?: T
  error?: string
  /** Set when the action was refused by the plan rather than by a failure. */
  gated?: GatedFeature
  /**
   * Set when this person's role does not allow the action. `error` says so in
   * the person's own language (lib/refusal-text.server.ts), so never compare
   * its words; a screen that wants to act on a refusal checks this instead.
   */
  forbidden?: boolean
  /** Set when nobody is signed in any more, for a screen that can say what to do next. */
  signedOut?: boolean
  /**
   * Set when a vehicle's or a customer's save was stopped by the workshop's
   * own fields: which ones, so the form can mark each under the field.
   * Nothing was written. `error` already names them.
   */
  customFieldErrors?: { fieldId: string; label: string; issue: string }[]
  /**
   * Set when the action's input failed its schema: each field, what was
   * wrong with it and the limit, so the form can say it under the field in
   * the person's language. Nothing was written. `error` is the schema's own
   * English, for the log.
   */
  fieldErrors?: FieldError[]
  /**
   * Set when a job was not completed, or its invoice not sent or shared,
   * because a meter the workshop requires has no reading on it: which
   * ones, so the work order can mark each box. Nothing was written. `error`
   * already names them.
   */
  requiredMeters?: {
    vehicleMeterId: string
    meterTypeId: string
    name: string
    item: { id: string; label: string } | null
  }[]
}

export type AuthContext = {
  userId: string
  organizationId: string
  role: string
  isSuperAdmin: boolean
  isAdmin: boolean
}

/** More than one event when one action did more than one thing worth a line of its own. */
type AuditBuilder<T> = (args: {
  ctx: AuthContext
  result: T
}) => AuditEvent | AuditEvent[] | null | undefined

type WithAuthOptions<T = unknown> = {
  requiredPermissions?: PermissionInput[]
  /**
   * Any one of these is enough, on top of all of `requiredPermissions`. For
   * the action two kinds of people may do, each through a right of their own.
   */
  anyPermissions?: PermissionInput[]
  /**
   * The action changes the person's account rather than the workshop: their
   * email, the account itself, a workshop of their own. Refused to a session
   * a workshop minted without a password (lib/session-scope.ts), because that
   * workshop can only vouch for the person inside itself.
   */
  accountLevel?: boolean
  /**
   * Let the action run while a restore is replacing the workshop's rows
   * (lib/backup/freeze.ts). Actions whose required permissions are all reads
   * run anyway; everything else is refused, so nothing is written under the
   * restore. For a read that declares no permissions, or the action that
   * follows a restore.
   */
  allowDuringRestore?: boolean
  // Optional audit config. If provided, runs after successful action.
  audit?: AuditEvent | AuditBuilder<T>
}

async function getRequestMeta() {
  try {
    const h = await headers()
    const forwarded = h.get('x-forwarded-for')
    const ip = forwarded?.split(',')[0]?.trim() || h.get('x-real-ip') || null
    const userAgent = h.get('user-agent') || null
    return { ip, userAgent }
  } catch {
    return { ip: null, userAgent: null }
  }
}

export async function withAuth<T>(
  action: (ctx: AuthContext) => Promise<T>,
  options: WithAuthOptions<T> = {}
): Promise<ActionResult<T>> {
  try {
    const session = await getCachedSession()

    if (!session?.user?.id) {
      return { success: false, error: await refusalText('signedOut'), signedOut: true }
    }

    // A session bound to one workshop acts as a member of it and nothing
    // more: no account changes, and none of the account's platform rights.
    const scope = sessionOrganizationScope(session)
    if (scope && options.accountLevel) {
      return { success: false, error: SCOPED_SESSION_MESSAGE, forbidden: true }
    }

    const user = await db.user.findUnique({
      where: { id: session.user.id },
      select: { isSuperAdmin: true },
    })

    const isSuperAdmin = !scope && (user?.isSuperAdmin ?? false)

    const membership = await getCachedMembership(session.user.id)

    if (!membership?.organizationId) {
      return { success: false, error: await refusalText('noWorkshop') }
    }

    const isOwnerOrAdmin = membership?.role === 'owner' || membership?.role === 'admin'
    const roleIsAdmin = membership?.customRole?.isAdmin === true

    const ctx: AuthContext = {
      userId: session.user.id,
      organizationId: membership.organizationId,
      role: isSuperAdmin ? 'super_admin' : (membership?.role ?? 'member'),
      isSuperAdmin,
      isAdmin: isSuperAdmin || isOwnerOrAdmin || roleIsAdmin,
    }

    // While a restore replaces the workshop's rows, only reads go through:
    // an action that declares read permissions alone, or one that says so.
    // READ is a heuristic: a few actions write under it (marking an inbox
    // thread read in messaging/Actions/inboxActions.ts, the AI vehicle history
    // summary), and what they write is a flag or a cached text, nothing a
    // restore has to protect. An action that writes real rows must declare an
    // UPDATE, CREATE or DELETE permission.
    if (isRestoring(ctx.organizationId)) {
      const declared = [...(options.requiredPermissions ?? []), ...(options.anyPermissions ?? [])]
      const readOnly =
        declared.length > 0 && declared.every((p) => p.action === PermissionAction.READ)
      if (!options.allowDuringRestore && !readOnly) {
        return { success: false, error: RESTORE_IN_PROGRESS_MESSAGE }
      }
    }

    // Check permissions if required (super admins bypass all permission checks)
    const required = options.requiredPermissions ?? []
    const anyOf = options.anyPermissions ?? []
    if (!isSuperAdmin && (required.length > 0 || anyOf.length > 0)) {
      // A member with no role has no permissions.
      //
      // This used to skip the check entirely, which made such an account
      // unrestricted while the settings screen told admins the opposite:
      // "No custom role means read-only access." Anyone added as a Member and
      // never given a role therefore had full access to billing, settings and
      // the team, and nothing on screen said so.
      //
      // Shipped without a backfill deliberately. Cloud production was checked
      // first and had no roleless members outside owners and admins, so this
      // locks nobody out there.
      //
      // Self-hosted installs were not checked, because their databases are
      // theirs. On one that does hold a roleless member, that person loses
      // access on upgrade and an owner or admin has to give them a role. That
      // is the correct end state and the settings screen already describes it;
      // it just arrives without warning. Worth a release note.
      //
      // Invitations still allow no role (see sendInvitation), so a member can
      // be created this way again. Under this check they simply get nothing,
      // which is what the UI has always claimed.
      if (!isOwnerOrAdmin && !roleIsAdmin) {
        const userPermissions = membership?.customRole?.permissions ?? []
        const allowed =
          hasAllPermissions(userPermissions, required) &&
          (anyOf.length === 0 || anyOf.some((p) => hasPermission(userPermissions, p)))
        if (!allowed) {
          // Log failed permission attempt
          const meta = await getRequestMeta()
          logAudit(ctx, {
            action: 'auth.permissionDenied',
            message: `Permission denied: ${[
              ...required.map((p) => `${p.action}:${p.subject}`),
              ...(anyOf.length > 0
                ? [anyOf.map((p) => `${p.action}:${p.subject}`).join(' or ')]
                : []),
            ].join(', ')}`,
            metadata: {
              requiredPermissions: required,
              ...(anyOf.length > 0 ? { anyPermissions: anyOf } : {}),
            },
            ip: meta.ip,
            userAgent: meta.userAgent,
          }).catch(() => {
            /* best-effort */
          })
          return { success: false, error: await refusalText('forbidden'), forbidden: true }
        }
      }
    }

    // Run inside the actor, so every write underneath knows whose it was and
    // the live update can say who changed the record (lib/realtime).
    const data = await runAsActor(
      {
        userId: ctx.userId,
        name: session.user.name || session.user.email || null,
        source: 'web',
      },
      () => action(ctx)
    )

    // Post-success audit logging (fire-and-forget, logAudit handles its own errors)
    if (options.audit) {
      getRequestMeta()
        .then((meta) => {
          const built =
            typeof options.audit === 'function'
              ? (options.audit as AuditBuilder<T>)({ ctx, result: data })
              : options.audit
          for (const event of Array.isArray(built) ? built : [built]) {
            if (!event?.action) continue
            logAudit(ctx, {
              ...event,
              ip: event.ip ?? meta.ip,
              userAgent: event.userAgent ?? meta.userAgent,
            })
          }
        })
        .catch(() => {
          /* best-effort */
        })
    }

    return { success: true, data }
  } catch (error) {
    if (error instanceof ZodError) {
      const messages = error.issues.map((e) => {
        const field = e.path.join('.')
        return field ? `${field}: ${e.message}` : e.message
      })
      const message = messages.join('. ')
      console.error('[withAuth] Validation error:', message)
      return { success: false, error: message, fieldErrors: fieldErrorsFromZod(error) }
    }
    // Matched by name rather than `instanceof`: tests replace '@/lib/features'
    // with partial mocks, and a plan refusal must still come through as one.
    if (error instanceof Error && error.name === 'FeatureGatedError') {
      const gated = error as FeatureGatedError
      // Not a failure: the plan said no. Hand the client what it needs to
      // offer the upgrade instead of an error box.
      return {
        success: false,
        error: error.message,
        gated: { feature: gated.feature, limit: gated.limit },
      }
    }
    // Matched by name for the same reason. The fields go back to the form,
    // which marks each one; the sentence naming them is the error.
    if (error instanceof Error && error.name === 'CustomFieldsRefusedError') {
      const refused = error as Error & {
        fieldErrors: { fieldId: string; label: string; issue: string }[]
      }
      return { success: false, error: error.message, customFieldErrors: refused.fieldErrors }
    }
    // Matched by name for the same reason: the meters go back to the work
    // order, which marks each box; the sentence naming them is the error.
    if (error instanceof Error && error.name === 'RequiredMetersRefusedError') {
      const refused = error as Error & { meters: NonNullable<ActionResult['requiredMeters']> }
      return { success: false, error: error.message, requiredMeters: refused.meters }
    }
    // In full here, where only the server sees it. The page gets the action's
    // own words, or a plain sentence when the error came from the database or
    // the runtime: a raw query error once filled the vehicle list.
    console.error('[withAuth] Error:', error)
    return {
      success: false,
      error: isInternalError(error)
        ? await refusalText('somethingWrong')
        : publicErrorMessage(error),
    }
  }
}
