import { redirect } from 'next/navigation'
import { safeRedirectPath } from '@/lib/safe-redirect'
import { db } from '@/lib/db'
import { getCachedSession } from '@/lib/cached-session'
import { SignUpForm } from './sign-up-form'
import { isDemoMode } from '@/lib/demo'
import { isCloudMode } from '@/lib/features'
import { isGoogleSignInEnabled } from '@/lib/auth-providers'
import { emailMatches } from '@/features/admin/Lib/emailMatches'
import { invitationByToken } from '@/features/team/Lib/invitationByToken'
import { InvitationCard } from './invitation-card'
import { titleFrom } from '@/lib/page-title'

export function generateMetadata() {
  return titleFrom('auth.signUp', 'title')
}

export const dynamic = 'force-dynamic'

export default async function SignUpPage({
  searchParams,
}: {
  searchParams: Promise<{ invite?: string | string[]; redirect?: string; error?: string }>
}) {
  const params = await searchParams
  // `?invite=a&invite=b` arrives as a list; no link of ours looks like that.
  const inviteToken = typeof params.invite === 'string' ? params.invite : undefined
  const redirectTo = params.redirect ? safeRedirectPath(params.redirect) : undefined
  const oauthFailed = Boolean(params.error)

  // The lookups do not depend on each other. This is the first page a
  // new visitor sees, so it should not pay for several round-trips in a row.
  const [session, regSetting, verificationSetting, invitation] = await Promise.all([
    getCachedSession(),
    inviteToken || isDemoMode
      ? null
      : db.systemSetting.findUnique({
          where: { key: 'registration.disabled' },
          select: { value: true },
        }),
    db.systemSetting.findUnique({
      where: { key: 'email.verificationRequired' },
      select: { value: true },
    }),
    inviteToken ? invitationByToken(inviteToken) : null,
  ])

  if (inviteToken && invitation) {
    const signedInAs = session?.user?.id ? session.user.email : undefined
    const isInvitee =
      signedInAs !== undefined &&
      invitation.state !== 'unknown' &&
      emailMatches(invitation.email, signedInAs)

    // They joined with this link already, a moment ago or last year.
    if (invitation.state === 'accepted' && isInvitee) redirect(redirectTo || '/')

    // Said here, before a form is drawn: a link that no longer works used to
    // take a name and a password first, and one opened on a colleague's
    // computer just showed the colleague's work.
    if (invitation.state !== 'live') {
      return (
        <InvitationCard
          kind={invitation.state}
          workshop={invitation.state === 'expired' ? invitation.workshop : undefined}
          signedIn={signedInAs !== undefined}
        />
      )
    }

    // Signed in as the person invited: from sign-in, or back from Google.
    // They join with a button. It is the server action that puts them in the
    // workshop, and only an action may switch them over to it.
    if (signedInAs !== undefined) {
      return (
        <InvitationCard
          kind={isInvitee ? 'join' : 'wrongAccount'}
          token={inviteToken}
          email={invitation.email}
          workshop={invitation.workshop}
          signedInAs={signedInAs}
          redirectTo={redirectTo}
          signedIn
        />
      )
    }

    return (
      <SignUpForm
        invitation={{
          token: inviteToken,
          email: invitation.email,
          workshop: invitation.workshop,
        }}
        emailVerificationRequired={verificationSetting?.value === 'true'}
        redirectTo={redirectTo}
        cloudMode={isCloudMode()}
        googleEnabled={isGoogleSignInEnabled()}
        oauthFailed={oauthFailed}
      />
    )
  }

  // If already authenticated, redirect to the target or home.
  if (session?.user?.id) redirect(redirectTo || '/')

  // An invitation gets past this: it was answered above.
  if (isDemoMode || regSetting?.value === 'true') redirect('/auth/sign-in')

  return (
    <SignUpForm
      emailVerificationRequired={verificationSetting?.value === 'true'}
      redirectTo={redirectTo}
      cloudMode={isCloudMode()}
      googleEnabled={isGoogleSignInEnabled()}
      oauthFailed={oauthFailed}
    />
  )
}
