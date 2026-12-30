import { redirect } from 'next/navigation'
import { safeRedirectPath } from '@/lib/safe-redirect'
import { getCachedSession } from '@/lib/cached-session'
import { db } from '@/lib/db'
import { SetupWizard } from '@/features/onboarding/Components/setup/SetupWizard'
import { SingleWorkshopNotice } from '@/features/onboarding/Components/SingleWorkshopNotice'
import { organizationAllowance } from '@/lib/features'
import { titleFrom } from '@/lib/page-title'
import { isInvitePath } from '@/features/team/Lib/invitePath'

export function generateMetadata() {
  return titleFrom('onboarding.form', 'title')
}

export default async function OnboardingPage({
  searchParams,
}: {
  searchParams: Promise<{ redirect?: string }>
}) {
  const params = await searchParams
  const redirectTo = params.redirect ? safeRedirectPath(params.redirect) : undefined
  const session = await getCachedSession()

  if (!session?.user?.id) {
    redirect('/auth/sign-in')
  }

  // If user already has an org, skip onboarding
  const membership = await db.organizationMember.findFirst({
    where: { userId: session.user.id },
    select: { organizationId: true },
  })

  if (membership) {
    redirect('/')
  }

  // Someone who came in by an invitation, such as a first Google sign-in from
  // the sign-in page, has a workshop waiting: they join that one rather than
  // set up their own. It is the link they carry that says so; an invitation
  // that merely matches their address is not mentioned here, because an
  // address on an account is only what somebody typed.
  if (redirectTo && isInvitePath(redirectTo)) {
    redirect(redirectTo)
  }

  // A self-hosted install runs one workshop unless licensed for more. Someone
  // who signed up after it was opened is not starting a second one; they are
  // joining the first, which takes an invitation from its owner.
  const allowance = await organizationAllowance(session.user.id)

  return (
    <div
      className={`grid-bg relative flex min-h-screen justify-center px-4 py-8 sm:px-6 sm:py-10 ${allowance.allowed ? 'items-start' : 'items-center'}`}
    >
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -top-40 -right-40 h-96 w-96 rounded-full bg-primary/10 blur-3xl" />
        <div className="absolute -bottom-40 -left-40 h-96 w-96 rounded-full bg-primary/5 blur-3xl" />
      </div>
      {allowance.allowed ? (
        <SetupWizard redirectTo={redirectTo} />
      ) : (
        <SingleWorkshopNotice email={session.user.email} />
      )}
    </div>
  )
}
