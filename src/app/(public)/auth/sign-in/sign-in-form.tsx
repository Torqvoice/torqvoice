'use client'

import { Suspense, useEffect, useRef, useState } from 'react'
import { safeRedirectPath } from '@/lib/safe-redirect'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { signIn, authClient } from '@/lib/auth-client'
import { isPasskeyPromptClosed, passkeyErrorCode } from '@/lib/passkey-prompt'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'
import { Fingerprint, KeyRound, Loader2, PlayCircle, UserPlus, XCircle } from 'lucide-react'
import { AuthLogo } from '@/components/auth-logo'
import { AuthCard, AuthShell } from '@/components/auth/auth-shell'
import { GoogleMark } from '@/components/auth/google-mark'
import { TERMS_URL } from '@/lib/marketing-urls'
import { handOnEmail } from '@/lib/auth-email-handoff'
import { cn } from '@/lib/utils'
import { isInvitePath } from '@/features/team/Lib/invitePath'

const DEMO_EMAIL = 'demo@torqvoice.com'
const DEMO_PASSWORD = 'demo'

/**
 * Refused this many times for a wrong email or password, and the two ways
 * out are shown plainly: the password may be forgotten, or there may never
 * have been an account (many arrive here from the marketing site's Login).
 * Counted over the visit, not only back to back: a "too many attempts" in
 * between makes the help more needed, not less.
 */
const RECOVERY_AFTER = 2

function SignInFormInner({
  registrationDisabled,
  demoMode = false,
  pitch,
  googleEnabled = false,
}: {
  registrationDisabled: boolean
  demoMode?: boolean
  pitch: boolean
  googleEnabled?: boolean
}) {
  const t = useTranslations('auth.signIn')
  const tc = useTranslations('common')
  const tSocial = useTranslations('auth.social')
  const router = useRouter()
  const searchParams = useSearchParams()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  // Better Auth sends a failed Google round-trip back here with ?error=...
  // One of them deserves its own words: the address already has a password
  // account that was never verified, so Google was not joined to it.
  const [error, setError] = useState(() => {
    const code = searchParams.get('error')
    if (!code) return ''
    return code === 'account_not_linked' ? tSocial('notLinked') : tSocial('failed')
  })
  const [failures, setFailures] = useState(0)
  const [loading, setLoading] = useState(false)
  const [passkeyLoading, setPasskeyLoading] = useState(false)
  const [googleLoading, setGoogleLoading] = useState(false)
  const passwordRef = useRef<HTMLInputElement>(null)

  const showRecovery = failures >= RECOVERY_AFTER

  const redirectParam = searchParams.get('redirect')
  const target = safeRedirectPath(redirectParam)
  // On the way to an invitation, the way back to creating an account is the
  // invitation itself: its page knows the address and the workshop.
  const signUpHref = isInvitePath(target)
    ? target
    : `/auth/sign-up${redirectParam ? `?redirect=${encodeURIComponent(target)}` : ''}`

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setError('')

    try {
      const result = await signIn.email({ email, password })
      if (result.error) {
        // The origin refusal carries both addresses, see lib/auth-origin-hint.
        const refusal = result.error as { code?: string; origin?: string; configured?: string }
        if (result.error.status === 429) {
          setError(t('errors.tooManyAttempts'))
        } else if (refusal.code === 'INVALID_ORIGIN' && refusal.origin && refusal.configured) {
          setError(
            t('errors.invalidOrigin', { origin: refusal.origin, configured: refusal.configured })
          )
        } else if (refusal.code === 'INVALID_EMAIL_OR_PASSWORD') {
          // Better Auth's own sentence is English; this one is the visitor's.
          setError(t('errors.invalidCredentials'))
          setFailures((n) => n + 1)
        } else {
          setError(result.error.message || t('errors.invalidCredentials'))
        }
        // Clear password and refocus so the retry is one keystroke away
        setPassword('')
        passwordRef.current?.focus()
      } else {
        router.push(safeRedirectPath(redirectParam))
        router.refresh()
      }
    } catch {
      setError(tc('errors.unexpected'))
    } finally {
      setLoading(false)
    }
  }

  const handleDemoSignIn = async () => {
    setLoading(true)
    setError('')
    try {
      const result = await signIn.email({ email: DEMO_EMAIL, password: DEMO_PASSWORD })
      if (result.error) {
        setError(result.error.message || tc('errors.unexpected'))
        setLoading(false)
      } else {
        router.push('/')
        router.refresh()
      }
    } catch {
      setError(tc('errors.unexpected'))
      setLoading(false)
    }
  }

  // Auto-sign-in when arriving with ?demo=1 (deep-link from marketing site)
  const autoTriggered = useRef(false)
  useEffect(() => {
    if (!demoMode || autoTriggered.current) return
    if (searchParams.get('demo') !== '1') return
    autoTriggered.current = true
    void handleDemoSignIn()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [demoMode, searchParams])

  const handleGoogleSignIn = async () => {
    setGoogleLoading(true)
    setError('')
    try {
      await signIn.social({
        provider: 'google',
        callbackURL: target,
        // A first-time Google user has no workshop yet. Existing users go
        // where they were headed; a same-email password account is linked
        // on the way, so they are an existing user too.
        newUserCallbackURL:
          target !== '/' ? `/onboarding?redirect=${encodeURIComponent(target)}` : '/onboarding',
        errorCallbackURL: '/auth/sign-in',
      })
    } catch {
      setError(tSocial('failed'))
      setGoogleLoading(false)
    }
  }

  const handlePasskeySignIn = async () => {
    setPasskeyLoading(true)
    setError('')
    try {
      const result = await authClient.signIn.passkey()
      if (result?.error) {
        // The browser's prompt was closed or timed out: the person chose not
        // to use a passkey, and the password form is right there.
        if (isPasskeyPromptClosed(result.error)) return
        // Anything else that went wrong in the browser arrives with the
        // client's fixed English "Auth cancelled", which is not what happened.
        const code = passkeyErrorCode(result.error)
        const fromBrowser = code === 'AUTH_CANCELLED' || code?.startsWith('ERROR_')
        const msg = typeof result.error.message === 'string' ? result.error.message : ''
        setError((!fromBrowser && msg) || t('errors.passkeyFailed'))
      } else {
        router.push(safeRedirectPath(redirectParam))
        router.refresh()
      }
    } catch {
      setError(t('errors.passkeyFailed'))
    } finally {
      setPasskeyLoading(false)
    }
  }

  return (
    <AuthCard>
      <div className={pitch ? 'mb-6 text-center lg:text-left' : 'mb-8 text-center'}>
        <div className={`mb-4 inline-flex items-center gap-2 ${pitch ? 'lg:hidden' : ''}`}>
          <AuthLogo alt={tc('brandName')} />
        </div>
        <h2 className="text-2xl font-bold tracking-tight">{t('title')}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t('description')}</p>
        {/*
          Most people who land here from the marketing site have no account
          yet: they clicked "Login" because it was the only button in the
          header. The way to a free account goes above the form, where they
          read, not under the passkey button, where they do not.
        */}
        {!registrationDisabled && (
          <p className="mt-3 text-sm text-muted-foreground">
            {pitch ? t('newHere') : t('noAccount')}{' '}
            <Link href={signUpHref} className="font-medium text-primary hover:underline">
              {pitch ? t('createFreeAccount') : t('createOne')}
            </Link>
          </p>
        )}
      </div>

      {error && (
        <div className="mb-4 flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2.5 text-sm text-destructive">
          <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="flex-1">
            <p>{error}</p>
            {!showRecovery && (
              <p className="mt-1 text-xs">
                {t('forgotPassword')}{' '}
                <Link
                  href="/auth/forgot-password"
                  onClick={() => handOnEmail(email)}
                  className="font-medium underline"
                >
                  {t('resetPasswordCta')}
                </Link>
              </p>
            )}
          </div>
        </div>
      )}

      {showRecovery && (
        <div className="mb-4 rounded-lg border bg-muted/40 p-1.5">
          <p className="px-2 pb-1 pt-1.5 text-sm font-medium">{t('recovery.title')}</p>
          <RecoveryLink
            href="/auth/forgot-password"
            icon={KeyRound}
            title={t('recovery.resetTitle')}
            hint={t('recovery.resetHint')}
            onClick={() => handOnEmail(email)}
          />
          {!registrationDisabled && (
            <RecoveryLink
              href={signUpHref}
              icon={UserPlus}
              title={t('recovery.signUpTitle')}
              hint={
                email.trim()
                  ? t('recovery.signUpHintEmail', { email: email.trim() })
                  : t('recovery.signUpHint')
              }
              onClick={() => handOnEmail(email)}
              // The row carries the address typed; analytics records the text
              // of what is clicked and replays what is on screen, so neither
              // gets this one.
              noCapture
            />
          )}
        </div>
      )}

      {googleEnabled && !demoMode && (
        <div className="mb-5">
          <Button
            type="button"
            variant="outline"
            className="h-11 w-full text-base"
            disabled={googleLoading || loading}
            onClick={handleGoogleSignIn}
          >
            {googleLoading ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <GoogleMark className="mr-2 h-4.5 w-4.5" />
            )}
            {tSocial('google')}
          </Button>
          <div className="relative mt-5">
            <div className="absolute inset-0 flex items-center">
              <Separator className="w-full" />
            </div>
            <div className="relative flex justify-center text-xs uppercase">
              <span className="bg-background/50 px-2 text-muted-foreground">
                {tSocial('orEmail')}
              </span>
            </div>
          </div>
        </div>
      )}

      {demoMode && (
        <div className="mb-6">
          <Button
            type="button"
            className="h-11 w-full"
            disabled={loading}
            onClick={handleDemoSignIn}
          >
            {loading ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <PlayCircle className="mr-2 h-4 w-4" />
            )}
            Try the demo
          </Button>
          <p className="mt-2 text-center text-xs text-muted-foreground">
            Or sign in manually with <code className="rounded bg-muted px-1">{DEMO_EMAIL}</code> /{' '}
            <code className="rounded bg-muted px-1">{DEMO_PASSWORD}</code>
          </p>
          <div className="relative my-4">
            <div className="absolute inset-0 flex items-center">
              <Separator className="w-full" />
            </div>
          </div>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="email">{tc('form.email')}</Label>
          <Input
            id="email"
            type="email"
            placeholder={tc('form.emailPlaceholder')}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            autoComplete="username webauthn"
            className="h-11 bg-background/50"
          />
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label htmlFor="password">{tc('form.password')}</Label>
            <Link
              href="/auth/forgot-password"
              className="text-xs text-muted-foreground hover:text-foreground hover:underline"
            >
              {t('forgotPassword')}
            </Link>
          </div>
          <Input
            ref={passwordRef}
            id="password"
            type="password"
            placeholder={t('passwordPlaceholder')}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            autoComplete="current-password"
            className="h-11 bg-background/50"
          />
        </div>

        <Button type="submit" className="h-11 w-full text-base" disabled={loading}>
          {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
          {tc('buttons.signIn')}
        </Button>
      </form>

      <div className="relative my-5">
        <div className="absolute inset-0 flex items-center">
          <Separator className="w-full" />
        </div>
        <div className="relative flex justify-center text-xs uppercase">
          <span className="bg-background/50 px-2 text-muted-foreground">{t('or')}</span>
        </div>
      </div>

      <Button
        type="button"
        variant="outline"
        className="h-10 w-full"
        disabled={passkeyLoading}
        onClick={handlePasskeySignIn}
      >
        {passkeyLoading ? (
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        ) : (
          <Fingerprint className="mr-2 h-4 w-4" />
        )}
        {t('passkey')}
      </Button>

      <p className="mt-5 text-center text-xs text-muted-foreground">
        {t('termsAgreement')}{' '}
        <a href={TERMS_URL} target="_blank" rel="noopener" className="text-primary hover:underline">
          {tc('terms.termsOfService')}
        </a>
      </p>
    </AuthCard>
  )
}

/** One way out of a sign-in that keeps failing, as a row in the help box. */
function RecoveryLink({
  href,
  icon: Icon,
  title,
  hint,
  onClick,
  noCapture = false,
}: {
  href: string
  icon: React.ComponentType<{ className?: string }>
  title: string
  hint: string
  onClick: () => void
  /** Kept out of PostHog's click capture and session replay. */
  noCapture?: boolean
}) {
  return (
    <Link
      href={href}
      onClick={onClick}
      className={cn(
        'flex items-start gap-3 rounded-md px-2 py-2 transition-colors hover:bg-background',
        noCapture && 'ph-no-capture'
      )}
    >
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
        <Icon className="h-4 w-4" />
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-medium text-primary">{title}</span>
        <span className="block break-words text-xs text-muted-foreground">{hint}</span>
      </span>
    </Link>
  )
}

export function SignInForm({
  registrationDisabled,
  demoMode = false,
  cloudMode = false,
  googleEnabled = false,
}: {
  registrationDisabled: boolean
  demoMode?: boolean
  cloudMode?: boolean
  googleEnabled?: boolean
}) {
  // The demo instance runs in cloud mode too, but its visitors came for the
  // demo button, not for a sales pitch beside it.
  const pitch = cloudMode && !demoMode

  return (
    <AuthShell pitch={pitch}>
      <Suspense>
        <SignInFormInner
          registrationDisabled={registrationDisabled}
          demoMode={demoMode}
          pitch={pitch}
          googleEnabled={googleEnabled}
        />
      </Suspense>
    </AuthShell>
  )
}
