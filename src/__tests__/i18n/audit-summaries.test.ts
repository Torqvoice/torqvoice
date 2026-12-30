/**
 * Every audit sentence must have a key, and every key must be reachable.
 *
 * An audit row is written once and read years later, so a wrong key is not
 * something the next deploy can fix: the row keeps whatever it was given. The
 * fallback keeps such a row readable in English, which also means a missing
 * key is invisible to anyone testing in English. Only a sweep finds it.
 */

import { describe, it, expect } from 'vitest'
import { IntlMessageFormat } from 'intl-messageformat'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'

const LOCALES = ['en', 'nb', 'de', 'es', 'fr', 'it', 'lt', 'nl', 'pl', 'pt-BR', 'pt-PT', 'ru', 'tr']

function summary(locale: string): Record<string, string> {
  return JSON.parse(readFileSync(`messages/${locale}/audit.json`, 'utf-8')).summary ?? {}
}

/** Every `key:` inside a `details:` block across the app. */
function keysInUse(): { file: string; key: string }[] {
  const found: { file: string; key: string }[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (entry.name === '__tests__') continue
        walk(full)
        continue
      }
      if (!entry.name.endsWith('.ts') && !entry.name.endsWith('.tsx')) continue
      const source = readFileSync(full, 'utf-8')
      // details: { key: 'x' ... }  and  auditDetails('x', ...)
      for (const m of source.matchAll(/details:\s*\{\s*key:\s*['"]([a-zA-Z_]+)['"]/g)) {
        found.push({ file: full, key: m[1] })
      }
      for (const m of source.matchAll(/auditDetails\(\s*\n?\s*['"]([a-zA-Z_]+)['"]/g)) {
        found.push({ file: full, key: m[1] })
      }
      // The conditional form: auditDetails(cond ? 'a' : 'b', ...)
      for (const m of source.matchAll(
        /auditDetails\([^)]*?\?\s*['"]([a-zA-Z_]+)['"]\s*:\s*['"]([a-zA-Z_]+)['"]/g
      )) {
        found.push({ file: full, key: m[1] }, { file: full, key: m[2] })
      }
    }
  }
  walk('src')
  return found
}

/** The value names an ICU sentence asks for, from its syntax tree. */
function namesIn(text: string): Set<string> {
  const names = new Set<string>()
  const walk = (elements: unknown[]) => {
    for (const el of elements as {
      type: number
      value?: string
      options?: Record<string, { value: unknown[] }>
    }[]) {
      // 1 argument, 2 number, 3 date, 4 time, 5 select, 6 plural
      if (el.type >= 1 && el.type <= 6 && el.value) names.add(el.value)
      for (const option of Object.values(el.options ?? {})) walk(option.value)
    }
  }
  walk(new IntlMessageFormat(text, 'en').getAst() as unknown[])
  return names
}

/** The top-level keys of each `details: { key, params: { ... } }` literal. */
function paramsInUse(): { file: string; key: string; params: Set<string> }[] {
  const found: { file: string; key: string; params: Set<string> }[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (entry.name !== '__tests__') walk(full)
        continue
      }
      if (!entry.name.endsWith('.ts') && !entry.name.endsWith('.tsx')) continue
      const source = readFileSync(full, 'utf-8')
      for (const m of source.matchAll(
        /details:\s*\{\s*key:\s*['"]([a-zA-Z_]+)['"]\s*,\s*params:\s*\{/g
      )) {
        // The params object, braces balanced; spread objects cannot be read here.
        let depth = 1
        let i = (m.index ?? 0) + m[0].length
        const start = i
        while (depth > 0 && i < source.length) {
          if (source[i] === '{') depth++
          else if (source[i] === '}') depth--
          i++
        }
        const body = source.slice(start, i - 1)
        if (body.includes('...')) continue
        const params = new Set<string>()
        let level = 0
        let token = ''
        for (const ch of `${body},`) {
          if ('{[('.includes(ch)) level++
          if ('}])'.includes(ch)) level--
          if (ch === ',' && level === 0) {
            const name = token
              .replace(/\/\/.*$/gm, '')
              .trim()
              .match(/^([a-zA-Z_]\w*)/)
            if (name) params.add(name[1])
            token = ''
          } else token += ch
        }
        found.push({ file: full, key: m[1], params })
      }
    }
  }
  walk('src')
  return found
}

describe('audit summaries', () => {
  it('finds the call sites at all', () => {
    // Without this the sweeps below pass by inspecting nothing.
    expect(keysInUse().length).toBeGreaterThan(100)
  })

  it('has English wording for every key the app uses', () => {
    const en = summary('en')
    const orphans = [
      ...new Set(
        keysInUse()
          .filter((k) => !en[k.key])
          .map((k) => k.key)
      ),
    ]
    expect(orphans, `no English for:\n${orphans.join('\n')}`).toEqual([])
  })

  it('passes every value its sentence names', () => {
    // The render test below fills in every name it knows, so a call site that
    // passes the wrong ones still renders there. On the audit page the
    // sentence then fails and the row shows its key: the spreadsheet import
    // sent created and updated to a sentence that counts {count}.
    const en = summary('en')
    const sites = paramsInUse()
    expect(sites.length).toBeGreaterThan(20)
    const wrong = sites
      .filter((site) => en[site.key])
      .flatMap((site) =>
        [...namesIn(en[site.key])]
          .filter((name) => !site.params.has(name))
          .map((name) => `${site.key} (${site.file}) does not pass {${name}}`)
      )
    expect(wrong, wrong.join('\n')).toEqual([])
  })

  it('uses every key it defines', () => {
    // A key nothing writes is either a typo at the call site or wording left
    // behind by a rename. Both are worth knowing about.
    const used = new Set(keysInUse().map((k) => k.key))
    // No longer written, kept for the rows already in the log: they hold only
    // the payment's id, which payment_deleteFromJob cannot be read with.
    used.add('payment_delete')
    const unused = Object.keys(summary('en')).filter((k) => !used.has(k))
    expect(unused, `defined but never written:\n${unused.join('\n')}`).toEqual([])
  })

  it('says the same things in every language', () => {
    const en = Object.keys(summary('en')).sort()
    for (const locale of LOCALES.slice(1)) {
      const theirs = summary(locale)
      const missing = en.filter((k) => !theirs[k])
      expect(missing, `${locale} is missing:\n${missing.join('\n')}`).toEqual([])
      const extra = Object.keys(theirs).filter((k) => !en.includes(k))
      expect(extra, `${locale} has keys English does not:\n${extra.join('\n')}`).toEqual([])
    }
  })

  it('renders in every language without an ICU error', () => {
    // 117 sentences times 12 languages, several with nested plural and select
    // blocks. One unbalanced brace throws at render time, on the audit page,
    // in that language only, which is exactly the sort of thing that reaches
    // production because nobody tests in Lithuanian.
    const sample: Record<string, string | number> = {
      name: 'X',
      oldEnd: '9800',
      value: '4256.7',
      newStart: '0',
      kind: 'invoice',
      date: '2026-12-14',
      id: 'X',
      ref: 'X',
      code: 'X',
      from: 'A',
      vehicle: 'V',
      meter: 'M',
      to: 'B',
      jobRef: 'J',
      title: 'T',
      description: 'D',
      fileName: 'f.jpg',
      recipient: 'a@b.c',
      email: 'a@b.c',
      phone: '+1',
      amount: '10',
      rate: 8,
      items: 'a, b',
      channels: 'email',
      vehicleId: 'V',
      serviceRecordId: 'S',
      sendAt: 'now',
      fields: 'colour',
      year: 2024,
      make: 'M',
      model: 'M',
      status: 'draft',
      role: 'admin',
      channel: 'email',
      type: 'wash_tires',
      count: 2,
      records: 2,
      created: 2,
      quotes: 2,
      technician: 'Kari',
      job: 'Brakes',
      minutes: 45,
      snapshot: '28891c8f',
      invoice: '4711',
    }
    for (const locale of LOCALES) {
      const messages = summary(locale)
      for (const [key, text] of Object.entries(messages)) {
        let out = ''
        expect(() => {
          out = new IntlMessageFormat(text, locale).format(sample) as string
        }, `${locale} ${key}: ${text}`).not.toThrow()
        expect(out, `${locale} ${key} rendered empty`).toBeTruthy()
        expect(out, `${locale} ${key} left a brace behind`).not.toMatch(/[{}]/)
      }
    }
  })

  it('keeps the same placeholders in every language', () => {
    // A dropped {ref} loses the one detail that identifies the record, and
    // next-intl throws on a placeholder with no value rather than skipping it.
    const names = (t: string) => {
      const out: string[] = []
      let depth = 0
      for (let i = 0; i < t.length; i += 1) {
        if (t[i] === '{') {
          if (depth === 0) {
            const m = /^\{(\w+)/.exec(t.slice(i))
            if (m) out.push(m[1])
          }
          depth += 1
        } else if (t[i] === '}') depth -= 1
      }
      return [...new Set(out)].sort()
    }
    const en = summary('en')
    for (const locale of LOCALES.slice(1)) {
      const theirs = summary(locale)
      for (const [key, text] of Object.entries(en)) {
        if (!theirs[key]) continue
        expect(names(theirs[key]), `${locale} ${key} placeholders`).toEqual(names(text))
      }
    }
  })
})
