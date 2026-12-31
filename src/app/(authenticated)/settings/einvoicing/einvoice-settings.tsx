'use client'

import { useMemo, useState } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useLocale, useTranslations } from 'next-intl'
import { toast } from 'sonner'
import { AlertCircle, CircleCheck, FileCode2, Loader2, Plug, Save } from 'lucide-react'
import { AppCard } from '@/components/app-card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { CountryPicker } from '@/features/team/Components/CountryPicker'
import { setSettings } from '@/features/settings/Actions/settingsActions'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'
import {
  findBankAccount,
  formatPeppolId,
  PEPPOL_COUNTRIES,
  peppolIdFor,
  sellerVatNumber,
} from '@/features/einvoice/Lib/identifiers'
import { readEInvoiceSetup, setupProblems } from '@/features/einvoice/Lib/setup'
import { ReadOnlyBanner, ReadOnlyWrapper, SaveButton } from '../read-only-guard'
import { useUnsavedSettings } from '../unsaved-settings'

/**
 * Everything an e-invoice needs to know about the workshop, in one place.
 * The organisation number and the bank account are the same settings the
 * Company and Payment pages edit, so there is one of each; here they are
 * checked by the rules an e-invoice is held to.
 */
export function EInvoiceSettings({
  settings,
  accessPoint,
}: {
  settings: Record<string, string>
  accessPoint: { id: string; name: string; logo: string } | null
}) {
  const t = useTranslations('einvoice.settings')
  const tp = useTranslations('einvoice.problems')
  const locale = useLocale()
  const router = useRouter()
  const initial = useMemo(() => readEInvoiceSetup(settings), [settings])

  const [enabled, setEnabled] = useState(initial.enabled)
  const [country, setCountry] = useState(initial.countryCode ?? '')
  const [orgNumber, setOrgNumber] = useState(initial.orgNumber ?? '')
  const [vatNumber, setVatNumber] = useState(initial.vatNumber ?? '')
  const [foretaksregisteret, setForetaksregisteret] = useState(initial.foretaksregisteret)
  const [untaxed, setUntaxed] = useState<string>(initial.untaxedCategory ?? '')
  const [bankAccount, setBankAccount] = useState(initial.bankAccount ?? '')
  const [prefix, setPrefix] = useState(initial.creditNotePrefix)
  const [saving, setSaving] = useState(false)

  const countryName = useMemo(() => {
    try {
      return new Intl.DisplayNames([locale], { type: 'region' }).of(country) ?? country
    } catch {
      return country
    }
  }, [locale, country])

  const supported = PEPPOL_COUNTRIES.includes(country)
  const peppolId = supported ? peppolIdFor(country, orgNumber) : null
  const norway = country === 'NO'
  const derivedVat = norway ? sellerVatNumber('NO', orgNumber) : null
  const bank = country ? findBankAccount(bankAccount, country) : null

  const problems = setupProblems({
    ...initial,
    enabled,
    countryCode: country || null,
    orgNumber,
    vatNumber,
    foretaksregisteret,
    untaxedCategory: untaxed === 'E' || untaxed === 'Z' ? untaxed : null,
    bankAccount,
  })

  const markSaved = useUnsavedSettings(
    [enabled, country, orgNumber, vatNumber, foretaksregisteret, untaxed, bankAccount, prefix],
    saving
  )

  const handleSave = async () => {
    setSaving(true)
    const result = await setSettings({
      [SETTING_KEYS.EINVOICE_ENABLED]: String(enabled),
      [SETTING_KEYS.WORKSHOP_COUNTRY_CODE]: country,
      [SETTING_KEYS.INVOICE_ORG_NUMBER]: orgNumber.trim(),
      [SETTING_KEYS.EINVOICE_VAT_NUMBER]: vatNumber.trim(),
      [SETTING_KEYS.EINVOICE_FORETAKSREGISTERET]: String(norway && foretaksregisteret),
      [SETTING_KEYS.EINVOICE_UNTAXED_CATEGORY]: untaxed,
      [SETTING_KEYS.INVOICE_BANK_ACCOUNT]: bankAccount,
      [SETTING_KEYS.EINVOICE_CREDIT_NOTE_PREFIX]: prefix.trim() || 'CN-',
    })
    setSaving(false)
    if (!result.success) {
      toast.error(result.error)
      return
    }
    markSaved()
    router.refresh()
    toast.success(t('saved'))
  }

  return (
    <div className="space-y-6">
      <ReadOnlyBanner />
      <ReadOnlyWrapper>
        <AppCard
          id="einvoice-details"
          icon={FileCode2}
          title={t('cardTitle')}
          contentClassName="space-y-6"
        >
          <p className="text-sm text-muted-foreground">{t('description')}</p>

          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1">
              <Label htmlFor="einvoice-enabled">{t('enabled')}</Label>
              <p className="text-xs text-muted-foreground">{t('enabledHelp')}</p>
            </div>
            <Switch id="einvoice-enabled" checked={enabled} onCheckedChange={setEnabled} />
          </div>

          {enabled && problems.length > 0 && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
              <p className="flex items-center gap-2 text-sm font-medium">
                <AlertCircle className="h-4 w-4 text-amber-600" />
                {t('missingTitle')}
              </p>
              <ul className="mt-1.5 list-disc space-y-0.5 pl-10 text-sm text-muted-foreground">
                {problems.map((p) => (
                  <li key={p}>{tp(p)}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label>{t('country')}</Label>
              <CountryPicker value={country} onChange={setCountry} showDialCode={false} />
              <p className="text-xs text-muted-foreground">
                {country && !supported
                  ? t('countryUnsupported', { country: countryName })
                  : t('countryHelp')}
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="einvoice-org-number">{t('orgNumber')}</Label>
              <Input
                id="einvoice-org-number"
                inputMode="numeric"
                value={orgNumber}
                onChange={(e) => setOrgNumber(e.target.value)}
                aria-invalid={Boolean(supported && orgNumber.trim() && !peppolId)}
              />
              {peppolId ? (
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <CircleCheck className="h-3.5 w-3.5 text-emerald-600" />
                  {t('orgNumberValid', { peppolId: formatPeppolId(peppolId) })}
                </p>
              ) : supported && orgNumber.trim() ? (
                <p className="text-xs text-destructive">
                  {t('orgNumberInvalid', { country: countryName })}
                </p>
              ) : (
                <p className="text-xs text-muted-foreground">{t('orgNumberShared')}</p>
              )}
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor={norway ? undefined : 'einvoice-vat'}>{t('vatNumber')}</Label>
            {!initial.vatRegistered ? (
              <p className="text-sm text-muted-foreground">{t('vatNotRegistered')}</p>
            ) : norway ? (
              <>
                <p
                  id="einvoice-vat"
                  className="w-fit rounded-md border border-dashed px-3 py-1.5 font-mono text-sm"
                >
                  {derivedVat ?? '…'}
                </p>
                <p className="text-xs text-muted-foreground">{t('vatNumberDerived')}</p>
              </>
            ) : (
              <>
                <Input
                  id="einvoice-vat"
                  value={vatNumber}
                  onChange={(e) => setVatNumber(e.target.value)}
                  placeholder={`${country || 'BE'}0123456749`}
                />
                <p className="text-xs text-muted-foreground">
                  {t('vatNumberTyped', { example: `${country || 'BE'}0123456749` })}
                </p>
              </>
            )}
          </div>

          {norway && (
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <Label htmlFor="einvoice-foretaksregisteret">{t('foretaksregisteret')}</Label>
                <p className="text-xs text-muted-foreground">{t('foretaksregisteretHelp')}</p>
              </div>
              <Switch
                id="einvoice-foretaksregisteret"
                checked={foretaksregisteret}
                onCheckedChange={setForetaksregisteret}
              />
            </div>
          )}

          {initial.vatRegistered && (
            <div className="space-y-2">
              <Label htmlFor="einvoice-untaxed">{t('untaxedCategory')}</Label>
              <Select value={untaxed} onValueChange={setUntaxed}>
                <SelectTrigger id="einvoice-untaxed" className="w-full sm:w-80">
                  {/* The label is drawn here, not looked up from the items, so the page
                      arrives with it filled in rather than after the browser takes over. */}
                  <SelectValue placeholder={t('untaxedPlaceholder')}>
                    {untaxed === 'E'
                      ? t('untaxedExempt')
                      : untaxed === 'Z'
                        ? t('untaxedZero')
                        : undefined}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="E">{t('untaxedExempt')}</SelectItem>
                  <SelectItem value="Z">{t('untaxedZero')}</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {untaxed === 'E'
                  ? `${t('untaxedExemptHelp')} `
                  : untaxed === 'Z'
                    ? `${t('untaxedZeroHelp')} `
                    : ''}
                {t('untaxedCategoryHelp')}
              </p>
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="einvoice-bank">{t('bankAccount')}</Label>
            <Textarea
              id="einvoice-bank"
              rows={2}
              value={bankAccount}
              onChange={(e) => setBankAccount(e.target.value)}
            />
            {bank ? (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <CircleCheck className="h-3.5 w-3.5 text-emerald-600" />
                {bank.bic && bank.account.kind === 'iban'
                  ? t('bankAccountFoundBic', { account: bank.account.id, bic: bank.bic })
                  : t('bankAccountFound', { account: bank.account.id })}
              </p>
            ) : bankAccount.trim() ? (
              <p className="text-xs text-destructive">{t('bankAccountMissing')}</p>
            ) : (
              <p className="text-xs text-muted-foreground">{t('bankAccountHelp')}</p>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="einvoice-prefix">{t('creditNotePrefix')}</Label>
            <Input
              id="einvoice-prefix"
              className="w-40"
              value={prefix}
              maxLength={12}
              onChange={(e) => setPrefix(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              {t('creditNotePrefixHelp', { example: `${prefix.trim() || 'CN-'}1001` })}
            </p>
          </div>
        </AppCard>

        <AppCard
          id="einvoice-sending"
          icon={Plug}
          title={t('sendingTitle')}
          contentClassName="space-y-3"
        >
          {accessPoint ? (
            <div className="flex items-center gap-3">
              <Image src={accessPoint.logo} alt="" width={32} height={32} className="rounded-md" />
              <p className="flex-1 font-medium">{accessPoint.name}</p>
              <Badge variant="secondary">{t('connected')}</Badge>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t('notConnected')}</p>
          )}
          <p className="text-sm text-muted-foreground">
            {t('sendingHelp')}{' '}
            <Link
              href={
                accessPoint
                  ? `/settings/integrations/${accessPoint.id}`
                  : '/settings/integrations?category=accounting'
              }
              className="font-medium text-primary hover:underline"
            >
              {accessPoint ? t('manage') : t('connect')}
            </Link>
          </p>
        </AppCard>
      </ReadOnlyWrapper>

      <SaveButton>
        <Separator />
        <Button data-save-shortcut onClick={handleSave} disabled={saving}>
          {saving ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <Save className="mr-2 h-4 w-4" />
          )}
          {t('save')}
        </Button>
      </SaveButton>
    </div>
  )
}
