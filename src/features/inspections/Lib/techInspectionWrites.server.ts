import 'server-only'
import crypto from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { NextResponse } from 'next/server'
import { z } from 'zod'
import { db } from '@/lib/db'
import { logAudit } from '@/lib/audit'
import { assertContentLength } from '@/lib/backup/zip-guard'
import { discardUnsavedUpload, releaseFiles } from '@/lib/files/manager'
import { uploadsRoot } from '@/lib/upload-root'
import { type ApiAuthContext, apiError, apiOk } from '@/lib/with-api-auth'
import {
  MAX_CHECKIN_PHOTO_BYTES,
  PHOTO_REFUSALS,
  saveCheckinPhoto,
} from '@/features/condition-map/Lib/checkinPhoto.server'
import { INSPECTION_ATTACHMENT_LIMITS, INSPECTION_ITEM_PHOTO_LIMIT } from './attachmentLimits'
import { CONDITIONS } from './conditions'
import type { TechInspection } from './techInspection.server'

/**
 * What the technician app writes on an inspection: a check's grade, note and
 * reading, the photos of a check, and the files of the inspection.
 *
 * The app keeps what it could not send and sends it again when the phone has
 * a signal, so every write here can arrive twice, late, or after somebody
 * else got there. Each therefore names only what it changes, sending one
 * twice leaves one, and one that can never succeed says so with a code the
 * app does not retry.
 */

const completedAnswer = () =>
  apiError(409, 'conflict', 'This inspection is completed. Reopen it to change it.', {
    reason: 'completed',
  })

const checkSchema = z
  .object({
    condition: z.enum(CONDITIONS).optional(),
    notes: z.string().max(5000).nullable().optional(),
    measuredValue: z.number().finite().nullable().optional(),
    textValue: z.string().max(2000).nullable().optional(),
  })
  .refine((v) => Object.values(v).some((value) => value !== undefined), 'Nothing to change')

const SAVED_SELECT = {
  id: true,
  condition: true,
  notes: true,
  measuredValue: true,
  textValue: true,
  imageUrls: true,
} as const

const tidy = (text: string | null | undefined) =>
  text === undefined ? undefined : text?.trim() || null

/** Saves what the request names on one check, and leaves the rest as it is. */
export async function saveCheck(
  request: Request,
  inspection: TechInspection,
  itemId: string
): Promise<NextResponse> {
  const parsed = checkSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return apiError(400, 'invalid_request', 'That is not a change to a check.')
  const { condition, notes, measuredValue, textValue } = parsed.data

  const item = await db.inspectionItem.findFirst({
    where: { id: itemId, inspectionId: inspection.id },
    select: { allowNotApplicable: true, inputType: true, choices: true },
  })
  if (!item) return apiError(404, 'not_found', 'That check is not on this inspection.')
  if (inspection.status === 'completed') return completedAnswer()
  if (condition === 'dangerous' && inspection.scale === 'basic') {
    return apiError(400, 'invalid_request', 'This checklist has no dangerous grade.')
  }
  if (condition === 'not_applicable' && !item.allowNotApplicable) {
    return apiError(400, 'invalid_request', 'This check cannot be left out as not applicable.')
  }
  if (item.inputType === 'choice' && textValue && !item.choices.includes(textValue)) {
    return apiError(400, 'invalid_request', 'That is not one of the answers to this check.')
  }

  // Only while the inspection is open, asked in the write itself: the desk
  // may complete it between the look above and here.
  const saved = await db.inspectionItem.updateMany({
    where: {
      id: itemId,
      inspectionId: inspection.id,
      inspection: { status: { not: 'completed' } },
    },
    data: { condition, notes: tidy(notes), measuredValue, textValue: tidy(textValue) },
  })
  if (saved.count === 0) return completedAnswer()
  const now = await db.inspectionItem.findFirst({ where: { id: itemId }, select: SAVED_SELECT })
  return apiOk({ item: now })
}

const uploadIdSchema = z.string().uuid()

/**
 * The stored name of an upload the app may send twice: the same for the same
 * upload of the same record, and nobody else's. Made up when the app sent no
 * id of its own, which makes every request a new file.
 */
function uploadName(recordId: string, uploadId: FormDataEntryValue | null): string {
  const parsed = uploadIdSchema.safeParse(uploadId)
  if (!parsed.success) return crypto.randomUUID()
  // Shaped as the uuid any upload is named by: the sweep of unused files
  // only ever considers those (lib/files/manager.ts).
  return crypto
    .createHash('sha256')
    .update(`${recordId}:${parsed.data.toLowerCase()}`)
    .digest('hex')
    .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/, '$1-$2-$3-$4-$5')
}

const urlOf = (organizationId: string, filename: string) =>
  `/api/protected/files/${organizationId}/services/${filename}`

/** A photo as evidence of one check. Multipart: `file`, and `uploadId`, a uuid that makes a repeat harmless. */
export async function addCheckPhoto(
  request: Request,
  ctx: ApiAuthContext,
  inspection: TechInspection,
  itemId: string
): Promise<NextResponse> {
  const item = await db.inspectionItem.findFirst({
    where: { id: itemId, inspectionId: inspection.id },
    select: { id: true, imageUrls: true },
  })
  if (!item) return apiError(404, 'not_found', 'That check is not on this inspection.')

  try {
    assertContentLength(request, MAX_CHECKIN_PHOTO_BYTES + 1024 * 1024)
  } catch {
    return apiError(413, 'invalid_request', PHOTO_REFUSALS.tooLarge)
  }
  const form = await request.formData().catch(() => null)
  const name = uploadName(item.id, form?.get('uploadId') ?? null)
  const known = urlOf(ctx.organizationId, `${name}.jpg`)
  // Asked before anything else: a repeat of a photo that did arrive is a yes,
  // also when the inspection was completed since.
  if (item.imageUrls.includes(known)) return apiOk({ url: known, imageUrls: item.imageUrls })
  if (inspection.status === 'completed') return completedAnswer()

  const full = () =>
    apiError(409, 'conflict', `A check can have at most ${INSPECTION_ITEM_PHOTO_LIMIT} photos.`, {
      reason: 'limit',
    })
  if (item.imageUrls.length >= INSPECTION_ITEM_PHOTO_LIMIT) return full()

  const saved = await saveCheckinPhoto(ctx.organizationId, form?.get('file') ?? null, name)
  if ('refused' in saved) return apiError(400, 'invalid_request', PHOTO_REFUSALS[saved.refused])

  let imageUrls: string[] | 'full' | 'closed'
  try {
    imageUrls = await db.$transaction(async (tx) => {
      // Appended under the row lock, so the desk's photos and this one each
      // land, the limit holds against both, and a repeat finds the first.
      await tx.$queryRaw`SELECT id FROM "public"."inspection_items" WHERE id = ${item.id} FOR UPDATE`
      const current = await tx.inspectionItem.findFirst({
        where: { id: item.id },
        select: { imageUrls: true, inspection: { select: { status: true } } },
      })
      if (current?.imageUrls.includes(saved.url)) return current.imageUrls
      if (!current || current.inspection.status === 'completed') return 'closed' as const
      if (current.imageUrls.length >= INSPECTION_ITEM_PHOTO_LIMIT) return 'full' as const
      const updated = await tx.inspectionItem.update({
        where: { id: item.id },
        data: { imageUrls: { push: saved.url } },
        select: { imageUrls: true, inspectionId: true },
      })
      return updated.imageUrls
    })
  } catch (err) {
    await discardUnsavedUpload(ctx.organizationId, 'services', saved.filename)
    throw err
  }
  if (imageUrls === 'closed' || imageUrls === 'full') {
    await discardUnsavedUpload(ctx.organizationId, 'services', saved.filename)
    return imageUrls === 'full' ? full() : completedAnswer()
  }

  await logPhoneFile(ctx, inspection, 'inspection.photo_added', item.id)
  return apiOk({ url: saved.url, imageUrls }, 201)
}

/** `?url=` names the photo to take off the check. One already gone is a success. */
export async function removeCheckPhoto(
  request: Request,
  ctx: ApiAuthContext,
  inspection: TechInspection,
  itemId: string
): Promise<NextResponse> {
  const url = new URL(request.url).searchParams.get('url') ?? ''
  if (!url) return apiError(400, 'invalid_request', 'Say which photo to remove.')
  const item = await db.inspectionItem.findFirst({
    where: { id: itemId, inspectionId: inspection.id },
    select: { id: true },
  })
  if (!item) return apiError(404, 'not_found', 'That check is not on this inspection.')
  if (inspection.status === 'completed') return completedAnswer()

  const { imageUrls, removed } = await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "public"."inspection_items" WHERE id = ${item.id} FOR UPDATE`
    const current = await tx.inspectionItem.findFirst({
      where: { id: item.id },
      select: { imageUrls: true },
    })
    const before = current?.imageUrls ?? []
    const next = before.filter((u) => u !== url)
    if (next.length === before.length) return { imageUrls: before, removed: false }
    await tx.inspectionItem.update({
      where: { id: item.id },
      data: { imageUrls: next },
      select: { inspectionId: true },
    })
    return { imageUrls: next, removed: true }
  })
  // Only a photo this check had, and only once the row no longer names it.
  if (removed) {
    await releaseFiles([url], {
      organizationId: ctx.organizationId,
      reason: 'inspection photo removed',
    })
  }
  return apiOk({ imageUrls })
}

const PDF_TYPE = 'application/pdf'
/** A scanned report of many pages fits well inside this, as for a job's documents. */
const MAX_DOCUMENT_BYTES = 25 * 1024 * 1024

const FILE_SELECT = {
  id: true,
  fileName: true,
  fileUrl: true,
  fileType: true,
  fileSize: true,
  category: true,
  description: true,
  createdAt: true,
} as const

type InspectionFile = {
  id: string
  fileName: string
  fileUrl: string
  fileType: string
  fileSize: number
  category: string
  description: string | null
  createdAt: Date
}

/**
 * A photo or a PDF filed on the inspection as a whole: the odometer, a
 * diagnostic printout, a signed form. Open after completion too, as on the
 * desk, because paperwork comes back later than the car leaves.
 */
export async function addInspectionFile(
  request: Request,
  ctx: ApiAuthContext,
  inspection: TechInspection
): Promise<NextResponse> {
  try {
    assertContentLength(request, MAX_CHECKIN_PHOTO_BYTES + 1024 * 1024)
  } catch {
    return apiError(413, 'invalid_request', 'That file is too large.')
  }
  const form = await request.formData().catch(() => null)
  const file = form?.get('file') ?? null
  if (!(file instanceof File)) return apiError(400, 'invalid_request', 'No file was attached.')
  const pdf = file.type === PDF_TYPE
  const category = pdf ? 'document' : 'image'
  const name = uploadName(inspection.id, form?.get('uploadId') ?? null)
  const url = urlOf(ctx.organizationId, `${name}.${pdf ? 'pdf' : 'jpg'}`)

  const known = await db.inspectionAttachment.findFirst({
    where: { inspectionId: inspection.id, fileUrl: url },
    select: FILE_SELECT,
  })
  if (known) return apiOk({ file: known })

  const limit = INSPECTION_ATTACHMENT_LIMITS[category]
  const count = await db.inspectionAttachment.count({
    where: { inspectionId: inspection.id, category },
  })
  if (count >= limit) {
    return apiError(
      409,
      'conflict',
      `An inspection can have at most ${limit} ${pdf ? 'documents' : 'photos'}.`,
      { reason: 'limit' }
    )
  }

  let stored: { filename: string; size: number }
  if (pdf) {
    if (file.size === 0) return apiError(400, 'invalid_request', 'That file is empty.')
    if (file.size > MAX_DOCUMENT_BYTES) {
      return apiError(400, 'invalid_request', 'That file is too large. Keep it under 25 MB.')
    }
    const bytes = new Uint8Array(await file.arrayBuffer())
    // The signature, within the first kilobyte as readers accept it. A file
    // that only claims the type is not kept as one.
    if (!Buffer.from(bytes.subarray(0, 1024)).toString('latin1').includes('%PDF-')) {
      return apiError(400, 'invalid_request', 'That file is not a PDF we can read.')
    }
    const filename = `${name}.pdf`
    const dir = path.join(uploadsRoot(), ctx.organizationId, 'services')
    await mkdir(dir, { recursive: true })
    await writeFile(path.join(dir, filename), bytes)
    stored = { filename, size: bytes.length }
  } else {
    const saved = await saveCheckinPhoto(ctx.organizationId, file, name)
    if ('refused' in saved) return apiError(400, 'invalid_request', PHOTO_REFUSALS[saved.refused])
    stored = saved
  }

  // The app stores a file under a name of its own until it is sent, and says
  // here what the technician knew it as.
  const named = form?.get('name')
  const original = (typeof named === 'string' && named.trim()) || file.name
  const label = (original || (pdf ? 'document' : 'photo')).replace(/\.[^.]*$/, '').slice(0, 190)
  const description = form?.get('description')
  let added: { file: InspectionFile; repeat: boolean }
  try {
    added = await db.$transaction(async (tx) => {
      // One at a time per inspection, so a repeat sent while the first is
      // still being filed finds it instead of filing it again.
      await tx.$queryRaw`SELECT id FROM "public"."inspections" WHERE id = ${inspection.id} FOR UPDATE`
      const first = await tx.inspectionAttachment.findFirst({
        where: { inspectionId: inspection.id, fileUrl: url },
        select: FILE_SELECT,
      })
      if (first) return { file: first, repeat: true }
      const file = await tx.inspectionAttachment.create({
        data: {
          fileName: `${label}.${pdf ? 'pdf' : 'jpg'}`,
          fileUrl: url,
          fileType: pdf ? PDF_TYPE : 'image/jpeg',
          fileSize: stored.size,
          category,
          description:
            typeof description === 'string' ? description.trim().slice(0, 500) || null : null,
          // Paperwork is not shown to the customer until the workshop has
          // looked at it; a photo is, as one added at the desk.
          includeInReport: !pdf,
          inspectionId: inspection.id,
        },
        select: { ...FILE_SELECT, inspectionId: true },
      })
      const { inspectionId: _, ...shown } = file
      return { file: shown, repeat: false }
    })
  } catch (err) {
    await discardUnsavedUpload(ctx.organizationId, 'services', stored.filename)
    throw err
  }
  if (added.repeat) return apiOk({ file: added.file })

  await logPhoneFile(ctx, inspection, 'inspection.file_added')
  return apiOk({ file: added.file }, 201)
}

/** Removes a file; the bytes go only when nothing else still points at them. */
export async function removeInspectionFile(
  ctx: ApiAuthContext,
  inspection: TechInspection,
  fileId: string
): Promise<NextResponse> {
  const file = await db.inspectionAttachment.findFirst({
    where: { id: fileId, inspectionId: inspection.id },
    select: { id: true, fileUrl: true },
  })
  if (!file) return apiError(404, 'not_found', 'That file is not on this inspection.')
  await db.inspectionAttachment.delete({ where: { id: file.id } })
  await releaseFiles([file.fileUrl], {
    organizationId: ctx.organizationId,
    reason: 'inspection file deleted',
  })
  return apiOk({ removed: true })
}

async function logPhoneFile(
  ctx: ApiAuthContext,
  inspection: TechInspection,
  action: 'inspection.photo_added' | 'inspection.file_added',
  itemId?: string
) {
  await logAudit(ctx, {
    action,
    entity: 'Inspection',
    entityId: inspection.id,
    details: {
      key: 'inspection_phoneUpload',
      params: { ref: inspection.vehicle.licensePlate || inspection.id },
    },
    metadata: { inspectionId: inspection.id, itemId, via: 'tech-inspection' },
  })
}
