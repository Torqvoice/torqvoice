'use client'

import { connectorName } from '@/features/integrations/Lib/display-name'
import { useCallback, useMemo, useState } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { useSearchParams } from 'next/navigation'
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Clock,
  Cloud,
  Lightbulb,
  Plug,
  Search,
  Settings2,
  Sparkles,
} from 'lucide-react'
import { AppCard } from '@/components/app-card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { CatalogEntry } from '@/features/integrations/Actions/integrationActions'
import type { IntegrationCategory } from '@/features/integrations/Lib/types'
import { openSupport } from '@/features/support/Lib/supportVisibility'

const DOCS_URL = 'https://torqvoice.com/docs/integrations'

const CATEGORY_ORDER: IntegrationCategory[] = [
  'ai',
  'calendar',
  'conferencing',
  'accounting',
  'messaging',
  'payments',
  'automation',
  'storage',
  'registry',
  'repair',
  'other',
]

/** Lower case and without accents, so "intégrations" is found by "integr". */
function normalize(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
}

/**
 * Two cards: what the workshop has set up, then what it could add. The
 * first is a plain list, since a connected service is something to check on
 * rather than shop for; the second is the browsable grid with categories,
 * and the one the search box narrows. Searching is shopping: the list of
 * what this workshop already runs stays whole while you look for something
 * to add to it.
 */
export function IntegrationsCatalog({
  entries,
  canSuggest,
  includedAi = false,
}: {
  entries: CatalogEntry[]
  /** Whether the support widget is there to receive a suggestion. */
  canSuggest: boolean
  /** Whether the plan's own AI is what this workshop runs on until it connects one. */
  includedAi?: boolean
}) {
  const t = useTranslations('integrations')
  const tSettings = useTranslations('settings')
  // A link can open the catalog on one category, such as the backup
  // destinations from Settings, Data.
  const wanted = useSearchParams()?.get('category')
  const [category, setCategory] = useState<IntegrationCategory | 'all'>(
    wanted && CATEGORY_ORDER.includes(wanted as IntegrationCategory)
      ? (wanted as IntegrationCategory)
      : 'all'
  )
  const [query, setQuery] = useState('')

  /**
   * Everything a card shows, in the reader's own language: the vendor name,
   * what it does, its category and its capability badges. Searching the
   * translated text is what lets "kalender" find Google Calendar.
   */
  const haystacks = useMemo(() => {
    const index = new Map<string, string>()
    for (const e of entries) {
      const m = e.manifest
      index.set(
        m.id,
        normalize(
          [
            connectorName(t, m),
            m.id,
            t(`connectors.${m.id}.description`),
            t(`categories.${m.category}`),
            ...(m.also ?? []).map((c) => t(`categories.${c}`)),
            ...m.capabilities.map((cap) => t(`capabilities.${cap}`)),
          ].join(' ')
        )
      )
    }
    return index
  }, [entries, t])

  const needle = normalize(query)
  const matches = useCallback(
    (entry: CatalogEntry) =>
      !needle || (haystacks.get(entry.manifest.id)?.includes(needle) ?? false),
    [haystacks, needle]
  )

  const connected = useMemo(
    () => entries.filter((e) => e.status && e.status !== 'disconnected'),
    [entries]
  )
  const available = useMemo(
    () => entries.filter((e) => !e.status || e.status === 'disconnected'),
    [entries]
  )

  const categories = useMemo(() => {
    const present = new Set<IntegrationCategory>()
    for (const e of available) {
      present.add(e.manifest.category)
      for (const c of e.manifest.also ?? []) present.add(c)
    }
    return CATEGORY_ORDER.filter((c) => present.has(c))
  }, [available])

  const visible = useMemo(() => {
    const list = available.filter(
      (e) =>
        (category === 'all' ||
          e.manifest.category === category ||
          e.manifest.also?.includes(category)) &&
        matches(e)
    )
    // The ones that matter for this workshop's country first.
    return list.sort((a, b) => Number(b.featured) - Number(a.featured))
  }, [available, category, matches])

  return (
    <div className="space-y-4">
      <AppCard
        id="integrations-connected"
        icon={Check}
        title={t('catalog.connectedTitle')}
        badge={connected.length || undefined}
        description={t('catalog.connectedDescription')}
        contentClassName={connected.length ? 'p-0' : undefined}
      >
        {connected.length === 0 ? (
          <div className="flex h-20 items-center justify-center rounded-lg border border-dashed px-4 text-center text-sm text-muted-foreground">
            {t('catalog.noneConnected')}
          </div>
        ) : (
          <ul className="divide-y">
            {connected.map((entry) => {
              const m = entry.manifest
              return (
                <li key={m.id}>
                  <Link
                    href={`/settings/integrations/${m.id}`}
                    className="flex items-center gap-3 px-5 py-3 transition-colors hover:bg-muted/50"
                  >
                    <Image
                      src={m.logo}
                      alt=""
                      width={36}
                      height={36}
                      className="h-9 w-9 shrink-0 rounded-lg"
                      unoptimized
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{connectorName(t, m)}</span>
                        <StatusBadge entry={entry} />
                      </div>
                      <p className="truncate text-xs text-muted-foreground">
                        {entry.status === 'error' && entry.lastError
                          ? entry.lastError
                          : (entry.externalAccountName ?? t(`categories.${m.category}`))}
                      </p>
                    </div>
                    <span className="hidden items-center gap-1 text-xs font-medium text-primary sm:inline-flex">
                      <Settings2 className="h-3.5 w-3.5" />
                      {t('catalog.manage')}
                    </span>
                    <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground sm:hidden" />
                  </Link>
                </li>
              )
            })}
          </ul>
        )}
      </AppCard>

      <AppCard
        id="integrations-available"
        icon={Plug}
        title={t('catalog.availableTitle')}
        description={t('catalog.availableDescription')}
        action={
          <a
            href={DOCS_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[11px] text-muted-foreground transition-colors hover:text-foreground"
          >
            {t('catalog.readMore')} →
          </a>
        }
      >
        <div className="relative mb-4">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            id="integrations-search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('catalog.searchPlaceholder')}
            aria-label={t('catalog.searchPlaceholder')}
            className="pl-9"
          />
        </div>

        {categories.length > 1 && (
          <div
            id="integrations-categories"
            className="-mx-1 mb-4 flex gap-2 overflow-x-auto px-1 sm:flex-wrap sm:overflow-visible"
          >
            <Button
              variant={category === 'all' ? 'default' : 'outline'}
              size="sm"
              className="h-8 shrink-0"
              onClick={() => setCategory('all')}
            >
              {t('catalog.all')}
            </Button>
            {categories.map((c) => (
              <Button
                key={c}
                variant={category === c ? 'default' : 'outline'}
                size="sm"
                className="h-8 shrink-0"
                onClick={() => setCategory(c)}
              >
                {t(`categories.${c}`)}
              </Button>
            ))}
          </div>
        )}

        {includedAi && visible.some((e) => e.manifest.category === 'ai') && (
          <p
            id="integrations-ai-included"
            className="mb-4 flex items-start gap-2 text-xs text-muted-foreground"
          >
            <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
            {t('catalog.aiIncluded')}
          </p>
        )}

        {visible.length === 0 ? (
          <div className="flex h-24 items-center justify-center rounded-lg border px-4 text-center text-sm text-muted-foreground">
            {needle
              ? t('catalog.noMatches', { query: query.trim() })
              : available.length === 0
                ? t('catalog.allConnected')
                : t('catalog.empty')}
          </div>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))] gap-3">
            {visible.map((entry) => {
              const m = entry.manifest
              // A cloud service seen from a self-hosted install, or one not
              // offered yet: the same card, greyed, saying why, with nothing
              // to open.
              if (entry.cloudOnly || entry.comingSoon) {
                const HintIcon = entry.comingSoon ? Clock : Cloud
                return (
                  <div
                    key={m.id}
                    aria-disabled="true"
                    className="flex flex-col gap-3 rounded-lg border border-dashed bg-muted/30 p-4"
                  >
                    <div className="flex items-start gap-3">
                      <Image
                        src={m.logo}
                        alt=""
                        width={40}
                        height={40}
                        className="h-10 w-10 shrink-0 rounded-lg opacity-60 grayscale"
                        unoptimized
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-muted-foreground">
                            {connectorName(t, m)}
                          </span>
                          <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
                            {t(entry.comingSoon ? 'catalog.comingSoon' : 'catalog.cloudOnly')}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {t(`connectors.${m.id}.description`)}
                        </p>
                      </div>
                    </div>
                    <div className="mt-auto flex items-center justify-between gap-2 text-xs">
                      <span className="text-muted-foreground">{t(`categories.${m.category}`)}</span>
                      <span className="inline-flex items-center gap-1 text-muted-foreground">
                        <HintIcon className="h-3.5 w-3.5" />
                        {t(entry.comingSoon ? 'catalog.comingSoonHint' : 'catalog.cloudOnlyHint')}
                      </span>
                    </div>
                  </div>
                )
              }
              return (
                <Link
                  key={m.id}
                  href={`/settings/integrations/${m.id}`}
                  className="group flex flex-col gap-3 rounded-lg border bg-card p-4 transition-all hover:border-primary/50 hover:shadow-md"
                >
                  <div className="flex items-start gap-3">
                    <Image
                      src={m.logo}
                      alt=""
                      width={40}
                      height={40}
                      className="h-10 w-10 shrink-0 rounded-lg"
                      unoptimized
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{connectorName(t, m)}</span>
                        {!entry.enabled && (
                          <span className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-600">
                            {tSettings('nav.pro')}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {t(`connectors.${m.id}.description`)}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {m.capabilities.map((cap) => (
                      <Badge key={cap} variant="outline" className="text-[11px] font-normal">
                        {t(`capabilities.${cap}`)}
                      </Badge>
                    ))}
                  </div>
                  <div className="mt-auto flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">{t(`categories.${m.category}`)}</span>
                    <span className="inline-flex items-center gap-1 font-medium text-primary">
                      {entry.enabled
                        ? t('catalog.connect')
                        : tSettings('featureLocked.upgradePlan')}
                      <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                    </span>
                  </div>
                </Link>
              )
            })}
          </div>
        )}

        {canSuggest && (
          <div
            id="integrations-suggest"
            className="mt-4 flex flex-col gap-3 rounded-lg border border-dashed px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex items-start gap-3">
              <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
              <div>
                <p className="text-sm font-medium">{t('catalog.suggestTitle')}</p>
                <p className="text-xs text-muted-foreground">{t('catalog.suggestDescription')}</p>
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="shrink-0"
              onClick={() => openSupport({ subject: t('catalog.suggestSubject') })}
            >
              {t('catalog.suggest')}
            </Button>
          </div>
        )}
      </AppCard>
    </div>
  )
}

function StatusBadge({ entry }: { entry: CatalogEntry }) {
  const t = useTranslations('integrations.statuses')
  if (!entry.status) return null
  if (entry.status === 'active')
    return (
      <Badge variant="outline" className="gap-1 border-emerald-500/30 text-[11px] text-emerald-600">
        <Check className="h-3 w-3" />
        {t('active')}
      </Badge>
    )
  if (entry.status === 'error')
    return (
      <Badge variant="outline" className="gap-1 border-destructive/30 text-[11px] text-destructive">
        <AlertTriangle className="h-3 w-3" />
        {t('error')}
      </Badge>
    )
  return (
    <Badge variant="outline" className="text-[11px] text-muted-foreground">
      {t(entry.status)}
    </Badge>
  )
}
