'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Check } from 'lucide-react'
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import { pickerScore } from '@/components/ui/searchable-select'
import { type Locale, locales, localeNames, localeSearchWords } from '@/i18n/config'
import { cn } from '@/lib/utils'

/**
 * The language list inside a dropdown menu, with the same search box and
 * matching as the app's other dropdowns (SearchableSelect). It finds a
 * language by its own name, its English name, its name in the viewer's
 * language and its code.
 */
export function LocaleMenuSearch({
  value,
  onSelect,
}: {
  value: string
  onSelect: (locale: Locale) => void
}) {
  const t = useTranslations('common.searchableSelect')
  const [search, setSearch] = useState('')

  return (
    // The menu around this reads letters as typeahead and the arrows as moving
    // between its own items or closing the submenu. Here they belong to the
    // search box and the list, so they stop at this wrapper; Escape and Tab
    // still reach the menu and close it.
    <div
      onKeyDown={(e) => {
        if (e.key !== 'Escape' && e.key !== 'Tab') e.stopPropagation()
      }}
    >
      <Command
        filter={(_, query, keywords) => pickerScore(keywords?.join(' ') ?? '', query)}
        defaultValue={value}
        className="bg-transparent"
      >
        <CommandInput
          // The submenu opens on hover too; typing should land here right away.
          autoFocus
          placeholder={t('search')}
          value={search}
          onValueChange={setSearch}
        />
        <CommandList className="max-h-72 pt-1">
          <CommandEmpty>{t('noMatch')}</CommandEmpty>
          {locales.map((loc) => (
            <CommandItem
              key={loc}
              value={loc}
              keywords={[localeNames[loc], localeSearchWords(loc, value)]}
              onSelect={() => onSelect(loc)}
            >
              <Check
                className={cn('size-4 shrink-0', loc === value ? 'opacity-100' : 'opacity-0')}
                aria-hidden
              />
              <span className="min-w-0 flex-1">{localeNames[loc]}</span>
            </CommandItem>
          ))}
        </CommandList>
      </Command>
    </div>
  )
}
