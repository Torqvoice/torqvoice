import 'server-only'
import { getLocale } from 'next-intl/server'
import { db } from '@/lib/db'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'
import { type Locale, locales } from '@/i18n/config'
import {
  type InspectionLibrary,
  loadAllInspectionLibraries,
  loadInspectionLibrary,
} from './inspectionLibrary'
import { buildLibraryIndex, isBuiltinTemplate, planRelocalization } from './presetLocalization'
import {
  PRESET_NAMESPACE,
  TEMPLATE_PRESETS,
  presetPackageId,
  presetToTemplateCreate,
  resolvePreset,
} from './templatePresets'

/**
 * The built-in checklists an organization has installed, kept up to date.
 *
 * Shared by the web's template pages and the technician app: a workshop whose
 * first look at inspections is a technician's phone gets the same checklists
 * as one that opened the settings page first.
 */

/** Every preset a workshop would actually run. "blank" is a starting point for
 *  building one, not a checklist, so it stays out of the library. */
export const LIBRARY_PRESETS = TEMPLATE_PRESETS.filter((p) => p.id !== 'blank')

/**
 * Marks which presets an organization has already been offered.
 *
 * Without this, topping the library up on every page load would resurrect a
 * checklist the workshop deliberately deleted, and it would be impossible to
 * get rid of. The marker records that a preset has been handled — installed or
 * consciously skipped — so deleting one is permanent, while a preset added to
 * the library in a later release still arrives on its own.
 */
export const PRESETS_INSTALLED_KEY = 'inspections.presetsInstalled'

export async function readHandledPresets(organizationId: string): Promise<Set<string>> {
  const row = await db.appSetting.findFirst({
    where: { organizationId, key: PRESETS_INSTALLED_KEY },
    select: { value: true },
  })
  if (!row?.value) return new Set()
  try {
    const parsed = JSON.parse(row.value)
    return new Set(Array.isArray(parsed) ? parsed.filter((v) => typeof v === 'string') : [])
  } catch {
    return new Set()
  }
}

/** The language built-in checklists were last written in, per organization. */
export const PRESETS_LOCALE_KEY = 'inspections.presetsLocale'

const isLocale = (value: string | null | undefined): value is Locale =>
  !!value && (locales as readonly string[]).includes(value)

/**
 * The language to write built-in checklists in: the workshop's language when
 * one is set in Settings → Localization. Without one, the language they were
 * last written in stays, so two colleagues browsing in different languages do
 * not rewrite the checklists back and forth; only a first install falls back
 * to the viewer's own (`viewerLocale` where the caller knows it: the
 * technician app says its language in a header, not in a cookie).
 */
export async function libraryLocale(
  organizationId: string,
  viewerLocale?: string
): Promise<Locale> {
  const rows = await db.appSetting.findMany({
    where: {
      organizationId,
      key: { in: [SETTING_KEYS.WORKSHOP_LOCALE, PRESETS_LOCALE_KEY] },
    },
    select: { key: true, value: true },
  })
  const workshop = rows.find((r) => r.key === SETTING_KEYS.WORKSHOP_LOCALE)?.value
  if (isLocale(workshop)) return workshop
  const written = rows.find((r) => r.key === PRESETS_LOCALE_KEY)?.value
  if (isLocale(written)) return written
  const viewer = viewerLocale ?? (await getLocale())
  return isLocale(viewer) ? viewer : 'en'
}

/**
 * Brings the organization's list up to the current library.
 *
 * Runs on read rather than behind a button, so a workshop that has been using
 * Torqvoice for a year gets the new checklists without being told to go and
 * fetch them. It writes nothing once every preset has been handled and the
 * checklists are already in the workshop's language.
 */
export function syncPresetLibrary(
  organizationId: string,
  userId: string,
  viewerLocale?: string
): Promise<number> {
  // Two first looks at once (a phone and the desk, or a screen asking twice)
  // would each find nothing installed and install everything.
  const running = syncing.get(organizationId)
  if (running) return running
  const run = syncOnce(organizationId, userId, viewerLocale).finally(() =>
    syncing.delete(organizationId)
  )
  syncing.set(organizationId, run)
  return run
}

const syncing = new Map<string, Promise<number>>()

async function syncOnce(organizationId: string, userId: string, viewerLocale?: string) {
  const locale = await libraryLocale(organizationId, viewerLocale)
  const lib = await loadInspectionLibrary(locale)
  await relocalizeBuiltinTemplates(organizationId, userId, locale, lib)

  const handled = await readHandledPresets(organizationId)
  const pending = LIBRARY_PRESETS.filter((p) => !handled.has(p.id))
  if (pending.length === 0) return 0

  const existing = await db.inspectionTemplate.findMany({
    where: { organizationId },
    select: { name: true, isDefault: true, packageId: true },
  })
  // Identity is the package id, so a workshop that renamed its copy still has
  // it recognised. Names are only consulted for templates predating provenance
  // and for one a workshop wrote itself under the same name.
  const installedIds = new Set(existing.map((t) => t.packageId).filter(Boolean))
  const takenNames = new Set(existing.map((t) => t.name.trim().toLowerCase()))
  const toCreate = pending.filter(
    (p) =>
      !installedIds.has(presetPackageId(p)) &&
      !takenNames.has(resolvePreset(p, lib).name.trim().toLowerCase())
  )

  if (toCreate.length > 0) {
    // A shop opening the app for the first time should land on the general
    // checklist, not on a national statutory test it may not be approved to run.
    const hasDefault = existing.some((t) => t.isDefault)
    await db.$transaction(
      toCreate.map((preset) =>
        db.inspectionTemplate.create({
          data: presetToTemplateCreate(
            preset,
            organizationId,
            !hasDefault && preset.id === 'standard-multipoint',
            lib
          ),
        })
      )
    )
  }

  const next = new Set([...handled, ...pending.map((p) => p.id)])
  await db.appSetting.upsert({
    where: { organizationId_key: { organizationId, key: PRESETS_INSTALLED_KEY } },
    create: {
      organizationId,
      key: PRESETS_INSTALLED_KEY,
      value: JSON.stringify([...next]),
      userId,
    },
    update: { value: JSON.stringify([...next]) },
  })

  return toCreate.length
}

/**
 * Rewrites the untouched text of installed built-in checklists into the
 * workshop's language: once for checklists installed in English before the
 * library was translated, and again whenever the workshop changes language.
 * Text the workshop edited is not recognised as built-in and stays as it is.
 * Past inspections keep the wording they were recorded with.
 */
export async function relocalizeBuiltinTemplates(
  organizationId: string,
  userId: string,
  locale: Locale,
  lib: InspectionLibrary,
  { force = false }: { force?: boolean } = {}
) {
  if (!force) {
    const marker = await db.appSetting.findFirst({
      where: { organizationId, key: PRESETS_LOCALE_KEY },
      select: { value: true },
    })
    if (marker?.value === locale) return
  }

  const templates = await db.inspectionTemplate.findMany({
    where: { organizationId, packageId: { startsWith: `${PRESET_NAMESPACE}/` } },
    select: {
      id: true,
      name: true,
      description: true,
      packageId: true,
      sections: {
        select: {
          id: true,
          name: true,
          description: true,
          items: { select: { id: true, name: true, description: true, choices: true } },
        },
      },
    },
  })

  const index = buildLibraryIndex(await loadAllInspectionLibraries())
  const writes = templates.filter(isBuiltinTemplate).flatMap((template) => {
    const plan = planRelocalization(template, lib, index)
    return [
      ...(plan.template
        ? [db.inspectionTemplate.update({ where: { id: template.id }, data: plan.template })]
        : []),
      ...plan.sections.map(({ id, data }) =>
        db.inspectionTemplateSection.update({ where: { id }, data })
      ),
      ...plan.items.map(({ id, data }) =>
        db.inspectionTemplateItem.update({ where: { id }, data })
      ),
    ]
  })

  await db.$transaction([
    ...writes,
    db.appSetting.upsert({
      where: { organizationId_key: { organizationId, key: PRESETS_LOCALE_KEY } },
      create: { organizationId, key: PRESETS_LOCALE_KEY, value: locale, userId },
      update: { value: locale },
    }),
  ])
}
