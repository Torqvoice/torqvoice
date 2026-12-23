import 'server-only'
import type { NextResponse } from 'next/server'
import { z } from 'zod'
import { db } from '@/lib/db'
import { logAudit } from '@/lib/audit'
import { assertContentLength } from '@/lib/backup/zip-guard'
import { discardUnsavedUpload } from '@/lib/files/manager'
import { repeatId } from '@/lib/repeat-id'
import { type ApiAuthContext, apiError, apiOk } from '@/lib/with-api-auth'
import { checkinMarkList } from './checkin.server'
import {
  answeringRefusals,
  announceMarksChanged,
  appLocale,
  noteArrival,
} from './checkinAccess.server'
import { MAX_CHECKIN_PHOTO_BYTES, PHOTO_REFUSALS, saveCheckinPhoto } from './checkinPhoto.server'
import { loadVehicleConditionMarks } from './loadMarks.server'
import {
  type MarkScope,
  isDrawnOnSheet,
  markInputSchema,
  markPatchSchema,
  splitMarks,
} from './marks'
import {
  type MarkSheet,
  appendMarkPhoto,
  assertKnownKind,
  assertSheetOpen,
  carryMarks,
  createMark,
  deleteMark,
  patchMark,
  removeMarkPhoto,
  setMarkResolvedIfUnchanged,
} from './markStore.server'

/**
 * What the technician app does with a condition map, whichever sheet the map
 * is on: a job's check-in or an inspection's check. The routes find the
 * sheet, having asked whose it is, and answer with one of these, so a mark
 * follows the same rules and gives the same answers in both places.
 *
 * Every answer carries the sheet's marks renumbered, so the app shows the
 * numbers the desk and the print show.
 */

/** A map the technician is allowed to draw on. */
export interface AppMap {
  sheet: Required<MarkSheet>
  scope: MarkScope
  /** For the history: which screen of the app the change came from. */
  via: 'tech-checkin' | 'tech-inspection'
  /** Said when a mark is not one this sheet drew. */
  notHere: string
  /**
   * Before the first write: the car this map is about is standing here. Left
   * out by an inspection, whose job arrived when it was started.
   */
  arrive?: () => Promise<void>
  /** After a write to another visit's mark: this sheet's pages are told too. */
  announce: () => void
}

/** The condition map of a job's check-in. */
export function checkinMap(
  ctx: ApiAuthContext,
  job: { id: string; vehicleId: string; status: string; scope: MarkScope }
): AppMap {
  return {
    sheet: {
      vehicleId: job.vehicleId,
      serviceRecordId: job.id,
      inspectionId: null,
      inspectionItemId: null,
    },
    scope: job.scope,
    via: 'tech-checkin',
    notHere: 'That mark is not on this check-in.',
    arrive: () => noteArrival(ctx.organizationId, job),
    announce: () => announceMarksChanged(ctx.organizationId, job.id),
  }
}

/** As many as a mark on the web can take. */
const PHOTOS_PER_MARK = 10

async function marksOf(request: Request, ctx: ApiAuthContext, map: AppMap) {
  return checkinMarkList(
    ctx.organizationId,
    map.sheet.vehicleId,
    map.scope,
    await appLocale(request, ctx.organizationId)
  )
}

const auditMeta = (map: AppMap) => ({
  vehicleId: map.sheet.vehicleId,
  serviceRecordId: map.sheet.serviceRecordId ?? undefined,
  inspectionId: map.sheet.inspectionId ?? undefined,
  via: map.via,
})

/** A mark drawn on this very sheet, and so the app's to change. */
async function editable(ctx: ApiAuthContext, map: AppMap, markId: string) {
  const { vehicleId, serviceRecordId, inspectionId, inspectionItemId } = map.sheet
  return db.conditionMark.findFirst({
    where: {
      id: markId,
      organizationId: ctx.organizationId,
      vehicleId,
      ...(inspectionId ? { inspectionId, inspectionItemId } : { serviceRecordId }),
    },
    select: { id: true, imageUrls: true },
  })
}

/**
 * A mark drawn where the technician tapped (a panel of a view, as fractions
 * of the view's box): what kind of damage, how bad, and a note. With an
 * `uploadId`, a uuid, sending it again after a lost answer does not draw it
 * twice, and what was changed in between is kept.
 */
export async function addMark(
  request: Request,
  ctx: ApiAuthContext,
  map: AppMap
): Promise<NextResponse> {
  const body = await request.json().catch(() => null)
  const parsed = markInputSchema.safeParse({
    ...(body && typeof body === 'object' ? body : {}),
    ...map.sheet,
  })
  if (!parsed.success) return apiError(400, 'invalid_request', 'That mark is not complete.')
  const sheetId = map.sheet.inspectionItemId ?? map.sheet.serviceRecordId ?? ''
  const id = repeatId(sheetId, body?.uploadId) ?? undefined
  const drawnAlready = async () => {
    if (!id || !(await editable(ctx, map, id))) return null
    const { kind, severity, note } = parsed.data
    await patchMark(ctx.organizationId, id, { kind, severity, note: note ?? null })
    return apiOk({ id, marks: await marksOf(request, ctx, map) })
  }

  return answeringRefusals(async () => {
    const repeat = await drawnAlready()
    if (repeat) return repeat
    // Refused before the booking is touched: a mark that will not be
    // saved is no arrival.
    await assertKnownKind(ctx.organizationId, parsed.data.kind)
    await map.arrive?.()
    let mark: Awaited<ReturnType<typeof createMark>>
    try {
      mark = await createMark(ctx.organizationId, ctx.userId, parsed.data, id)
    } catch (err) {
      // The first of the two was still being saved when this one looked.
      const first = (err as { code?: string }).code === 'P2002' ? await drawnAlready() : null
      if (first) return first
      throw err
    }
    await logAudit(ctx, {
      action: 'conditionMark.add',
      entity: 'ConditionMark',
      entityId: mark.id,
      details: { key: 'condition_mark_add', params: { kind: mark.kind, panel: mark.panel } },
      metadata: auditMeta(map),
    })
    return apiOk({ id: mark.id, marks: await marksOf(request, ctx, map) }, 201)
  })
}

/**
 * Change a mark this sheet drew. A mark from an earlier visit is that visit's
 * record and is not changed from here: it is confirmed as still there (carry)
 * or cleared as repaired (resolve).
 */
export async function changeMark(
  request: Request,
  ctx: ApiAuthContext,
  map: AppMap,
  markId: string
): Promise<NextResponse> {
  if (!(await editable(ctx, map, markId))) return apiError(404, 'not_found', map.notHere)
  const parsed = markPatchSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return apiError(400, 'invalid_request', 'That change is not valid.')

  return answeringRefusals(async () => {
    await patchMark(ctx.organizationId, markId, parsed.data)
    return apiOk({ marks: await marksOf(request, ctx, map) })
  })
}

export async function removeMark(
  request: Request,
  ctx: ApiAuthContext,
  map: AppMap,
  markId: string
): Promise<NextResponse> {
  if (!(await editable(ctx, map, markId))) return apiError(404, 'not_found', map.notHere)

  return answeringRefusals(async () => {
    const mark = await deleteMark(ctx.organizationId, markId)
    await logAudit(ctx, {
      action: 'conditionMark.remove',
      entity: 'ConditionMark',
      entityId: mark.id,
      details: { key: 'condition_mark_remove' },
      metadata: auditMeta(map),
    })
    return apiOk({ marks: await marksOf(request, ctx, map) })
  })
}

/**
 * A close-up of the damage a mark records. One photo a request, as the
 * camera takes them; the web's mark editor shows it at once and the print
 * sets it under the map.
 */
export async function addPhotoToMark(
  request: Request,
  ctx: ApiAuthContext,
  map: AppMap,
  markId: string
): Promise<NextResponse> {
  const mark = await editable(ctx, map, markId)
  if (!mark) return apiError(404, 'not_found', map.notHere)
  if (mark.imageUrls.length >= PHOTOS_PER_MARK) {
    return apiError(409, 'conflict', `A mark can have at most ${PHOTOS_PER_MARK} photos.`)
  }

  try {
    assertContentLength(request, MAX_CHECKIN_PHOTO_BYTES + 1024 * 1024)
  } catch {
    return apiError(413, 'invalid_request', PHOTO_REFUSALS.tooLarge)
  }
  const form = await request.formData().catch(() => null)
  const saved = await saveCheckinPhoto(ctx.organizationId, form?.get('file') ?? null)
  if ('refused' in saved) return apiError(400, 'invalid_request', PHOTO_REFUSALS[saved.refused])

  return answeringRefusals(async () => {
    // The photo is only kept if the mark holds it.
    let added: Awaited<ReturnType<typeof appendMarkPhoto>>
    try {
      added = await appendMarkPhoto(ctx.organizationId, markId, saved.url, PHOTOS_PER_MARK)
    } catch (err) {
      await discardUnsavedUpload(ctx.organizationId, 'services', saved.filename)
      throw err
    }
    if (!added) {
      await discardUnsavedUpload(ctx.organizationId, 'services', saved.filename)
      return apiError(409, 'conflict', `A mark can have at most ${PHOTOS_PER_MARK} photos.`)
    }
    return apiOk({ url: saved.url, marks: await marksOf(request, ctx, map) }, 201)
  })
}

/** `?url=` names the photo to take off the mark. */
export async function removePhotoFromMark(
  request: Request,
  ctx: ApiAuthContext,
  map: AppMap,
  markId: string
): Promise<NextResponse> {
  const mark = await editable(ctx, map, markId)
  if (!mark) return apiError(404, 'not_found', map.notHere)
  const url = new URL(request.url).searchParams.get('url') ?? ''
  if (!mark.imageUrls.includes(url)) {
    return apiError(404, 'not_found', 'That photo is not on this mark.')
  }

  return answeringRefusals(async () => {
    await removeMarkPhoto(ctx.organizationId, markId, url)
    return apiOk({ marks: await marksOf(request, ctx, map) })
  })
}

const resolveSchema = z.object({ resolved: z.boolean() })

/**
 * A mark from an earlier visit that the technician walking round the car
 * finds gone: repaired, or never there. It stays as that visit's history and
 * stops showing as current. `{ resolved: false }` takes it back, for the undo
 * straight after.
 *
 * On the web this is the vehicle's right. Here it is part of work the
 * technician is on, so that right covers it, for marks on that work's own
 * vehicle only.
 */
export async function resolveEarlierMark(
  request: Request,
  ctx: ApiAuthContext,
  map: AppMap,
  markId: string
): Promise<NextResponse> {
  const parsed = resolveSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return apiError(400, 'invalid_request', 'Say whether it is resolved.')
  const { resolved } = parsed.data

  const all = await loadVehicleConditionMarks(ctx.organizationId, map.sheet.vehicleId)
  const mark = all.find((m) => m.id === markId)
  if (!mark) return apiError(404, 'not_found', 'That mark is not on this vehicle.')
  if (isDrawnOnSheet(mark, map.scope)) {
    return apiError(400, 'invalid_request', 'A mark drawn here is removed, not cleared.')
  }
  if (resolved) {
    const { previous } = splitMarks(all, map.scope)
    if (!previous.some((m) => m.id === markId)) {
      return apiError(409, 'conflict', 'That mark is already closed.')
    }
  } else {
    if (!mark.resolvedAt || mark.carriedToId) {
      return apiError(409, 'conflict', 'That mark is not cleared.')
    }
    // Only a mark this visit could have cleared: one that, open again, would
    // be an earlier visit's mark on this map. A later visit's or the linked
    // inspection's is not this sheet's to reopen.
    const reopened = all.map((m) => (m.id === markId ? { ...m, resolvedAt: null } : m))
    if (!splitMarks(reopened, map.scope).previous.some((m) => m.id === markId)) {
      return apiError(409, 'conflict', "That mark is not this visit's to reopen.")
    }
  }

  return answeringRefusals(async () => {
    // A completed inspection keeps its map as it was, the earlier marks on
    // it included. A job's check-in is never closed this way.
    if (map.sheet.inspectionId) await assertSheetOpen(ctx.organizationId, map.sheet)
    // Written only in the state it was checked in: the desk may have
    // confirmed or cleared the same mark a moment ago.
    const changed = await setMarkResolvedIfUnchanged(
      ctx.organizationId,
      ctx.userId,
      markId,
      resolved
    )
    if (!changed) {
      return apiError(409, 'conflict', 'That mark was changed meanwhile. Pull to refresh.')
    }
    await map.arrive?.()
    // The write names the earlier visit's sheet; this one's page is told too.
    map.announce()
    return apiOk({ marks: await marksOf(request, ctx, map) })
  })
}

/**
 * Every mark still open from an earlier visit, confirmed as still there: each
 * is recorded again on this sheet and the earlier one closed, as the web's
 * "Still there" does. Safe to send twice.
 */
export async function carryEarlierMarks(
  request: Request,
  ctx: ApiAuthContext,
  map: AppMap
): Promise<NextResponse> {
  return answeringRefusals(async () => {
    await map.arrive?.()
    const { marks: created } = await carryMarks(ctx.organizationId, ctx.userId, map.sheet)
    if (created.length > 0) {
      await logAudit(ctx, {
        action: 'conditionMark.carry',
        entity: 'Vehicle',
        entityId: map.sheet.vehicleId,
        details: { key: 'condition_mark_carry', params: { count: created.length } },
        metadata: auditMeta(map),
      })
    }
    return apiOk({ carried: created.length, marks: await marksOf(request, ctx, map) })
  })
}
