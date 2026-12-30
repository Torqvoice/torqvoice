'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useLocale, useTranslations } from 'next-intl'
import {
  ArrowLeft,
  ArrowRightLeft,
  CalendarClock,
  Check,
  Loader2,
  Mail,
  UserCheck,
  Wrench,
  Zap,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { createAppSetupCode, revokeAppSetupCode } from '@/features/team/Actions/createAppSetupCode'
import { createTechnicianAccount } from '@/features/team/Actions/createTechnicianAccount'
import { createTechnician } from '@/features/workboard/Actions/technicianActions'
import { getWorkshopDialCode } from '@/features/team/Actions/createTechnicianAccount'
import { getRoles } from '@/features/team/Actions/getRoles'
import { inviteMember } from '@/features/team/Actions/teamActions'
import { countriesFor } from '@/features/team/Lib/dialCodes'
import { EMAIL_SETUP_HREF, invitationErrorKey } from '@/features/team/Lib/invitationErrors'
import { TECHNICIAN_ROLE_NAME } from '@/features/team/Lib/technicianRole'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { createDefaultRoles } from '@/features/team/Actions/createDefaultRoles'
import { CountryPicker } from './CountryPicker'
import { useTechnicianConnected } from '@/features/team/hooks/useTechnicianConnected'
import { type IssuedCode, SetupCodeHandoff } from './SetupCodeHandoff'
import { handleGated } from '@/components/upgrade-gate'
import { getMemberSeats } from '@/features/team/Actions/getMemberSeats'
import type { MemberSeats } from '@/features/team/Lib/memberSeats'
import { inviteMemberSchema } from '@/features/team/Schema/teamSchema'

/**
 * The same address rule the invite action applies. The browser's own
 * `type="email"` check is looser: it lets `name@gmail` through, the server
 * then refused it with a raw English validation line, and Invite looked
 * like it did nothing.
 */
function isInviteEmail(value: string): boolean {
  return inviteMemberSchema.shape.email.safeParse(value.trim()).success
}

/**
 * Adding somebody to the workshop, whoever they are.
 *
 * There used to be two forms on the page, side by side, both permanently open.
 * A desk operator had to work out which one applied before they could do
 * anything, and the answer depended on facts about the person that the form
 * never asked about.
 *
 * So it asks. One button, one question, and the steps after it follow from the
 * answer. The two people being added are genuinely different: one works in the
 * office, has an email address and a password, and needs a role. The other
 * works in the bay, has a phone in their pocket, and needs a code. Pretending
 * those are the same shape is what made the old page confusing.
 */

/**
 * Three kinds of person, and the differences between them are real.
 *
 *   member     works in the office, has an email, signs in on a computer
 *   technician works on the cars, has a phone, signs in with their mobile
 *   standalone a name on the board and nothing else, for an apprentice or a
 *              contractor who never signs into anything
 *
 * The third used to live on the work board, so a workshop had two screens for
 * adding people and no way to tell which one applied. One question, three
 * answers, and the steps after it follow from the answer.
 */
/** The board's palette, so a name added here looks like one added there. */
const BOARD_COLOURS = [
  '#3b82f6',
  '#ef4444',
  '#22c55e',
  '#f59e0b',
  '#a855f7',
  '#ec4899',
  '#06b6d4',
  '#f97316',
  '#14b8a6',
  '#6366f1',
]

type Kind = 'member' | 'technician' | 'standalone'
type Step = 'who' | 'details' | 'clash' | 'handoff' | 'done'

interface RoleOption {
  id: string
  name: string
}

/** The board record of a technician the dialog just added. */
export interface AddedTechnician {
  technicianId: string
  name: string
  /** Their account, for a technician with the app; null for a board-only name. */
  userId: string | null
}

export function AddPersonDialog({
  open,
  onOpenChange,
  workshopUrl: workshopUrlProp,
  dialCode: dialCodeProp,
  roles: rolesProp,
  onChanged,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /**
   * Everything below is optional so this can be opened from anywhere.
   *
   * There is one way to add somebody, and it should be reachable from
   * wherever the need arises: the team page, Quick Add, the technician picker
   * on a work order. Callers that already hold this data pass it and save a
   * round trip; callers that do not get it fetched when the dialog opens.
   */
  workshopUrl?: string
  /** The workshop's country code. Empty until somebody has supplied one. */
  dialCode?: string
  roles?: RoleOption[]
  /**
   * Somebody was added. A technician comes back with their board record, so
   * a caller that opened this from a job can put them on it straight away;
   * an invited colleague has none yet and comes back without one.
   */
  onChanged: (added?: AddedTechnician) => void
}) {
  const t = useTranslations('settings')
  const tUpgrade = useTranslations('common.upgrade')
  const locale = useLocale()
  /**
   * The country, held as a region code rather than a dial code.
   *
   * They are not interchangeable: the United States and Canada are both +1,
   * so a list keyed on the dial code has two entries claiming to be the same
   * option. The region is what identifies a row; the dial code is what gets
   * stored.
   *
   * Asked once per workshop and then never again, because the answer is saved
   * the first time somebody gives it.
   */
  // Fetched only when the caller had nothing to give, and only once open.
  const [fetched, setFetched] = useState<{ dialCode: string; roles: RoleOption[] } | null>(null)
  useEffect(() => {
    if (!open || fetched || (dialCodeProp !== undefined && rolesProp)) return
    let cancelled = false
    Promise.all([getWorkshopDialCode(), getRoles()]).then(([dial, roleList]) => {
      if (cancelled) return
      setFetched({
        dialCode: (dial.success && dial.data?.dialCode) || '',
        roles: roleList.success && roleList.data ? (roleList.data as RoleOption[]) : [],
      })
    })
    return () => {
      cancelled = true
    }
  }, [open, fetched, dialCodeProp, rolesProp])

  /**
   * Seats on the plan, asked every time the dialog opens since a member may
   * have joined or left since the last time. Until the answer arrives the
   * office choice works as before and the server still has the last word.
   */
  const [seats, setSeats] = useState<MemberSeats | null>(null)
  useEffect(() => {
    if (!open) return
    // The dialog stays mounted while closed, so forget the last answer: a
    // seat freed since then must not stay locked while this one is pending,
    // or for the whole opening if the request fails
    setSeats(null)
    let cancelled = false
    getMemberSeats().then((result) => {
      if (!cancelled && result.success && result.data) setSeats(result.data)
    })
    return () => {
      cancelled = true
    }
  }, [open])
  const officeSeatsFull = seats?.full === true

  const dialCode = dialCodeProp ?? fetched?.dialCode ?? ''
  const router = useRouter()
  const roles = rolesProp ?? fetched?.roles ?? []
  /**
   * The roles this step may offer.
   *
   * Technicians are added through the other door, so offering their role here
   * is a path to an account with app permissions and no phone to use them on.
   */
  const deskRoles = roles.filter((r) => r.name !== TECHNICIAN_ROLE_NAME)
  // Configured address first; the current origin is right in production and
  // is localhost in development, which a technician's phone cannot reach.
  const workshopUrl =
    workshopUrlProp ??
    process.env.NEXT_PUBLIC_APP_URL ??
    (typeof window === 'undefined' ? '' : window.location.origin)

  const [region, setRegion] = useState('')
  const [color, setColor] = useState(BOARD_COLOURS[0])
  const countries = useMemo(() => countriesFor(locale), [locale])
  const country = dialCode || countries.find((c) => c.region === region)?.dial || ''

  const [kind, setKind] = useState<Kind | null>(null)
  const [step, setStep] = useState<Step>('who')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Technician
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [created, setCreated] = useState<{ userId: string; name: string } | null>(null)
  const [issued, setIssued] = useState<IssuedCode | null>(null)
  /** Somebody here already holds that number. Their name, for the question. */
  const [clash, setClash] = useState<string | null>(null)
  /** True when we watched the phone come through rather than being told. */
  const [scanned, setScanned] = useState(false)

  // Team member
  const [email, setEmail] = useState('')
  /** They are on the team, but the mail that says so could not go out. */
  const [mailNotSent, setMailNotSent] = useState(false)
  // Nothing chosen until the person inviting chooses. The box used to start
  // on "No role", and an invitation sent without touching it made an account
  // that signs in to the No access screen while the workshop believes it has
  // a new colleague. "No role" is still there, as a choice made on purpose.
  const [roleValue, setRoleValue] = useState('')

  const reset = useCallback(() => {
    setKind(null)
    setStep('who')
    setError(null)
    setName('')
    setPhone('')
    setCreated(null)
    setIssued(null)
    setClash(null)
    setScanned(false)
    setEmail('')
    setMailNotSent(false)
    setColor(BOARD_COLOURS[0])
    setRoleValue('')
  }, [])

  const close = useCallback(() => {
    // A code left on an unattended screen stops working when the desk walks
    // away from it. Quietly: nobody asked for it, and a code it misses
    // expires on its own.
    if (created && step === 'handoff') {
      void revokeAppSetupCode({ userId: created.userId }).catch(() => null)
    }
    onOpenChange(false)
    // After the animation, so it does not visibly rewind on the way out.
    setTimeout(reset, 200)
  }, [created, step, onOpenChange, reset])

  const choose = useCallback((next: Kind) => {
    setKind(next)
    setStep('details')
    setError(null)
  }, [])

  const addTechnician = useCallback(
    async (resolve?: 'reuse' | 'takeover') => {
      if (busy || !name.trim() || !phone.trim()) return
      setBusy(true)
      setError(null)

      const result = await createTechnicianAccount({
        name: name.trim(),
        phone: phone.trim(),
        resolve,
        dialCode: country || undefined,
      })
      if (!result.success) {
        setError(result.error || t('team.addTechnicianFailed'))
        setBusy(false)
        return
      }

      const data = result.data as {
        conflict: { name: string } | null
        technicianId?: string
        userId: string | null
        name: string
      }

      // Somebody here already has that number. Ask rather than refuse: a
      // recycled number or a name typed differently must not be a dead end.
      if (data.conflict) {
        setClash(data.conflict.name)
        setStep('clash')
        setBusy(false)
        return
      }

      const technician = { userId: data.userId as string, name: data.name }
      setCreated(technician)
      onChanged(
        data.technicianId
          ? { technicianId: data.technicianId, name: data.name, userId: technician.userId }
          : undefined
      )
      setStep('handoff')

      const code = await createAppSetupCode({ userId: technician.userId })
      if (code.success) setIssued(code.data as IssuedCode)
      else setError(code.error || t('team.setupAppFailed'))
      setBusy(false)
    },
    [busy, name, phone, country, onChanged, t]
  )

  const addMember = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault()
      if (busy || !email.trim()) return
      if (!isInviteEmail(email)) {
        setError(t('team.invalidInviteEmail'))
        return
      }
      if (!roleValue) {
        setError(t('team.roleRequired'))
        return
      }
      setBusy(true)
      setError(null)

      const custom = roles.find((r) => r.id === roleValue)
      const payload = {
        email: email.trim(),
        role: (roleValue === 'admin' ? 'admin' : 'member') as 'admin' | 'member',
        roleId: custom?.id,
      }

      // The server decides whether they join straight away (they already
      // have an account) or get an invitation to accept. Both get a mail, and
      // which of the two it was is not reported back: the last step says what
      // is true of either, and the team page shows them where they ended up.
      const joined = await inviteMember(payload)
      if (!joined.success) {
        if (!handleGated(joined)) {
          const known = invitationErrorKey(joined.error)
          setError(
            known ? t(`team.inviteErrors.${known}`) : joined.error || t('team.failedSendInvitation')
          )
        }
        setBusy(false)
        return
      }
      setMailNotSent(joined.data?.mailNotSent === true)
      onChanged()
      setStep('done')
      setBusy(false)
    },
    [busy, email, roleValue, roles, onChanged, t]
  )

  /**
   * The number as it will be stored, shown while they type it.
   *
   * Nothing is normalised properly until the server sees it, so this only has
   * to be honest about the shape: local digits get the country code in front,
   * anything already international is left alone.
   */
  const preview = (() => {
    const digits = phone.replace(/[\s()-]/g, '')
    if (!digits) return ''
    if (/^(\+|00)/.test(digits)) return digits.replace(/^00/, '+')
    return country ? `${country}${digits.replace(/^0+/, '')}` : ''
  })()

  // The scan ends the step, so the desk never has to decide whether it worked.
  useTechnicianConnected(step === 'handoff' ? (created?.userId ?? null) : null, () => {
    setScanned(true)
    setStep('done')
  })

  const addStandalone = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault()
      if (busy || !name.trim()) return
      setBusy(true)
      setError(null)

      const result = await createTechnician({ name: name.trim(), color })
      setBusy(false)
      if (!result.success) {
        setError(result.error || t('team.addTechnicianFailed'))
        return
      }
      setCreated({ userId: '', name: name.trim() })
      onChanged(
        result.data
          ? { technicianId: result.data.id, name: result.data.name, userId: null }
          : undefined
      )
      setStep('done')
    },
    [busy, name, color, onChanged, t]
  )

  const steps: Step[] = kind === 'technician' ? ['who', 'details', 'handoff'] : ['who', 'details']
  const position = steps.indexOf(step === 'done' ? steps[steps.length - 1] : step)

  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {kind === 'technician' ? (
              <Wrench className="h-4 w-4" />
            ) : kind === 'member' ? (
              <Mail className="h-4 w-4" />
            ) : null}
            {t('team.addPersonTitle')}
          </DialogTitle>
          <DialogDescription>
            {step === 'who'
              ? t('team.addPersonWho')
              : kind === 'technician'
                ? t('team.addTechnicianHint')
                : kind === 'standalone'
                  ? t('team.choiceStandaloneHint')
                  : // Over the last step this would be a promise it may not keep:
                    // somebody with an account has a password, or got no mail.
                    step === 'done'
                    ? null
                    : t('team.inviteMemberHint')}
          </DialogDescription>
        </DialogHeader>

        {/* Named steps, not dots.
            The person doing this may never have added anybody before, and
            "where am I and how much is left" is the first thing they want to
            know. A row of anonymous dots answers half of that. */}
        {kind && (
          <ol className="flex items-center gap-3 text-xs">
            {steps.map((s, i) => {
              const done = step === 'done' || i < position
              const current = i === position && step !== 'done'
              return (
                <li key={s} className="flex flex-1 flex-col gap-1.5">
                  <span
                    className={`h-1 rounded-full ${done || current ? 'bg-primary' : 'bg-muted'}`}
                  />
                  <span className={current ? 'font-medium' : 'text-muted-foreground'}>
                    {t(
                      s === 'who'
                        ? 'team.stepLabelWho'
                        : s === 'details'
                          ? 'team.stepLabelDetails'
                          : 'team.stepLabelPhone'
                    )}
                  </span>
                </li>
              )
            })}
          </ol>
        )}

        {step === 'who' && (
          <div className="space-y-3">
            <ChoiceButton
              icon={<Wrench className="h-5 w-5" />}
              title={t('team.choiceTechnician')}
              hint={t('team.choiceTechnicianHint')}
              onClick={() => choose('technician')}
            />
            {/* A full plan says so here, before an address is typed. The
                upgrade dialog it opens is the one Invite would have shown. */}
            <ChoiceButton
              icon={<Mail className="h-5 w-5" />}
              title={t('team.choiceMember')}
              hint={
                officeSeatsFull && seats
                  ? tUpgrade('maxUsers', { limit: seats.limit })
                  : t('team.choiceMemberHint')
              }
              locked={officeSeatsFull}
              onClick={() =>
                officeSeatsFull && seats
                  ? handleGated({ gated: { feature: 'maxUsers', limit: seats.limit } })
                  : choose('member')
              }
            />
            <ChoiceButton
              icon={<CalendarClock className="h-5 w-5" />}
              title={t('team.choiceStandalone')}
              hint={t('team.choiceStandaloneHint')}
              onClick={() => choose('standalone')}
            />
          </div>
        )}

        {step === 'details' && kind === 'technician' && (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void addTechnician()
            }}
            className="space-y-4"
          >
            <StepIntro title={t('team.techDetailsTitle')} blurb={t('team.techDetailsBlurb')} />
            <div className="space-y-2">
              <Label htmlFor="tech-name">{t('team.technicianName')}</Label>
              <Input
                id="tech-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t('team.technicianNamePlaceholder')}
                autoComplete="off"
                required
              />
            </div>
            {!dialCode && (
              <div className="space-y-2">
                <Label>{t('team.workshopCountry')}</Label>
                <CountryPicker value={region} onChange={setRegion} disabled={busy} />
                <p className="text-muted-foreground text-xs">
                  {/* Where the answer lives afterwards, so a desk operator who
                      picks the wrong one knows it is not permanent. */}
                  {t.rich('team.workshopCountryHint', {
                    link: (chunks) => (
                      <Link href="/settings/localization" className="underline underline-offset-2">
                        {chunks}
                      </Link>
                    ),
                  })}
                </p>
              </div>
            )}

            <div className="space-y-2">
              <Label htmlFor="tech-phone">{t('team.technicianPhone')}</Label>
              <Input
                id="tech-phone"
                type="tel"
                inputMode="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder={t('team.technicianPhonePlaceholder')}
                autoComplete="off"
                required
              />
              {preview ? (
                // Confirms the country code was applied the way they meant,
                // before it becomes the thing they sign in with.
                <p className="text-xs">
                  {t('team.phonePreview')}{' '}
                  <span className="font-medium tabular-nums">{preview}</span>
                </p>
              ) : null}
              <p className="text-muted-foreground text-xs">{t('team.addTechnicianNote')}</p>
            </div>

            {error && <p className="text-destructive text-sm">{error}</p>}

            <Footer
              backLabel={t('team.stepBack')}
              onBack={() => {
                setKind(null)
                setStep('who')
              }}
              submitLabel={t('team.addTechnicianSubmit')}
              busy={busy}
              disabled={!name.trim() || !phone.trim()}
            />
          </form>
        )}

        {step === 'details' && kind === 'standalone' && (
          <form onSubmit={addStandalone} className="space-y-4">
            <StepIntro
              title={t('team.standaloneDetailsTitle')}
              blurb={t('team.standaloneDetailsBlurb')}
            />
            <div className="space-y-2">
              <Label htmlFor="standalone-name">{t('team.technicianName')}</Label>
              <Input
                id="standalone-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t('team.technicianNamePlaceholder')}
                autoComplete="off"
                required
              />
            </div>

            <div className="space-y-2">
              <Label>{t('team.boardColour')}</Label>
              {/* How they read at a glance on the board, which is the only
                  place this person appears. */}
              <div className="flex flex-wrap gap-2">
                {BOARD_COLOURS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-label={c}
                    aria-pressed={color === c}
                    onClick={() => setColor(c)}
                    className="h-8 w-8 rounded-full border-2 transition-transform hover:scale-110"
                    style={{
                      backgroundColor: c,
                      borderColor: color === c ? 'currentColor' : 'transparent',
                    }}
                  />
                ))}
              </div>
            </div>

            {error && <p className="text-destructive text-sm">{error}</p>}

            <Footer
              backLabel={t('team.stepBack')}
              onBack={() => {
                setKind(null)
                setStep('who')
              }}
              submitLabel={t('team.addTechnicianSubmit')}
              busy={busy}
              disabled={!name.trim()}
            />
          </form>
        )}

        {step === 'details' && kind === 'member' && (
          // noValidate: the address is checked by isInviteEmail, which says
          // what is wrong in the workshop's language, instead of a browser
          // bubble that follows a looser rule than the server
          <form onSubmit={addMember} noValidate className="space-y-4">
            <StepIntro title={t('team.memberDetailsTitle')} blurb={t('team.memberDetailsBlurb')} />
            <div className="space-y-2">
              <Label htmlFor="member-email">{t('team.inviteByEmail')}</Label>
              <Input
                id="member-email"
                type="email"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value)
                  if (error) setError(null)
                }}
                aria-invalid={error === t('team.invalidInviteEmail') || undefined}
                aria-describedby={
                  error && error !== t('team.roleRequired') ? 'member-invite-error' : undefined
                }
                placeholder={t('team.inviteEmailPlaceholder')}
                autoComplete="off"
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="member-role">{t('team.role')}</Label>
              <Select
                value={roleValue}
                onValueChange={(value) => {
                  setRoleValue(value)
                  if (error) setError(null)
                }}
              >
                <SelectTrigger
                  id="member-role"
                  className="w-full"
                  aria-invalid={error === t('team.roleRequired') || undefined}
                  aria-describedby={
                    error === t('team.roleRequired') ? 'member-invite-error' : undefined
                  }
                >
                  <SelectValue placeholder={t('team.chooseRole')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="admin">{t('team.admin')}</SelectItem>
                  {deskRoles.map((r) => (
                    <SelectItem key={r.id} value={r.id}>
                      {r.name}
                    </SelectItem>
                  ))}
                  <SelectSeparator />
                  <SelectItem value="none">{t('team.noRole')}</SelectItem>
                </SelectContent>
              </Select>
              {/* A workshop with no roles has nothing to give this person
                  beyond Admin, and an invite that grants nothing is a person
                  who signs in and finds every screen refuses them. Offer the
                  standard desk role rather than sending them off to build one
                  before they can finish adding somebody. */}
              {deskRoles.length === 0 && (
                <div className="rounded-md border border-dashed p-3 text-xs">
                  <p className="text-muted-foreground">{t('team.noRolesYet')}</p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="mt-2"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true)
                      // A dropped connection throws instead of answering, so
                      // it is caught and reported the way a refusal is.
                      const result = await createDefaultRoles().catch(() => null)
                      setBusy(false)
                      if (result?.success) {
                        toast.success(t('team.defaultRolesCreated'))
                        onChanged?.()
                        router.refresh()
                      } else {
                        toast.error(result?.error || t('team.failedSaveRole'))
                      }
                    }}
                  >
                    {t('team.createDefaultRoles')}
                  </Button>
                </div>
              )}
              {/* Which of the two they should pick, in one line, without the
                  word "permissions". Someone who picks "No role" is told what
                  the invited person will meet, since that is the one choice
                  that leaves them waiting. */}
              <p className="text-muted-foreground text-xs">
                {roleValue === 'none' ? t('team.noRoleInviteWarning') : t('team.roleHint')}
              </p>
            </div>

            {/* Announced, and tied to the address field, because with the
                browser's own check turned off this is the only explanation
                of why Invite stopped */}
            {error && (
              <p id="member-invite-error" role="alert" className="text-destructive text-sm">
                {error}
                {error === t('team.inviteErrors.emailNotSetUp') && (
                  <>
                    {' '}
                    <Link
                      href={EMAIL_SETUP_HREF}
                      onClick={close}
                      className="font-medium underline underline-offset-2"
                    >
                      {t('team.setUpEmail')}
                    </Link>
                  </>
                )}
              </p>
            )}

            <Footer
              backLabel={t('team.stepBack')}
              onBack={() => {
                setKind(null)
                setStep('who')
              }}
              submitLabel={t('team.invite')}
              busy={busy}
              disabled={!email.trim()}
            />
          </form>
        )}

        {step === 'clash' && (
          <div className="space-y-4">
            <StepIntro
              title={t('team.clashTitle', { name: clash ?? '' })}
              blurb={t('team.clashBlurb')}
            />

            {error && <p className="text-destructive text-sm">{error}</p>}

            <div className="space-y-3">
              <ChoiceButton
                icon={<UserCheck className="h-5 w-5" />}
                title={t('team.clashSamePerson', { name: clash ?? '' })}
                hint={t('team.clashSamePersonHint')}
                onClick={() => void addTechnician('reuse')}
              />
              <ChoiceButton
                icon={<ArrowRightLeft className="h-5 w-5" />}
                title={t('team.clashTakeover', { name: name.trim() })}
                hint={t('team.clashTakeoverHint', { name: clash ?? '' })}
                onClick={() => void addTechnician('takeover')}
              />
            </div>

            <Button
              type="button"
              variant="outline"
              className="w-full"
              disabled={busy}
              onClick={() => {
                setClash(null)
                setStep('details')
              }}
            >
              <ArrowLeft className="mr-1 h-4 w-4" />
              {t('team.clashDifferentNumber')}
            </Button>
          </div>
        )}

        {step === 'handoff' && (
          <>
            <StepIntro title={t('team.techHandoffTitle')} blurb={t('team.techHandoffBlurb')} />
            <SetupCodeHandoff
              issued={issued}
              error={error}
              workshopUrl={workshopUrl}
              memberName={created?.name ?? ''}
            />
            <Button className="w-full" onClick={() => setStep('done')} disabled={!issued}>
              {t('team.stepHandoffDone')}
            </Button>
          </>
        )}

        {step === 'done' && (
          <div className="space-y-4 py-2 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-primary/15">
              <Check className="h-6 w-6 text-primary" />
            </div>
            <div className="space-y-1">
              <p className="font-medium">
                {kind === 'standalone'
                  ? t('team.stepStandaloneTitle', { name: created?.name ?? '' })
                  : kind === 'technician'
                    ? t(scanned ? 'team.stepScannedTitle' : 'team.stepDoneTitle', {
                        name: created?.name ?? '',
                      })
                    : t('team.stepInvitedTitle', { email })}
              </p>
              <p className="text-muted-foreground text-sm">
                {kind === 'standalone'
                  ? t('team.stepStandaloneBody')
                  : kind === 'technician'
                    ? t('team.stepDoneBody')
                    : t(mailNotSent ? 'team.stepInvitedNoMail' : 'team.stepInvitedBody')}
              </p>
            </div>
            <div className="flex gap-2">
              <Button variant="outline" className="flex-1" onClick={reset}>
                {t('team.stepDoneAnother')}
              </Button>
              <Button className="flex-1" onClick={close}>
                {t('team.setupAppDone')}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

/** What this step is, and why it exists, before anything asks for input. */
function StepIntro({ title, blurb }: { title: string; blurb: string }) {
  return (
    <div className="space-y-1">
      <p className="font-medium text-sm">{title}</p>
      <p className="text-muted-foreground text-xs">{blurb}</p>
    </div>
  )
}

/** One of the two answers to "who are you adding". Big, because it is the
 * only decision on the screen and the rest of the flow depends on it. */
function ChoiceButton({
  icon,
  title,
  hint,
  onClick,
  locked = false,
}: {
  icon: React.ReactNode
  title: string
  hint: string
  onClick: () => void
  /** The plan has no room for this answer: marked, and the click offers the upgrade. */
  locked?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-locked={locked || undefined}
      className="flex w-full items-start gap-3 rounded-lg border p-4 text-left transition-colors hover:border-primary/50 hover:bg-accent"
    >
      <span className="mt-0.5 text-primary">{icon}</span>
      <span className="flex-1 space-y-0.5">
        <span className="block font-medium text-sm">{title}</span>
        <span className="block text-muted-foreground text-xs">{hint}</span>
      </span>
      {locked && <Zap className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />}
    </button>
  )
}

function Footer({
  backLabel,
  onBack,
  submitLabel,
  busy,
  disabled,
}: {
  backLabel: string
  onBack: () => void
  submitLabel: string
  busy: boolean
  disabled: boolean
}) {
  return (
    <div className="flex gap-2">
      <Button type="button" variant="outline" onClick={onBack} disabled={busy}>
        <ArrowLeft className="mr-1 h-4 w-4" />
        {backLabel}
      </Button>
      <Button type="submit" className="flex-1" disabled={busy || disabled}>
        {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
        {submitLabel}
      </Button>
    </div>
  )
}
