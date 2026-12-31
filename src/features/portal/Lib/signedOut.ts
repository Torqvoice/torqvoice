/**
 * What a portal action answers when there is no session (any more): the
 * customer signed out in another tab, or was away longer than a session lasts.
 */
export const NOT_SIGNED_IN = 'Not authenticated'

/** The action was refused only because the customer has to sign in again. */
export function isSignedOut(result: { success: boolean; error?: string } | null | undefined) {
  return result?.success === false && result.error === NOT_SIGNED_IN
}
