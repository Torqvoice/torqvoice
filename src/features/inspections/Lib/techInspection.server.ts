import 'server-only'
import type { InspectionWhereInput } from '@/generated/prisma/models'
import { db } from '@/lib/db'
import type { ApiAuthContext } from '@/lib/with-api-auth'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'
import { apiFleetNumber, isFleetNumberEnabled } from '@/features/vehicles/Lib/fleetNumberSetting'
import { jobScopeFor, onJobWhere } from '@/features/workboard/Lib/jobTeam'
import type { AppMap } from '@/features/condition-map/Lib/appMarks.server'
import { publishRecordChange } from '@/lib/realtime/publish.server'
import { INSPECTION_ATTACHMENT_LIMITS, INSPECTION_ITEM_PHOTO_LIMIT } from './attachmentLimits'
import { commonDefectNotes } from './commonDefectNotes.server'
import { type SeverityScale, countConditions, deriveTestResult } from './conditions'
import { type DefectSeverity, isDefectSeverity, rankSuggestions } from './defectCatalogue'
import { loadInspectionLibrary } from './inspectionLibrary'

/**
 * Inspections as the technician app reads them.
 *
 * Whose they are: an inspection is on a technician's list when it is assigned
 * to them, or is the work of a job they are on (as its technician or helping).
 * An owner or an admin may open any in the workshop, as with jobs. The routes
 * ask for the same right as the rest of the app's work on a job: doing the
 * inspection a job was booked for is that job's work, not a right over the
 * workshop's inspections.
 */

/** Theirs: assigned to them, or on a job they are on. */
function mineWhere(technicianIds: string[]): InspectionWhereInput {
  return {
    OR: [
      { technicianId: { in: technicianIds } },
      { serviceRecords: { some: onJobWhere(technicianIds) } },
    ],
  }
}

export function inspectionScopeFor(ctx: {
  isAdmin: boolean
  technicianIds: string[]
}): InspectionWhereInput {
  return ctx.isAdmin ? {} : mineWhere(ctx.technicianIds)
}

export interface TechInspection {
  id: string
  status: string
  mileage: number | null
  scale: SeverityScale
  createdAt: Date
  vehicle: { id: string; bodyType: string | null; licensePlate: string | null }
}

const scaleOf = (own: string | null, template: string): SeverityScale =>
  (own ?? template) === 'basic' ? 'basic' : 'eu'

/**
 * The inspection a request is about, when it is theirs. Null otherwise, so
 * the route answers "not on your list" rather than saying which.
 */
export async function techInspectionFor(
  ctx: ApiAuthContext,
  id: string
): Promise<TechInspection | null> {
  const row = await db.inspection.findFirst({
    where: { id, organizationId: ctx.organizationId, ...inspectionScopeFor(ctx) },
    select: {
      id: true,
      status: true,
      mileage: true,
      severityScale: true,
      createdAt: true,
      template: { select: { severityScale: true } },
      vehicle: { select: { id: true, bodyType: true, licensePlate: true } },
    },
  })
  if (!row) return null
  return {
    id: row.id,
    status: row.status,
    mileage: row.mileage,
    scale: scaleOf(row.severityScale, row.template.severityScale),
    createdAt: row.createdAt,
    vehicle: row.vehicle,
  }
}

/** The condition map of one of an inspection's checks, when it is theirs and has one. */
export async function inspectionMapFor(
  ctx: ApiAuthContext,
  id: string,
  itemId: string
): Promise<(AppMap & { vehicle: TechInspection['vehicle'] }) | null> {
  const inspection = await techInspectionFor(ctx, id)
  if (!inspection) return null
  const item = await db.inspectionItem.findFirst({
    where: { id: itemId, inspectionId: inspection.id, inputType: 'condition_map' },
    select: { id: true },
  })
  if (!item) return null
  return {
    vehicle: inspection.vehicle,
    sheet: {
      vehicleId: inspection.vehicle.id,
      inspectionId: inspection.id,
      inspectionItemId: item.id,
      serviceRecordId: null,
    },
    scope: {
      inspectionId: inspection.id,
      inspectionItemId: item.id,
      openedAt: inspection.createdAt,
    },
    via: 'tech-inspection',
    notHere: 'That mark is not on this check.',
    announce: () =>
      publishRecordChange({
        kind: 'inspection',
        id: inspection.id,
        organizationId: ctx.organizationId,
        hint: 'conditionMarks',
      }),
  }
}

/** What a list or a job says about an inspection without opening it. */
export interface InspectionSummary {
  id: string
  status: string
  /** The checklist's name. */
  name: string
  scale: SeverityScale
  /** Checks in all, and how many are graded. */
  total: number
  inspected: number
  attention: number
  fail: number
  dangerous: number
  /** What the grades so far come to: see deriveTestResult. */
  result: ReturnType<typeof deriveTestResult>
  completedAt: Date | null
}

const SUMMARY_SELECT = {
  id: true,
  status: true,
  severityScale: true,
  completedAt: true,
  template: { select: { name: true, severityScale: true } },
} as const

interface SummaryRow {
  id: string
  status: string
  severityScale: string | null
  completedAt: Date | null
  template: { name: string; severityScale: string }
}

/** Counted in one query for the whole list, not one per inspection. */
async function summarise(rows: SummaryRow[]): Promise<Map<string, InspectionSummary>> {
  const byId = new Map<string, InspectionSummary>()
  if (rows.length === 0) return byId
  const grades = await db.inspectionItem.groupBy({
    by: ['inspectionId', 'condition'],
    where: { inspectionId: { in: rows.map((r) => r.id) } },
    _count: { _all: true },
  })
  for (const row of rows) {
    const items = grades
      .filter((g) => g.inspectionId === row.id)
      .flatMap((g) => Array.from({ length: g._count._all }, () => ({ condition: g.condition })))
    const counts = countConditions(items)
    byId.set(row.id, {
      id: row.id,
      status: row.status,
      name: row.template.name,
      scale: scaleOf(row.severityScale, row.template.severityScale),
      total: counts.total,
      inspected: counts.inspected,
      attention: counts.attention,
      fail: counts.fail,
      dangerous: counts.dangerous,
      result: deriveTestResult(items),
      completedAt: row.completedAt,
    })
  }
  return byId
}

/** Summaries of the inspections some jobs are the work of, by inspection id. */
export async function inspectionSummaries(
  organizationId: string,
  ids: (string | null | undefined)[]
): Promise<Map<string, InspectionSummary>> {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))]
  if (wanted.length === 0) return new Map()
  const rows = await db.inspection.findMany({
    where: { id: { in: wanted }, organizationId },
    select: SUMMARY_SELECT,
  })
  return summarise(rows)
}

/** An inspection nobody has touched for this long is not today's work. */
const LIST_DAYS = 60

/**
 * The technician's own unfinished inspections, newest first. `jobId` is the
 * job each is the work of, when that is a job they can open: the app shows
 * those on the job and lists the others by themselves. One the board has
 * planned for a later day is not on the list until then.
 */
export async function openInspections(ctx: ApiAuthContext, until: Date, now = new Date()) {
  const since = new Date(now.getTime() - LIST_DAYS * 24 * 60 * 60 * 1000)
  const rows = await db.inspection.findMany({
    where: {
      organizationId: ctx.organizationId,
      status: { not: 'completed' },
      AND: [
        mineWhere(ctx.technicianIds),
        {
          OR: [
            { startDateTime: null, createdAt: { gte: since } },
            { startDateTime: { gte: since, lt: until } },
          ],
        },
      ],
    },
    select: {
      ...SUMMARY_SELECT,
      createdAt: true,
      startDateTime: true,
      vehicle: {
        select: { id: true, make: true, model: true, year: true, licensePlate: true },
      },
      serviceRecords: {
        where: jobScopeFor(ctx),
        select: { id: true },
        orderBy: { createdAt: 'desc' },
        take: 1,
      },
    },
    orderBy: { createdAt: 'desc' },
    take: 50,
  })
  const summaries = await summarise(rows)
  return rows.flatMap((row) => {
    const summary = summaries.get(row.id)
    if (!summary) return []
    return [
      {
        ...summary,
        createdAt: row.createdAt,
        scheduledFor: row.startDateTime,
        vehicle: row.vehicle,
        jobId: row.serviceRecords[0]?.id ?? null,
      },
    ]
  })
}

/** More phrases than this under one check is a list to scroll, not a help. */
const MAX_SUGGESTIONS = 40

/**
 * One inspection with everything the technician needs to do it: the vehicle,
 * every check with what is recorded on it and the phrases offered for it, and
 * the files. The phrases come ready in the reader's language, so the app
 * carries no catalogue of its own that could fall behind the web's.
 */
export async function loadTechInspection(ctx: ApiAuthContext, id: string, locale: string) {
  const { organizationId } = ctx
  const row = await db.inspection.findFirst({
    where: { id, organizationId, ...inspectionScopeFor(ctx) },
    select: {
      id: true,
      status: true,
      mileage: true,
      notes: true,
      severityScale: true,
      country: true,
      createdAt: true,
      completedAt: true,
      inspectorName: true,
      template: {
        select: { name: true, severityScale: true, country: true, standard: true },
      },
      technician: { select: { name: true } },
      vehicle: {
        select: {
          id: true,
          make: true,
          model: true,
          year: true,
          licensePlate: true,
          vin: true,
          fleetNumber: true,
          mileage: true,
        },
      },
      serviceRecords: {
        where: jobScopeFor(ctx),
        select: { id: true, title: true, status: true },
        orderBy: { createdAt: 'desc' },
        take: 1,
      },
      items: { orderBy: { sortOrder: 'asc' } },
      attachments: {
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          fileName: true,
          fileUrl: true,
          fileType: true,
          fileSize: true,
          category: true,
          description: true,
          createdAt: true,
        },
      },
      // What the customer asked to have priced, from their link.
      quoteRequests: {
        where: { status: 'pending' },
        select: { selectedItemIds: true },
        orderBy: { createdAt: 'desc' },
        take: 1,
      },
    },
  })
  if (!row) return null

  const scale = scaleOf(row.severityScale, row.template.severityScale)
  const done = row.status === 'completed'
  const [serviceTypeRow, fleetNumberOn, lib, history, markRows] = await Promise.all([
    db.appSetting.findFirst({
      where: { organizationId, key: SETTING_KEYS.SERVICE_TYPE },
      select: { value: true },
    }),
    isFleetNumberEnabled(organizationId),
    loadInspectionLibrary(locale),
    done
      ? Promise.resolve<Awaited<ReturnType<typeof commonDefectNotes>>>({})
      : commonDefectNotes(organizationId, row.id),
    db.conditionMark.groupBy({
      by: ['inspectionItemId'],
      where: {
        organizationId,
        inspectionId: row.id,
        // One a later visit drew again is still this sheet's own.
        OR: [{ resolvedAt: null }, { carriedToId: { not: null } }],
      },
      _count: { _all: true },
    }),
  ])
  const marks = new Map(markRows.map((m) => [m.inspectionItemId, m._count._all]))
  const requested = new Set(row.quoteRequests[0]?.selectedItemIds ?? [])

  return {
    id: row.id,
    status: row.status,
    name: row.template.name,
    scale,
    country: row.country ?? row.template.country ?? null,
    mileage: row.mileage,
    notes: row.notes,
    createdAt: row.createdAt,
    completedAt: row.completedAt,
    /** Who the certificate names, once finished; until then, whose it is. */
    inspector: row.inspectorName ?? row.technician?.name ?? null,
    serviceType: serviceTypeRow?.value === 'marine' ? 'marine' : 'automotive',
    vehicle: apiFleetNumber(row.vehicle, fleetNumberOn),
    job: row.serviceRecords[0] ?? null,
    limits: {
      photosPerCheck: INSPECTION_ITEM_PHOTO_LIMIT,
      photos: INSPECTION_ATTACHMENT_LIMITS.image,
      documents: INSPECTION_ATTACHMENT_LIMITS.document,
    },
    files: row.attachments,
    items: row.items.map((item) => ({
      id: item.id,
      section: item.section,
      sectionCode: item.sectionCode,
      name: item.name,
      code: item.code,
      description: item.description,
      inputType: item.inputType,
      unit: item.unit,
      minValue: item.minValue,
      maxValue: item.maxValue,
      choices: item.choices,
      required: item.required,
      photoRequired: item.photoRequired,
      allowNotApplicable: item.allowNotApplicable,
      defaultSeverity: item.defaultSeverity,
      condition: item.condition,
      notes: item.notes,
      measuredValue: item.measuredValue,
      textValue: item.textValue,
      imageUrls: item.imageUrls,
      /** On its drawing, for a check that has one. */
      markCount: marks.get(item.id) ?? 0,
      quoteRequested: requested.has(item.id),
      suggestions: done
        ? []
        : rankSuggestions(
            { ...item, standard: row.template.standard },
            {
              scale,
              lib,
              history: (history[item.name] ?? []).filter(
                (h): h is { text: string; severity: DefectSeverity } => isDefectSeverity(h.severity)
              ),
            }
          )
            .slice(0, MAX_SUGGESTIONS)
            .map((s) => ({
              text: s.text,
              // A phrase the workshop set up itself has no grade of its own:
              // it takes the one the technician chose.
              severity: s.source === 'workshop' ? null : s.severity,
              source: s.source,
            })),
    })),
  }
}
