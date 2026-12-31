'use client'

import { AppCard } from '@/components/app-card'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useLocale, useTranslations } from 'next-intl'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { toast } from 'sonner'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'
import { normalizeCountryCode } from '@/lib/portal-phone'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { SearchableSelect } from '@/components/ui/searchable-select'
import { Switch } from '@/components/ui/switch'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  Command,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
} from '@/components/ui/command'
import { Calendar, Check, ChevronDown, Clock, Coins, Globe, Loader2, Save } from 'lucide-react'
import { cn } from '@/lib/utils'
import { formatCurrency, formatDate, formatDateTime, DEFAULT_DATE_FORMAT } from '@/lib/format'
import {
  SELECTABLE_CURRENCIES,
  currencyName,
  currencySearchScore,
  resolveCurrencyFormat,
  resolveCurrencySettings,
} from '@/lib/currencies'
import { setLocale } from '@/i18n/actions'
import { locales, localeNames, localeSearchWords } from '@/i18n/config'
import { ReadOnlyBanner, SaveButton, ReadOnlyWrapper } from '../read-only-guard'
import { useSettingsPermission } from '../settings-permission-context'
import { useSaveSettings } from '../use-save-settings'
import { useUnsavedSettings } from '../unsaved-settings'

const DATE_FORMAT_OPTIONS = [
  { value: 'MMM d, yyyy', label: 'MMM D, YYYY', example: 'Feb 15, 2026' },
  { value: 'dd/MM/yyyy', label: 'DD/MM/YYYY', example: '15/02/2026' },
  { value: 'dd.MM.yyyy', label: 'DD.MM.YYYY', example: '15.02.2026' },
  { value: 'MM/dd/yyyy', label: 'MM/DD/YYYY', example: '02/15/2026' },
  { value: 'yyyy-MM-dd', label: 'YYYY-MM-DD', example: '2026-02-15' },
  { value: 'd. MMM yyyy', label: 'D. MMM YYYY', example: '15. Feb 2026' },
  { value: 'd MMMM yyyy', label: 'D MMMM YYYY', example: '15 February 2026' },
]

const TIMEZONE_OPTIONS = [
  'UTC',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'America/Anchorage',
  'Pacific/Honolulu',
  'America/Toronto',
  'America/Vancouver',
  'America/Mexico_City',
  'America/Sao_Paulo',
  'America/Argentina/Buenos_Aires',
  'Europe/London',
  'Europe/Paris',
  'Europe/Berlin',
  'Europe/Madrid',
  'Europe/Rome',
  'Europe/Amsterdam',
  'Europe/Brussels',
  'Europe/Zurich',
  'Europe/Vienna',
  'Europe/Stockholm',
  'Europe/Oslo',
  'Europe/Copenhagen',
  'Europe/Helsinki',
  'Europe/Warsaw',
  'Europe/Prague',
  'Europe/Budapest',
  'Europe/Bucharest',
  'Europe/Athens',
  'Europe/Istanbul',
  'Europe/Moscow',
  'Asia/Dubai',
  'Asia/Kolkata',
  'Asia/Bangkok',
  'Asia/Singapore',
  'Asia/Hong_Kong',
  'Asia/Shanghai',
  'Asia/Tokyo',
  'Asia/Seoul',
  'Australia/Sydney',
  'Australia/Melbourne',
  'Australia/Perth',
  'Pacific/Auckland',
  'Africa/Johannesburg',
  'Africa/Cairo',
  'Africa/Lagos',
]

/** The select's value for printing documents in one language. */
const NO_SECOND_LOCALE = 'none'

export function LocalizationSettings({ settings }: { settings: Record<string, string> }) {
  const router = useRouter()
  const t = useTranslations('settings')
  const currentLocale = useLocale()
  // Shows the workshop's saved language rather than the viewer's own. The
  // sidebar switcher changes only the viewer's, so showing that here made a
  // workshop still saved as another language look already switched.
  const savedWorkshopLocale = settings[SETTING_KEYS.WORKSHOP_LOCALE]
  const workshopLocale = (locales as readonly string[]).includes(savedWorkshopLocale)
    ? savedWorkshopLocale
    : currentLocale
  const saveSettings = useSaveSettings()
  // The three language choices save as they are changed. For someone who may
  // only look they flipped, saved nothing and were back after a reload.
  const { canEdit } = useSettingsPermission()
  const [saving, setSaving] = useState(false)
  const [currencyOpen, setCurrencyOpen] = useState(false)
  const [timezoneOpen, setTimezoneOpen] = useState(false)

  // Currency
  const stored = resolveCurrencySettings(settings)
  const [currencyCode, setCurrencyCode] = useState(stored.currencyCode)
  const [currencyFormat, setCurrencyFormat] = useState(stored.currencyFormat)

  // Date & Time
  const [dateFormat, setDateFormat] = useState(
    settings[SETTING_KEYS.DATE_FORMAT] || DEFAULT_DATE_FORMAT
  )
  const [timeFormat, setTimeFormat] = useState(settings[SETTING_KEYS.TIME_FORMAT] || '12h')
  const [timezone, setTimezone] = useState(settings[SETTING_KEYS.TIMEZONE] || '')
  const [weekStartDay, setWeekStartDay] = useState(
    settings[SETTING_KEYS.WORKBOARD_WEEK_START_DAY] || '1'
  )

  const [forceCustomerLocale, setForceCustomerLocale] = useState(
    settings[SETTING_KEYS.FORCE_CUSTOMER_LOCALE] === 'true'
  )
  const [documentSecondLocale, setDocumentSecondLocale] = useState(
    settings[SETTING_KEYS.DOCUMENT_SECOND_LOCALE] || ''
  )

  // Default country code (E.164 prefix like "+47") used when normalizing
  // customer phone numbers in the portal SMS sign-in flow.
  const [defaultCountryCode, setDefaultCountryCode] = useState(
    settings[SETTING_KEYS.WORKSHOP_DEFAULT_COUNTRY_CODE] || ''
  )

  // The setting is invalid when the user has typed something but it can't
  // be normalized into a real country code (covers junk like "0", "00",
  // "abc", "12345", etc.). Empty string is allowed (means "no default").
  const trimmedCountryCode = defaultCountryCode.trim()
  const countryCodeInvalid =
    trimmedCountryCode !== '' && normalizeCountryCode(trimmedCountryCode) === null

  const handleCountryCodeBlur = () => {
    // Normalize on blur so the user sees the canonical "+47" form right
    // after typing things like "0047" or "47".
    const normalized = normalizeCountryCode(defaultCountryCode)
    if (normalized) setDefaultCountryCode(normalized)
  }

  // Theme (localStorage) and new Date() (runtime TZ) are client-only;
  // defer rendering until after hydration to avoid SSR/client mismatches.
  const [mounted, setMounted] = useState(false)
  useEffect(() => {
    setMounted(true)
  }, [])

  const markSaved = useUnsavedSettings(
    [
      currencyCode,
      currencyFormat,
      dateFormat,
      timeFormat,
      timezone,
      weekStartDay,
      normalizeCountryCode(trimmedCountryCode) ?? trimmedCountryCode,
    ],
    saving
  )

  const handleSave = async () => {
    // Guard against invalid country codes — don't persist garbage that
    // would silently break the portal SMS flow.
    const normalizedCountryCode = trimmedCountryCode ? normalizeCountryCode(trimmedCountryCode) : ''
    if (trimmedCountryCode && normalizedCountryCode === null) {
      toast.error(t('localization.defaultCountryCodeInvalid'))
      return
    }

    setSaving(true)
    const saved = await saveSettings({
      [SETTING_KEYS.CURRENCY_CODE]: currencyCode,
      [SETTING_KEYS.CURRENCY_FORMAT]: currencyFormat,
      [SETTING_KEYS.DATE_FORMAT]: dateFormat,
      [SETTING_KEYS.TIME_FORMAT]: timeFormat,
      [SETTING_KEYS.TIMEZONE]: timezone,
      // What the browser resolved, so the server can follow "automatic".
      [SETTING_KEYS.TIMEZONE_DETECTED]: Intl.DateTimeFormat().resolvedOptions().timeZone,
      [SETTING_KEYS.WORKBOARD_WEEK_START_DAY]: weekStartDay,
      [SETTING_KEYS.WORKSHOP_DEFAULT_COUNTRY_CODE]: normalizedCountryCode ?? '',
    })
    setSaving(false)
    if (!saved) return
    markSaved()
    // Reflect the normalized form back in the input.
    if (normalizedCountryCode) setDefaultCountryCode(normalizedCountryCode)
    router.refresh()
    toast.success(t('localization.saved'))
  }

  const handleLanguageChange = async (value: string) => {
    if (!(await saveSettings({ [SETTING_KEYS.WORKSHOP_LOCALE]: value }))) return
    await setLocale(value)
    router.refresh()
  }

  const handleForceCustomerLocaleChange = async (value: boolean) => {
    setForceCustomerLocale(value)
    // Writes the language this page shows, so force mode always has a target
    // on installs where workshop.locale was never written, without replacing a
    // saved workshop language with whatever the admin happens to be browsing in.
    const saved = await saveSettings({
      [SETTING_KEYS.FORCE_CUSTOMER_LOCALE]: String(value),
      [SETTING_KEYS.WORKSHOP_LOCALE]: workshopLocale,
    })
    if (!saved) {
      setForceCustomerLocale(!value)
      return
    }
    router.refresh()
  }

  const handleDocumentSecondLocaleChange = async (value: string) => {
    const next = value === NO_SECOND_LOCALE ? '' : value
    const previous = documentSecondLocale
    setDocumentSecondLocale(next)
    if (!(await saveSettings({ [SETTING_KEYS.DOCUMENT_SECOND_LOCALE]: next }))) {
      setDocumentSecondLocale(previous)
      return
    }
    router.refresh()
  }

  return (
    <div className="space-y-6">
      <ReadOnlyBanner />

      {/* Language */}
      <AppCard
        id="localization-language"
        icon={Globe}
        title={t('localization.languageTitle')}
        contentClassName="space-y-4"
      >
        <p className="text-sm text-muted-foreground">{t('localization.languageDescription')}</p>
        <div id="localization-workshop-language" className="space-y-2">
          <Label>{t('localization.language')}</Label>
          <SearchableSelect
            value={workshopLocale}
            onValueChange={handleLanguageChange}
            disabled={!canEdit}
            className="w-64"
            aria-label={t('localization.language')}
            options={locales.map((loc) => ({
              value: loc,
              label: localeNames[loc],
              keywords: localeSearchWords(loc, currentLocale),
            }))}
          />
        </div>

        <Separator />

        <div id="localization-force-customer-locale" className="flex items-center justify-between">
          <div className="pr-4">
            <Label htmlFor="forceCustomerLocale">{t('localization.forceCustomerLocale')}</Label>
            <p className="text-xs text-muted-foreground">
              {t('localization.forceCustomerLocaleHint')}
            </p>
          </div>
          <Switch
            id="forceCustomerLocale"
            checked={forceCustomerLocale}
            onCheckedChange={handleForceCustomerLocaleChange}
            disabled={!canEdit}
          />
        </div>

        <Separator />

        <div id="localization-document-second-locale" className="space-y-2">
          <Label>{t('localization.documentSecondLocale')}</Label>
          <p className="text-xs text-muted-foreground">
            {t('localization.documentSecondLocaleHint')}
          </p>
          <SearchableSelect
            value={documentSecondLocale || NO_SECOND_LOCALE}
            onValueChange={handleDocumentSecondLocaleChange}
            disabled={!canEdit}
            className="w-64"
            aria-label={t('localization.documentSecondLocale')}
            options={[
              { value: NO_SECOND_LOCALE, label: t('localization.documentSecondLocaleNone') },
              ...locales
                .filter((loc) => loc !== workshopLocale)
                .map((loc) => ({
                  value: loc,
                  label: localeNames[loc],
                  keywords: localeSearchWords(loc, currentLocale),
                })),
            ]}
          />
        </div>

        <Separator />

        <ReadOnlyWrapper>
          <div className="space-y-2">
            <Label htmlFor="default-country-code">{t('localization.defaultCountryCode')}</Label>
            <Input
              id="default-country-code"
              value={defaultCountryCode}
              onChange={(e) => setDefaultCountryCode(e.target.value)}
              onBlur={handleCountryCodeBlur}
              placeholder="+47"
              inputMode="tel"
              aria-invalid={countryCodeInvalid || undefined}
              className={cn(
                'w-32 font-mono',
                countryCodeInvalid && 'border-destructive focus-visible:ring-destructive'
              )}
            />
            {countryCodeInvalid ? (
              <p className="text-xs text-destructive">
                {t('localization.defaultCountryCodeInvalid')}
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">
                {t('localization.defaultCountryCodeHint')}
              </p>
            )}
          </div>
        </ReadOnlyWrapper>
      </AppCard>

      {/* Currency */}
      <AppCard
        id="localization-currency"
        icon={Coins}
        title={t('currency.title')}
        contentClassName="space-y-6"
      >
        <p className="text-sm text-muted-foreground">{t('currency.description')}</p>

        <ReadOnlyWrapper>
          <div className="space-y-6">
            <div id="localization-currency-code" className="space-y-2">
              <Label htmlFor="currencyCode">{t('currency.currencyLabel')}</Label>
              <Popover open={currencyOpen} onOpenChange={setCurrencyOpen}>
                <PopoverTrigger asChild>
                  <Button
                    id="currencyCode"
                    variant="outline"
                    role="combobox"
                    aria-expanded={currencyOpen}
                    className="w-64 justify-between font-normal"
                  >
                    <span className="truncate">
                      {currencyCode} &mdash; {currencyName(currencyCode, currentLocale)}
                    </span>
                    <ChevronDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-64 p-0" align="start">
                  <Command filter={currencySearchScore}>
                    <CommandInput placeholder={t('currency.searchCurrency')} />
                    <CommandList>
                      <CommandEmpty>{t('currency.noCurrencyFound')}</CommandEmpty>
                      <CommandGroup>
                        {SELECTABLE_CURRENCIES.map((c) => (
                          <CommandItem
                            key={c.code}
                            value={`${c.code} ${currencyName(c.code, currentLocale)}`}
                            onSelect={() => {
                              setCurrencyCode(c.code)
                              setCurrencyOpen(false)
                            }}
                          >
                            <Check
                              className={cn(
                                'mr-2 h-4 w-4',
                                currencyCode === c.code ? 'opacity-100' : 'opacity-0'
                              )}
                            />
                            {c.code} &mdash; {currencyName(c.code, currentLocale)}
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
            </div>

            <div id="localization-currency-format" className="space-y-2">
              <Label htmlFor="currencyFormat">{t('currency.formatTitle')}</Label>
              <Select
                value={currencyFormat}
                onValueChange={(v) => setCurrencyFormat(resolveCurrencyFormat(v))}
              >
                <SelectTrigger id="currencyFormat" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="symbol" suppressHydrationWarning>
                    {mounted
                      ? t('currency.formatSymbolLabel', {
                          value: formatCurrency(1000, currencyCode, 'symbol'),
                        })
                      : t('currency.formatSymbolName')}
                  </SelectItem>
                  <SelectItem value="code" suppressHydrationWarning>
                    {mounted
                      ? t('currency.formatCodeLabel', {
                          value: formatCurrency(1000, currencyCode, 'code'),
                        })
                      : t('currency.formatCodeName')}
                  </SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground" suppressHydrationWarning>
                {mounted
                  ? t('currency.previewLabel', {
                      value: formatCurrency(1234.56, currencyCode, currencyFormat),
                    })
                  : ' '}
              </p>
            </div>
          </div>
        </ReadOnlyWrapper>
      </AppCard>

      {/* Date & Time */}
      <AppCard
        id="localization-date-time"
        icon={Calendar}
        title={t('appearance.dateTimeTitle')}
        contentClassName="space-y-6"
      >
        <p className="text-sm text-muted-foreground">{t('appearance.dateTimeDescription')}</p>

        <ReadOnlyWrapper>
          <div className="space-y-6">
            <div className="space-y-2">
              <Label htmlFor="date-format">{t('appearance.dateFormat')}</Label>
              <Select value={dateFormat} onValueChange={setDateFormat}>
                <SelectTrigger id="date-format" className="w-64">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {DATE_FORMAT_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label} ({opt.example})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="time-format">{t('appearance.timeFormat')}</Label>
              <Select value={timeFormat} onValueChange={setTimeFormat}>
                <SelectTrigger id="time-format" className="w-48">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="12h">{t('appearance.time12h')}</SelectItem>
                  <SelectItem value="24h">{t('appearance.time24h')}</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="week-start-day">{t('workshop.weekStartDay')}</Label>
              <Select value={weekStartDay} onValueChange={setWeekStartDay}>
                <SelectTrigger id="week-start-day" className="w-48">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {[0, 1, 2, 3, 4, 5, 6].map((d) => (
                    <SelectItem key={d} value={String(d)}>
                      {t(`workshop.weekDays.${d}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              {/* Named, so the control announces itself as the timezone and not
                  as whatever zone it currently holds. */}
              <Label htmlFor="timezone">{t('appearance.timezone')}</Label>
              <Popover open={timezoneOpen} onOpenChange={setTimezoneOpen}>
                <PopoverTrigger asChild>
                  <Button
                    id="timezone"
                    variant="outline"
                    role="combobox"
                    aria-expanded={timezoneOpen}
                    className="w-72 justify-between font-normal"
                  >
                    {timezone ? timezone.replace(/_/g, ' ') : t('appearance.timezoneAuto')}
                    <ChevronDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-72 p-0" align="start">
                  <Command>
                    <CommandInput placeholder={t('appearance.searchTimezone')} />
                    <CommandList>
                      <CommandEmpty>{t('appearance.noTimezoneFound')}</CommandEmpty>
                      <CommandGroup>
                        <CommandItem
                          value={t('appearance.timezoneAuto')}
                          onSelect={() => {
                            setTimezone('')
                            setTimezoneOpen(false)
                          }}
                        >
                          <Check
                            className={cn('mr-2 h-4 w-4', !timezone ? 'opacity-100' : 'opacity-0')}
                          />
                          {t('appearance.timezoneAuto')}
                        </CommandItem>
                        {TIMEZONE_OPTIONS.map((tz) => (
                          <CommandItem
                            key={tz}
                            value={tz.replace(/_/g, ' ')}
                            onSelect={() => {
                              setTimezone(tz)
                              setTimezoneOpen(false)
                            }}
                          >
                            <Check
                              className={cn(
                                'mr-2 h-4 w-4',
                                timezone === tz ? 'opacity-100' : 'opacity-0'
                              )}
                            />
                            {tz.replace(/_/g, ' ')}
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
              <p className="text-xs text-muted-foreground">{t('appearance.timezoneHint')}</p>
            </div>

            <div className="rounded-lg border p-3 text-sm text-muted-foreground">
              <div className="flex items-center gap-2 mb-1">
                <Clock className="h-3.5 w-3.5" />
                <span className="font-medium text-foreground">{t('appearance.previewLabel')}</span>
              </div>
              <p>
                {t('appearance.dateLabel')}:{' '}
                <span className="font-medium text-foreground">
                  {mounted ? formatDate(new Date(), dateFormat, timezone || undefined) : ''}
                </span>
              </p>
              <p>
                {t('appearance.dateTimeLabel')}:{' '}
                <span className="font-medium text-foreground">
                  {mounted
                    ? formatDateTime(
                        new Date(),
                        dateFormat,
                        timeFormat as '12h' | '24h',
                        timezone || undefined
                      )
                    : ''}
                </span>
              </p>
            </div>
          </div>
        </ReadOnlyWrapper>
      </AppCard>

      {/* Save */}
      <SaveButton>
        <div className="flex items-center gap-3">
          <Button data-save-shortcut onClick={handleSave} disabled={saving}>
            {saving ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <Save className="mr-2 h-4 w-4" />
            )}
            {t('localization.saveSettings')}
          </Button>
        </div>
      </SaveButton>
    </div>
  )
}
