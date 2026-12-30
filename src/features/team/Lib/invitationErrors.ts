import { isEmailNotConfigured } from '@/lib/email-not-configured'

/**
 * Why an invitation did not go out, in the server's own English. The team
 * page shows these in the person's language by looking the key up under
 * `settings.team.inviteErrors`, the way lib/reauth.ts does for its refusals.
 */
export const INVITATION_ERRORS = {
  alreadyInvited:
    'This person already has an invitation. You can send it again from Pending Invitations on the Team page.',
  emailNotSetUp: 'Email is not set up yet, so the invitation could not be sent.',
  emailFailed: 'The email could not be sent. Check the address and try again.',
} as const

export type InvitationError = keyof typeof INVITATION_ERRORS

/** Where email is set up: the integrations list, open on the mail providers. */
export const EMAIL_SETUP_HREF = '/settings/integrations?category=messaging'

/** Which of the refusals above a message is, or null for any other error. */
export function invitationErrorKey(message: string | undefined): InvitationError | null {
  return (
    (Object.keys(INVITATION_ERRORS) as InvitationError[]).find(
      (key) => INVITATION_ERRORS[key] === message
    ) ?? null
  )
}

/**
 * What to tell the person inviting when the mail did not go out. The
 * provider's own words go to the server log: they name hosts and accounts.
 */
export function invitationMailError(error: unknown): Error {
  console.error('[invitation] mail not sent:', error)
  return new Error(INVITATION_ERRORS[isEmailNotConfigured(error) ? 'emailNotSetUp' : 'emailFailed'])
}
