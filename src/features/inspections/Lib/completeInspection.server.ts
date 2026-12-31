import 'server-only'
import type { Prisma } from '@/generated/prisma/client'
import { db, type TxClient } from '@/lib/db'
import { notificationBus } from '@/lib/notification-bus'
import { loadMarkTypeRows } from '@/features/condition-map/Lib/loadMarks.server'
import {
  ensureAssetSnapshot,
  ensureDesignSnapshot,
} from '@/features/invoice-designer/Lib/designSnapshots'
import {
  inspectorUserId,
  memberSignatureDataUri,
} from '@/features/signatures/Lib/memberSignature.server'
import { liveCertificateDesign } from '../Pdf/certificateDesign'
import { type CompletionBlocker, findCompletionBlockers, summariseBlockers } from './completion'

/**
 * Finishing an inspection, and taking it up again.
 *
 * The web's actions and the technician app's API both finish one here after
 * their own sign-in and permission checks, so the certificate carries the
 * same inspector, design, signature and kinds of mark whichever screen
 * finished it. Nothing here revalidates a page; the caller does.
 */

/** Checks still outstanding; carries which, so a screen can lead to them. */
export class InspectionBlockedError extends Error {
  constructor(readonly blockers: CompletionBlocker[]) {
    super(summariseBlockers(blockers))
    this.name = 'InspectionBlockedError'
  }
}

const OUTSTANDING_SELECT = {
  id: true,
  name: true,
  code: true,
  condition: true,
  required: true,
  photoRequired: true,
  imageUrls: true,
} as const

type CheckState = Prisma.InspectionItemGetPayload<{ select: typeof OUTSTANDING_SELECT }>

function assertComplete(items: CheckState[]) {
  const blockers = findCompletionBlockers(
    items.map(({ imageUrls, ...item }) => ({ ...item, photoCount: imageUrls.length }))
  )
  if (blockers.length > 0) throw new InspectionBlockedError(blockers)
}

/** Where a vehicle's inspection date comes from when the workshop set it. */
const OWN_DATE_SOURCES = ['manual', 'inspection']

/**
 * The next test date picked on the inspection becomes the vehicle's inspection
 * date, which is what the inspection reminders are drawn from. A date a
 * vehicle registry supplied stays as it is, and so does the date of a newer
 * inspection when an old one is corrected and completed again.
 */
async function saveNextTestOnVehicle(
  tx: TxClient,
  inspection: { vehicleId: string; organizationId: string; createdAt: Date; nextTestDue: Date }
) {
  const { vehicleId, organizationId, createdAt, nextTestDue: dueAt } = inspection
  const newer = await tx.inspection.findFirst({
    where: {
      vehicleId,
      organizationId,
      status: 'completed',
      nextTestDue: { not: null },
      createdAt: { gt: createdAt },
    },
    select: { id: true },
  })
  if (newer) return

  // 'manual' like a date typed on the vehicle: the form then lets it be edited.
  const { count } = await tx.vehicleInspectionStatus.updateMany({
    where: {
      vehicleId,
      organizationId,
      OR: [{ source: { in: OWN_DATE_SOURCES } }, { dueAt: null }],
    },
    data: { dueAt, source: 'manual', lastError: null },
  })
  if (count > 0) return
  // No row yet, or a registry's own date, which the skip leaves alone.
  await tx.vehicleInspectionStatus.createMany({
    data: [{ vehicleId, organizationId, dueAt, source: 'manual', found: true }],
    skipDuplicates: true,
  })
}

export async function finishInspection(
  organizationId: string,
  userId: string,
  id: string
): Promise<{ vehicleId: string }> {
  const inspection = await db.inspection.findFirst({
    where: { id, organizationId },
    include: {
      technician: { select: { name: true } },
      items: { select: OUTSTANDING_SELECT, orderBy: { sortOrder: 'asc' } },
    },
  })
  if (!inspection) throw new Error('Inspection not found')
  // Completed already, on another screen or by a second press. It keeps the
  // day, the design and the signature it was issued with.
  if (inspection.status === 'completed') return { vehicleId: inspection.vehicleId }

  // Enforced here, not only in the form: a template marking a check
  // mandatory, or requiring a photo of a defect, is a promise the report
  // makes to whoever reads it. A client-side warning alone would let a
  // report be issued that quietly breaks it.
  assertComplete(inspection.items)

  // Annex IV(i) wants the tester named on the certificate. Snapshot it now so
  // the record stays accurate if the technician later leaves or is renamed.
  let inspectorName = inspection.inspectorName ?? inspection.technician?.name ?? null
  if (!inspectorName) {
    const user = await db.user.findUnique({ where: { id: userId }, select: { name: true } })
    inspectorName = user?.name ?? null
  }

  // The certificate design as it is today, frozen onto the inspection the
  // way an issued invoice freezes its design: a design edited next year
  // must not relabel a certificate a customer already holds. A workshop
  // that has never designed one freezes the default (Regulatory) design.
  const settingRows = await db.appSetting.findMany({
    where: { organizationId, key: { startsWith: 'certificate.' } },
    select: { key: true, value: true },
  })
  const certificateSettings: Record<string, string> = {}
  for (const row of settingRows) certificateSettings[row.key] = row.value
  const liveDesign = liveCertificateDesign(certificateSettings)
  const designSnapshotId = await ensureDesignSnapshot(organizationId, liveDesign)

  // The inspector's signature, frozen with the design for the same reason.
  const signatureDataUri = await memberSignatureDataUri(
    organizationId,
    await inspectorUserId(inspection, userId)
  )
  const signatureSnapshotId = signatureDataUri
    ? await ensureAssetSnapshot(organizationId, signatureDataUri)
    : null

  // The kinds of mark as the workshop has them now, for the same reason
  // as the design: a kind renamed later never changes this certificate.
  const markTypesSnapshot = await loadMarkTypeRows(organizationId)

  await db.$transaction(async (tx) => {
    // Asked again with the inspection held, which a phone changing a check
    // waits for: a photo taken off while the certificate was being put
    // together would leave it without the evidence it was issued on.
    await tx.$queryRaw`SELECT id FROM "public"."inspections" WHERE id = ${id} FOR UPDATE`
    assertComplete(
      await tx.inspectionItem.findMany({
        where: { inspectionId: id },
        select: OUTSTANDING_SELECT,
        orderBy: { sortOrder: 'asc' },
      })
    )
    await tx.inspection.updateMany({
      where: { id, organizationId, status: { not: 'completed' } },
      data: {
        status: 'completed',
        completedAt: new Date(),
        designSnapshotId,
        signatureSnapshotId,
        markTypesSnapshot,
        ...(inspection.inspectorName ? {} : { inspectorName }),
      },
    })
    if (inspection.nextTestDue) {
      await saveNextTestOnVehicle(tx, {
        vehicleId: inspection.vehicleId,
        organizationId,
        createdAt: inspection.createdAt,
        nextTestDue: inspection.nextTestDue,
      })
    }
  })

  notificationBus.emit('workboard', {
    type: 'job_status_changed',
    organizationId,
    inspectionId: id,
    status: 'completed',
  })

  return { vehicleId: inspection.vehicleId }
}

/**
 * Puts a completed inspection back into progress so its checks can be edited.
 *
 * The certificate snapshot is left alone: the inspector, certificate number and
 * next-test date stay as recorded, since reopening is usually a correction
 * rather than a fresh test. `completedAt` is cleared, so the result reverts to
 * in-progress until it is completed again.
 */
export async function takeUpInspection(
  organizationId: string,
  id: string
): Promise<{ vehicleId: string }> {
  const inspection = await db.inspection.findFirst({
    where: { id, organizationId },
    select: { id: true, status: true, vehicleId: true },
  })
  if (!inspection) throw new Error('Inspection not found')
  if (inspection.status !== 'completed') {
    throw new Error('This inspection is already in progress')
  }

  await db.inspection.updateMany({
    where: { id, organizationId },
    data: { status: 'in_progress', completedAt: null },
  })

  notificationBus.emit('workboard', {
    type: 'job_status_changed',
    organizationId,
    inspectionId: id,
    status: 'in_progress',
  })

  return { vehicleId: inspection.vehicleId }
}
