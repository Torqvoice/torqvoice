'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { Building2, Loader2, LogOut, MailX, UserX, XCircle } from 'lucide-react'
import { AuthLogo } from '@/components/auth-logo'
import { AuthCard, AuthShell } from '@/components/auth/auth-shell'
import { Button } from '@/components/ui/button'
import { acceptInvitation } from '@/features/team/Actions/acceptInvitation'
import { resetAnalytics } from '@/lib/analytics'
import { signOut } from '@/lib/auth-client'
import { safeRedirectPath } from '@/lib/safe-redirect'

type Props = { signedIn: boolean } & (
  | { kind: 'expired' | 'accepted' | 'unknown'; workshop?: string }
  | {
      kind: 'join' | 'wrongAccount'
      token: string
      /** The invited address, and the one somebody is signed in with here. */
      email: string
      signedInAs: string
      workshop: string
      redirectTo?: string
    }
)

/**
 * An invitation link opened in any state but the ordinary one, where somebody
 * signed out opens a live link and gets the sign-up form.
 *
 * One card each, saying what is the matter and holding the one button that
 * gets them further. The addresses stay out of analytics and session replay.
 */
export function InvitationCard(props: Props) {
  const t = useTranslations('auth.invitation')
  const tSignUp = useTranslations('auth.signUp')
  const tc = useTranslations('common')
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const join = async (token: string, redirectTo?: string) => {
    setBusy(true)
    setError('')
    const result = await acceptInvitation({ token }).catch(() => null)
    if (result?.success) {
      router.push(safeRedirectPath(redirectTo))
      router.refresh()
      return
    }
    setBusy(false)
    setError(tSignUp('errors.invitationFailed'))
    // It may have run out or been taken back while this page was open; the
    // page then says so itself.
    router.refresh()
  }

  const switchAccount = async () => {
    setBusy(true)
    await signOut().catch(() => null)
    resetAnalytics()
    // The same link again, now with nobody signed in: the sign-up form.
    router.refresh()
    setBusy(false)
  }

  const Icon = props.kind === 'join' ? Building2 : props.kind === 'wrongAccount' ? UserX : MailX

  return (
    <AuthShell pitch={false}>
      <AuthCard>
        <div className="text-center">
          <div className="mb-4 inline-flex items-center gap-2">
            <AuthLogo alt={tc('brandName')} />
          </div>
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10">
            <Icon className="h-6 w-6 text-primary" />
          </div>
          <h1 className="text-balance text-2xl font-bold tracking-tight">
            {props.kind === 'join'
              ? t('joinTitle', { workshop: props.workshop })
              : t(`${props.kind}Title`)}
          </h1>
          <p className="ph-no-capture mt-2 break-words text-sm text-muted-foreground">
            {props.kind === 'join'
              ? t('joinBody', { email: props.signedInAs })
              : props.kind === 'wrongAccount'
                ? t('wrongAccountBody', { email: props.email, current: props.signedInAs })
                : props.kind === 'expired'
                  ? t('expiredBody', { workshop: props.workshop ?? '' })
                  : t(`${props.kind}Body`)}
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="mt-6 flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2.5 text-sm text-destructive"
          >
            <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <p>{error}</p>
          </div>
        )}

        <div className="mt-6 space-y-2">
          {props.kind === 'join' && (
            <Button
              type="button"
              className="h-11 w-full text-base"
              disabled={busy}
              onClick={() => join(props.token, props.redirectTo)}
            >
              {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {t('joinButton')}
            </Button>
          )}
          {props.kind === 'wrongAccount' && (
            <Button
              type="button"
              className="h-11 w-full text-base"
              disabled={busy}
              onClick={switchAccount}
            >
              {busy ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <LogOut className="mr-2 h-4 w-4" />
              )}
              {t('switchButton')}
            </Button>
          )}
          {props.kind !== 'join' && (
            <Button
              // Only a used invitation is answered by signing in; for the rest
              // it is a way on, and the text above says what helps.
              variant={
                props.kind === 'wrongAccount'
                  ? 'ghost'
                  : props.kind === 'accepted'
                    ? 'default'
                    : 'outline'
              }
              className="h-11 w-full"
              asChild
            >
              {props.signedIn ? (
                <Link href="/">{t('startPage')}</Link>
              ) : (
                <Link href="/auth/sign-in">{tc('buttons.signIn')}</Link>
              )}
            </Button>
          )}
        </div>
      </AuthCard>
    </AuthShell>
  )
}
