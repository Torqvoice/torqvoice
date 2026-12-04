export const locales = [
  'en',
  'bg',
  'de',
  'es',
  'fr',
  'nb',
  'pt-BR',
  'pt-PT',
  'pl',
  'nl',
  'it',
  'tr',
  'ru',
  'lt',
  'lv',
] as const

export type Locale = (typeof locales)[number]

export const defaultLocale: Locale = 'en'

export const localeNames: Record<Locale, string> = {
  en: 'English',
  bg: 'Български',
  de: 'Deutsch',
  es: 'Español',
  fr: 'Français',
  nb: 'Norsk Bokmål',
  'pt-BR': 'Português (Brasil)',
  'pt-PT': 'Português (Portugal)',
  pl: 'Polski',
  nl: 'Nederlands',
  it: 'Italiano',
  tr: 'Türkçe',
  ru: 'Русский',
  lt: 'Lietuvių',
  lv: 'Latviešu',
}

/**
 * What a language picker's search matches besides the native name: the code,
 * the native name without its accents, the name in English and the name in
 * the viewer's own language, so "lith", "litauisch", "lietuviu" and "lt" all
 * find Lietuvių.
 */
export function localeSearchWords(locale: Locale, viewerLocale?: string): string {
  const plain = localeNames[locale].normalize('NFD').replace(/\p{Mn}/gu, '')
  const words = new Set<string>([locale, plain])
  for (const display of new Set(['en', viewerLocale ?? 'en'])) {
    try {
      const name = new Intl.DisplayNames([display], { type: 'language' }).of(locale)
      if (name) words.add(name)
    } catch {
      // An engine without Intl.DisplayNames still finds the native name.
    }
  }
  return [...words].join(' ')
}
