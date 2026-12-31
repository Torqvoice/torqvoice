// @vitest-environment node
/**
 * `getTranslations({ locale })` answers in the language it was asked for.
 *
 * next-intl hands that locale to our request config, which ignored it and
 * loaded the texts of whoever made the request, so a message written for a
 * customer "in the workshop's language" came out in the sender's.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('next-intl/server', () => ({ getRequestConfig: (create: unknown) => create }))
const request = vi.hoisted(() => ({ path: null as string | null }))
vi.mock('next/headers', () => ({
  headers: async () =>
    new Headers({
      'accept-language': 'en',
      ...(request.path && { [REQUEST_PATH_HEADER]: request.path }),
    }),
  cookies: async () => ({ get: () => undefined }),
}))
vi.mock('@/i18n/user-locale', () => ({ savedUserLocale: async () => 'en' }))
vi.mock('@/lib/portal-slug', () => ({ resolvePortalOrg: async () => null }))
const db = vi.hoisted(() => ({
  inspectionReminderSend: { findUnique: vi.fn() },
  appSetting: { findMany: vi.fn(), findUnique: vi.fn() },
}))
vi.mock('@/lib/db', () => ({ db }))

import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'
import requestConfig from '@/i18n/request'
import { REQUEST_PATH_HEADER } from '@/lib/request-path'

type Config = { locale: string; messages: { statusReport: { notify: { emailSubject: string } } } }
const configFor = requestConfig as unknown as (params: { locale?: string }) => Promise<Config>

describe('the texts of a request', () => {
  it('are in the language the caller names', async () => {
    const config = await configFor({ locale: 'nb' })
    expect(config.locale).toBe('nb')
    expect(config.messages.statusReport.notify.emailSubject).toContain('Statusoppdatering')
  })

  it("are in the reader's own language otherwise", async () => {
    expect((await configFor({})).locale).toBe('en')
    expect((await configFor({ locale: 'xx' })).locale).toBe('en')
  })

  it("are in the workshop's customer language on a booking link", async () => {
    db.appSetting.findMany.mockResolvedValue([
      { key: SETTING_KEYS.WORKSHOP_LOCALE, value: 'nb' },
      { key: SETTING_KEYS.FORCE_CUSTOMER_LOCALE, value: 'true' },
    ])
    db.inspectionReminderSend.findUnique.mockResolvedValue({ organizationId: 'org-a' })
    request.path = '/b/abcdefghijklmnopqrstuvwx'
    try {
      expect((await configFor({})).locale).toBe('nb')
      // A link nobody was sent reads in the visitor's own language.
      db.inspectionReminderSend.findUnique.mockResolvedValue(null)
      expect((await configFor({})).locale).toBe('en')
    } finally {
      request.path = null
    }
  })
})
