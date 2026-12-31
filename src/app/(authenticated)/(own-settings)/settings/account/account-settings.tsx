'use client'

import { AppCard } from '@/components/app-card'
import { SignedInDevices } from './signed-in-devices'
import { SignatureCard } from '@/features/signatures/Components/SignatureCard'
import type { SignedInDevice } from '@/features/settings/Actions/sessionActions'
import { useState, useEffect } from 'react'
import { useSession } from '@/lib/auth-client'
import { authClient } from '@/lib/auth-client'
import { toast } from 'sonner'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import Link from 'next/link'
import {
  BadgeCheck,
  Check,
  Copy,
  KeyRound,
  Loader2,
  Mail,
  Save,
  Shield,
  ShieldOff,
  User,
} from 'lucide-react'
import { PasskeySettings } from '@/features/settings/Components/passkey-settings'
import { QRCodeSVG } from 'qrcode.react'
import { requestEmailChange } from '@/features/settings/Actions/accountActions'
import { setAccountPassword } from '@/features/settings/Actions/setAccountPassword'
import {
  ACCOUNT_HAS_PASSWORD,
  PASSWORD_MIN_LENGTH,
} from '@/features/settings/Schema/accountPassword'
import { REAUTH_FRESH_SESSION_MINUTES, reauthErrorMessageKey } from '@/lib/reauth'
import { signInUrlFor } from '@/lib/signed-out'
import { useCooldown } from '@/hooks/use-cooldown'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useViewerRights } from '@/components/viewer-rights-context'
import { PasswordFeedback, PasswordMatchFeedback } from '@/components/password-feedback'
import { useReportUnsaved } from '@/app/(authenticated)/settings/unsaved-settings'

export function AccountSettings({
  twoFactorEnabled: initialTwoFactorEnabled,
  emailVerified: initialEmailVerified,
  emailVerificationRequired,
  hasPassword: initialHasPassword,
  devices,
  signature,
}: {
  twoFactorEnabled: boolean
  emailVerified: boolean
  emailVerificationRequired: boolean
  /**
   * False for an account that signed up with Google or Microsoft and never
   * chose a password. It gets "set a password" instead of "change password",
   * which would have no current password to check.
   */
  hasPassword: boolean
  devices: SignedInDevice[]
  /** The caller's saved signature for this workshop, as a data URI. */
  signature: string | null
}) {
  const { data: session } = useSession()
  const router = useRouter()
  const t = useTranslations('settings')
  const tCommon = useTranslations('common')
  const { may } = useViewerRights()
  // The rule of requestEmailChange, so nobody types an address it will refuse.
  const canChangeEmail = may('update', 'settings')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')

  useEffect(() => {
    if (session?.user?.name) setName(session.user.name)
    if (session?.user?.email) setEmail(session.user.email)
  }, [session?.user?.name, session?.user?.email])

  const emailVerified = initialEmailVerified
  const [sendingVerification, setSendingVerification] = useState(false)
  const [verificationCooldown, startVerificationCooldown] = useCooldown('account-verify-email', 60)
  const [savingProfile, setSavingProfile] = useState(false)
  // Marked as it is typed: a changed email keeps showing until the link in the
  // mail is opened, so the fields differ from the account after a save too.
  const [profileEdited, setProfileEdited] = useState(false)
  useReportUnsaved(profileEdited, savingProfile)

  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [savingPassword, setSavingPassword] = useState(false)
  const [hasPassword, setHasPassword] = useState(initialHasPassword)
  /** The server wants a newer sign-in before it will set a first password. */
  const [signInAgainNeeded, setSignInAgainNeeded] = useState(false)
  const [leavingToSignIn, setLeavingToSignIn] = useState(false)

  // 2FA state
  const [twoFactorPassword, setTwoFactorPassword] = useState('')
  const [totpURI, setTotpURI] = useState('')
  const [backupCodes, setBackupCodes] = useState<string[]>([])
  const [enabling2FA, setEnabling2FA] = useState(false)
  const [disabling2FA, setDisabling2FA] = useState(false)
  const [twoFactorEnabled, setTwoFactorEnabled] = useState(initialTwoFactorEnabled)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [setupStep, setSetupStep] = useState<'password' | 'qr' | 'verify' | 'backup'>('password')
  const [verifyCode, setVerifyCode] = useState('')
  const [verifying2FA, setVerifying2FA] = useState(false)
  const [copiedBackup, setCopiedBackup] = useState(false)

  // Delete account state
  const handleEnable2FA = async () => {
    if (!twoFactorPassword) {
      toast.error(t('account.enterPasswordError'))
      return
    }
    setEnabling2FA(true)
    try {
      // An authenticator app (TOTP). Better Auth 1.7 also enrols one-time
      // codes by email, and only the TOTP answer carries the QR code and the
      // backup codes.
      const result = await authClient.twoFactor.enable({
        password: twoFactorPassword,
        method: 'totp',
      })
      if (result.error) {
        toast.error(result.error.message || t('account.failedEnable2FA'))
      } else if (result.data?.method === 'totp') {
        setTotpURI(result.data.totpURI)
        setBackupCodes(result.data.backupCodes)
        setSetupStep('qr')
      } else {
        toast.error(t('account.failedEnable2FA'))
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('account.failedEnable2FA'))
    }
    setEnabling2FA(false)
  }

  const handleDisable2FA = async () => {
    if (!twoFactorPassword) {
      toast.error(t('account.enterPasswordError'))
      return
    }
    setDisabling2FA(true)
    try {
      const result = await authClient.twoFactor.disable({ password: twoFactorPassword })
      if (result.error) {
        toast.error(result.error.message || t('account.failedDisable2FA'))
      } else {
        setTwoFactorEnabled(false)
        setTwoFactorPassword('')
        toast.success(t('account.twoFactorDisabled'))
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('account.failedDisable2FA'))
    }
    setDisabling2FA(false)
  }

  const handleCopyBackupCodes = () => {
    navigator.clipboard.writeText(backupCodes.join('\n'))
    setCopiedBackup(true)
    toast.success(t('account.backupCodesCopied'))
    setTimeout(() => setCopiedBackup(false), 2000)
  }

  const handleVerify2FA = async () => {
    if (!verifyCode.trim()) {
      toast.error(t('account.enterCodeError'))
      return
    }
    setVerifying2FA(true)
    try {
      const result = await authClient.twoFactor.verifyTotp({ code: verifyCode })
      if (result.error) {
        toast.error(result.error.message || t('account.invalidCode'))
      } else {
        setSetupStep('backup')
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('account.verificationFailed'))
    }
    setVerifying2FA(false)
  }

  const handleOpenSetupDialog = () => {
    setTwoFactorPassword('')
    setVerifyCode('')
    setSetupStep('password')
    setCopiedBackup(false)
    setDialogOpen(true)
  }

  const handleFinishSetup = () => {
    setTwoFactorEnabled(true)
    setDialogOpen(false)
    setSetupStep('password')
    setTotpURI('')
    setBackupCodes([])
    setTwoFactorPassword('')
    setVerifyCode('')
    toast.success(t('account.twoFactorEnabledSuccess'))
  }

  const handleSendVerificationEmail = async () => {
    if (verificationCooldown > 0) return
    setSendingVerification(true)
    try {
      await authClient.sendVerificationEmail({
        email: session?.user?.email ?? '',
        callbackURL: '/settings/account',
      })
      toast.success(t('account.verificationEmailSent'))
      startVerificationCooldown()
    } catch {
      toast.error(t('account.verificationEmailFailed'))
    }
    setSendingVerification(false)
  }

  const handleUpdateProfile = async () => {
    setSavingProfile(true)
    try {
      const result = await authClient.updateUser({ name })
      if (result.error) {
        toast.error(result.error.message || t('account.failedUpdateProfile'))
        return
      }
      if (email !== session?.user?.email) {
        const emailResult = await requestEmailChange({ email })
        if (!emailResult.success) {
          toast.error(emailResult.error || t('account.failedUpdateEmail'))
          return
        }
        toast.success(
          emailResult.data?.sent ? t('account.emailChangeSent') : t('account.profileUpdated')
        )
      } else {
        toast.success(t('account.profileUpdated'))
      }
      setProfileEdited(false)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('account.failedUpdateProfile'))
    } finally {
      setSavingProfile(false)
    }
  }

  const handleChangePassword = async () => {
    if (newPassword !== confirmPassword) {
      toast.error(t('account.passwordsNoMatch'))
      return
    }
    if (newPassword.length < PASSWORD_MIN_LENGTH) {
      toast.error(t('account.passwordMinLength'))
      return
    }
    setSavingPassword(true)
    try {
      const result = await authClient.changePassword({
        currentPassword,
        newPassword,
        // A new password is often a response to a stolen one: end every
        // other session, and leave this one signed in.
        revokeOtherSessions: true,
      })
      if (result.error) {
        toast.error(result.error.message || t('account.failedChangePassword'))
      } else {
        toast.success(t('account.passwordChanged'))
        setCurrentPassword('')
        setNewPassword('')
        setConfirmPassword('')
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('account.failedChangePassword'))
    }
    setSavingPassword(false)
  }

  const handleSetPassword = async () => {
    if (newPassword !== confirmPassword) {
      toast.error(t('account.passwordsNoMatch'))
      return
    }
    if (newPassword.length < PASSWORD_MIN_LENGTH) {
      toast.error(t('account.passwordMinLength'))
      return
    }
    setSavingPassword(true)
    try {
      const result = await setAccountPassword({ newPassword })
      if (result.success) {
        toast.success(t('account.passwordSet'))
        setHasPassword(true)
        setSignInAgainNeeded(false)
        setNewPassword('')
        setConfirmPassword('')
        router.refresh()
      } else if (reauthErrorMessageKey(result.error) === 'account.reauthSignInAgainPassword') {
        // Said in the card, with the way to do it, rather than in a toast
        // that is gone before the person has read what to do next.
        setSignInAgainNeeded(true)
      } else if (result.error === ACCOUNT_HAS_PASSWORD) {
        toast.info(t('account.passwordAlreadySet'))
        setHasPassword(true)
        setNewPassword('')
        setConfirmPassword('')
      } else {
        toast.error(t('account.failedSetPassword'))
      }
    } catch {
      toast.error(t('account.failedSetPassword'))
    }
    setSavingPassword(false)
  }

  // The sign-in page sends anyone with a session straight on, so signing in
  // again means signing out first. It comes back here afterwards.
  const handleSignInAgain = async () => {
    setLeavingToSignIn(true)
    let signedOut = true
    try {
      const result = await authClient.signOut()
      if (result?.error) signedOut = false
    } catch {
      signedOut = false
    }
    if (!signedOut) {
      // Without a sign-out the sign-in page would bounce straight back here.
      setLeavingToSignIn(false)
      toast.error(tCommon('errors.unexpected'))
      return
    }
    window.location.assign(signInUrlFor('/settings/account'))
  }

  // const initials = session?.user?.name
  //   ? session.user.name
  //       .split(' ')
  //       .map((n) => n[0])
  //       .join('')
  //       .toUpperCase()
  //       .slice(0, 2)
  //   : '?'

  return (
    <div className="space-y-6">
      {/* Profile Overview */}
      {/* <Card>
        <CardContent className="pt-6">
          <div className="flex items-center gap-4">
            <Avatar className="h-16 w-16">
              <AvatarFallback className="bg-primary/10 text-xl font-bold text-primary">
                {initials}
              </AvatarFallback>
            </Avatar>
            <div>
              <p className="text-lg font-semibold">{session?.user?.name}</p>
              <p className="text-sm text-muted-foreground">{session?.user?.email}</p>
            </div>
          </div>
        </CardContent>
      </Card> */}

      {/* Update Name */}
      <AppCard
        id="account-profile"
        icon={User}
        title={t('account.profileTitle')}
        contentClassName="space-y-4"
      >
        <p className="text-sm text-muted-foreground">{t('account.profileDescription')}</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="display-name">{t('account.name')}</Label>
            <Input
              id="display-name"
              value={name}
              onChange={(e) => {
                // Ignore browser autofill that overwrites name with email
                if (e.target.value === session?.user?.email) return
                setName(e.target.value)
                setProfileEdited(true)
              }}
              placeholder={t('account.namePlaceholder')}
              autoComplete="off"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="profile-email">{t('account.emailLabel')}</Label>
            <Input
              id="profile-email"
              type="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value)
                setProfileEdited(true)
              }}
              placeholder={t('account.emailPlaceholder')}
              autoComplete="off"
              disabled={!canChangeEmail}
              aria-describedby={canChangeEmail ? undefined : 'profile-email-closed'}
            />
            {!canChangeEmail && (
              <p id="profile-email-closed" className="text-xs text-muted-foreground">
                {tCommon('errors.forbidden')}
              </p>
            )}
            {emailVerificationRequired && (
              <div className="flex items-center gap-2">
                {emailVerified ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                    <BadgeCheck className="h-3 w-3" />
                    {t('account.emailVerified')}
                  </span>
                ) : (
                  <>
                    <span className="inline-flex items-center gap-1 rounded-full bg-orange-500/10 px-2 py-0.5 text-xs font-medium text-orange-700 dark:text-orange-400">
                      {t('account.emailNotVerified')}
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-6 px-2 text-xs"
                      onClick={handleSendVerificationEmail}
                      disabled={sendingVerification || verificationCooldown > 0}
                    >
                      {sendingVerification ? (
                        <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                      ) : (
                        <Mail className="mr-1 h-3 w-3" />
                      )}
                      {verificationCooldown > 0
                        ? t('account.resendCooldown', { seconds: verificationCooldown })
                        : t('account.sendVerificationEmail')}
                    </Button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
        <Separator />
        <div className="flex items-center gap-3">
          <Button data-save-shortcut onClick={handleUpdateProfile} disabled={savingProfile}>
            {savingProfile ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <Save className="mr-2 h-4 w-4" />
            )}
            {t('account.saveProfile')}
          </Button>
        </div>
      </AppCard>

      <div id="account-signature">
        <SignatureCard initial={signature} />
      </div>

      {/* Change the password, or set the first one. An account that signed up
          with Google has none, and asking it for a current password is a
          question with no right answer. */}
      <AppCard
        id="account-password"
        icon={KeyRound}
        title={hasPassword ? t('account.changePasswordTitle') : t('account.setPasswordTitle')}
        contentClassName="space-y-4"
      >
        <p className="text-sm text-muted-foreground">
          {hasPassword
            ? t('account.changePasswordDescription')
            : t('account.setPasswordDescription')}
        </p>
        <div className="grid gap-4 sm:grid-cols-1 max-w-sm">
          {hasPassword && (
            <div className="space-y-2">
              <Label htmlFor="currentPassword">{t('account.currentPassword')}</Label>
              <Input
                id="currentPassword"
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
              />
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="newPassword">{t('account.newPassword')}</Label>
            <Input
              id="newPassword"
              type="password"
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              aria-describedby="newPassword-feedback"
            />
            <PasswordFeedback id="newPassword-feedback" password={newPassword} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="confirmPassword">{t('account.confirmNewPassword')}</Label>
            <Input
              id="confirmPassword"
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              aria-describedby="confirmPassword-feedback"
            />
            <PasswordMatchFeedback
              id="confirmPassword-feedback"
              password={newPassword}
              confirmation={confirmPassword}
            />
          </div>
        </div>
        {!hasPassword &&
          (signInAgainNeeded ? (
            <div role="alert" className="max-w-xl space-y-3 rounded-lg border p-4">
              <p className="text-sm font-medium">{t('account.reauthSignInAgainPassword')}</p>
              <p className="text-sm text-muted-foreground">
                {t('account.setPasswordSignInAgainHint', {
                  minutes: REAUTH_FRESH_SESSION_MINUTES,
                })}
              </p>
              <Button variant="outline" onClick={handleSignInAgain} disabled={leavingToSignIn}>
                {leavingToSignIn && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {t('account.signInAgain')}
              </Button>
            </div>
          ) : (
            <p className="max-w-xl text-xs text-muted-foreground">
              {t('account.setPasswordFreshHint', { minutes: REAUTH_FRESH_SESSION_MINUTES })}
            </p>
          ))}
        <Separator />
        <div className="flex items-center gap-3">
          <Button
            onClick={hasPassword ? handleChangePassword : handleSetPassword}
            disabled={savingPassword}
          >
            {savingPassword ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <KeyRound className="mr-2 h-4 w-4" />
            )}
            {hasPassword ? t('account.changePassword') : t('account.setPassword')}
          </Button>
        </div>
      </AppCard>
      {/* Two-Factor Authentication */}
      <AppCard
        id="account-two-factor"
        icon={Shield}
        title={t('account.twoFactorTitle')}
        contentClassName="space-y-4"
      >
        {twoFactorEnabled ? (
          <>
            <div className="flex items-center gap-2 rounded-lg bg-emerald-500/10 px-4 py-3">
              <Shield className="h-5 w-5 text-emerald-500" />
              <span className="text-sm font-medium text-emerald-700 dark:text-emerald-400">
                {t('account.twoFactorEnabled')}
              </span>
            </div>
            <p className="text-sm text-muted-foreground">{t('account.twoFactorDisablePrompt')}</p>
            <div className="max-w-sm space-y-2">
              <Label htmlFor="2fa-disable-password">{t('account.password')}</Label>
              <Input
                id="2fa-disable-password"
                type="password"
                value={twoFactorPassword}
                onChange={(e) => setTwoFactorPassword(e.target.value)}
                placeholder={t('account.enterPassword')}
              />
            </div>
            <Separator />
            <Button variant="destructive" onClick={handleDisable2FA} disabled={disabling2FA}>
              {disabling2FA ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <ShieldOff className="mr-2 h-4 w-4" />
              )}
              {t('account.disable2FA')}
            </Button>
          </>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">{t('account.twoFactorEnablePrompt')}</p>
            {/* Turning it on asks for the account's password, and an account
                that signed up with Google has none: the dialog used to take
                them as far as a password field they could not fill in. */}
            {!hasPassword && (
              <p className="text-sm text-muted-foreground">{t('account.twoFactorNeedsPassword')}</p>
            )}
            <Separator />
            <Button onClick={handleOpenSetupDialog} disabled={!hasPassword}>
              <Shield className="mr-2 h-4 w-4" />
              {t('account.enable2FA')}
            </Button>
          </>
        )}
      </AppCard>

      <SignedInDevices devices={devices} />

      {/* 2FA Setup Dialog */}
      <Dialog
        open={dialogOpen}
        onOpenChange={(open) => {
          if (!open && setupStep !== 'backup' && setupStep !== 'verify') {
            setDialogOpen(false)
            setSetupStep('password')
            setTwoFactorPassword('')
            setVerifyCode('')
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          {setupStep === 'password' && (
            <>
              <DialogHeader>
                <DialogTitle>{t('account.setupDialogTitle')}</DialogTitle>
                <DialogDescription>{t('account.setupDialogDescription')}</DialogDescription>
              </DialogHeader>
              <div className="space-y-2 py-2">
                <Label htmlFor="2fa-enable-password">{t('account.password')}</Label>
                <Input
                  id="2fa-enable-password"
                  type="password"
                  value={twoFactorPassword}
                  onChange={(e) => setTwoFactorPassword(e.target.value)}
                  placeholder={t('account.enterPassword')}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleEnable2FA()
                  }}
                />
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setDialogOpen(false)}>
                  {t('account.cancel')}
                </Button>
                <Button onClick={handleEnable2FA} disabled={enabling2FA}>
                  {enabling2FA && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  {t('account.continue')}
                </Button>
              </DialogFooter>
            </>
          )}

          {setupStep === 'qr' && (
            <>
              <DialogHeader>
                <DialogTitle>{t('account.scanQRTitle')}</DialogTitle>
                <DialogDescription>{t('account.scanQRDescription')}</DialogDescription>
              </DialogHeader>
              <div className="flex justify-center rounded-lg bg-white p-6">
                <QRCodeSVG value={totpURI} size={200} />
              </div>
              <DialogFooter>
                <Button onClick={() => setSetupStep('verify')} className="w-full">
                  {t('account.continue')}
                </Button>
              </DialogFooter>
            </>
          )}

          {setupStep === 'verify' && (
            <>
              <DialogHeader>
                <DialogTitle>{t('account.verifyCodeTitle')}</DialogTitle>
                <DialogDescription>{t('account.verifyCodeDescription')}</DialogDescription>
              </DialogHeader>
              <div className="space-y-2 py-2">
                <Label htmlFor="2fa-verify-code">{t('account.authCode')}</Label>
                <Input
                  id="2fa-verify-code"
                  type="text"
                  inputMode="numeric"
                  placeholder={t('account.authCodePlaceholder')}
                  value={verifyCode}
                  onChange={(e) => setVerifyCode(e.target.value)}
                  autoFocus
                  autoComplete="one-time-code"
                  className="text-center text-lg tracking-widest"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleVerify2FA()
                  }}
                />
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setSetupStep('qr')}>
                  {t('account.back')}
                </Button>
                <Button onClick={handleVerify2FA} disabled={verifying2FA}>
                  {verifying2FA && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  {t('account.verify')}
                </Button>
              </DialogFooter>
            </>
          )}

          {setupStep === 'backup' && (
            <>
              <DialogHeader>
                <DialogTitle>{t('account.backupCodesTitle')}</DialogTitle>
                <DialogDescription className="text-amber-700 dark:text-amber-400">
                  {t('account.backupCodesDescription')}
                </DialogDescription>
              </DialogHeader>
              <div className="rounded-lg border bg-muted/50 p-4">
                <div className="grid grid-cols-2 gap-2 font-mono text-sm">
                  {backupCodes.map((code, i) => (
                    <div key={i} className="rounded bg-background px-3 py-1.5 text-center">
                      {code}
                    </div>
                  ))}
                </div>
              </div>
              <DialogFooter className="flex-col gap-2 sm:flex-col">
                <Button variant="outline" onClick={handleCopyBackupCodes} className="w-full">
                  {copiedBackup ? (
                    <Check className="mr-2 h-4 w-4" />
                  ) : (
                    <Copy className="mr-2 h-4 w-4" />
                  )}
                  {copiedBackup ? t('account.copied') : t('account.copyCodes')}
                </Button>
                <Button onClick={handleFinishSetup} className="w-full">
                  {t('account.savedBackupCodes')}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Passkeys */}
      <PasskeySettings />

      {/* Account deletion moved to Settings -> Data, where all destructive
          data operations live together. That page needs settings access. */}
      {may('read', 'settings') && (
        <p className="text-sm text-muted-foreground">
          {t('account.deleteAccountMoved')}{' '}
          <Link
            href="/settings/data"
            className="underline underline-offset-2 hover:text-foreground"
          >
            {t('account.deleteAccountMovedLink')}
          </Link>
        </p>
      )}
    </div>
  )
}
