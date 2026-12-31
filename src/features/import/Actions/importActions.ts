'use server'

import { isFleetNumberEnabled } from '@/features/vehicles/Lib/fleetNumberSetting'
import {
  deleteCustomFieldValuesOf,
  workOrderIdsOfVehicles,
} from '@/features/custom-fields/Lib/deleteCustomFieldValues'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import {
  assertHistoryStaysPrivate,
  keepHistoryWithOwner,
} from '@/features/vehicles/Lib/ownerHistory.server'
import { db, type TxClient } from '@/lib/db'
import { withAuth } from '@/lib/with-auth'
import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { FeatureGatedError, getFeatures } from '@/lib/features'
import { countCustomersTowardLimit } from '@/lib/customer-limit'
import { aiClient, aiFailure } from '@/lib/ai'
import { demoGuard } from '@/lib/demo'
import { refusalText } from '@/lib/refusal-text.server'
import { type ImportEntity, type ImportFieldOptions, fieldsFor } from '../Lib/fields'
import { canImportAnything } from '../Lib/importAccess.server'
import { permissionsFor } from '../Lib/permissions'
import {
  type DuplicateRule,
  type ExistingData,
  type ImportOptions,
  type ImportPlan,
  type PlanSummary,
  type RowAction,
  type RowIssue,
  type RowPlan,
  planImport,
} from '../Lib/pipeline'
import {
  type ImportProgress,
  discardStagedImport,
  readImportProgress,
  readStagedImport,
  writeImportProgress,
} from '../Lib/staging'
import type { ColumnMapping } from '../Lib/suggest'
import {
  type DateFormat,
  type DecimalSeparator,
  detectDateFormat,
  detectDecimalSeparator,
} from '../Lib/normalize'
import { releaseFiles } from '@/lib/files/manager'
import {
  applyJobReading,
  jobReadingDate,
  READING_SET_BY_HAND,
} from '@/features/vehicles/Lib/vehicleReading'
import { escapeHtml } from '@/features/email/Render/escape'
import { organizationTranslator } from '@/i18n/organization-translator'
import { serviceRecordFileUrls, vehicleFileUrls } from '@/lib/files/collect'
import { holdForDelete } from '@/features/vehicles/Lib/holdForDelete.server'
import { returnPartsOfDeletedJobs } from '@/features/inventory/Lib/returnPartsOfDeletedJobs'
import { onInventoryChanged } from '@/features/inventory/Lib/onInventoryChanged'
import { assertImportCanBeUndone } from '@/features/invoices/Lib/wentOutInvoices.server'
import { isTypeKeyEnabled } from '@/features/vehicles/Lib/typeKeySetting'
import { isCustomerReferenceEnabled } from '@/features/customer-reference/Lib/referenceSetting'

// ── Input shapes ──────────────────────────────────────────────────────────────

const entitySchema = z.enum(['customers', 'vehicles', 'services'])
const mappingSchema = z.record(z.string().regex(/^\d+$/), z.string())
const optionsSchema = z.object({
  entity: entitySchema,
  dateFormat: z.enum(['auto', 'DMY', 'MDY', 'YMD']),
  decimalSeparator: z.enum(['auto', '.', ',']),
  defaultCountryCode: z.string().max(6).nullable(),
  duplicates: z.enum(['skip', 'update', 'create']),
})
const overridesSchema = z.record(z.string().regex(/^\d+$/), z.enum(['create', 'update', 'skip']))
const tokenSchema = z.string().uuid()

const runInputSchema = z.object({
  token: tokenSchema,
  mapping: mappingSchema,
  options: optionsSchema,
  overrides: overridesSchema.default({}),
})
export type RunImportInput = z.infer<typeof runInputSchema>

/** Zod problems become a normal failed result instead of an exception on the client. */
function parseRun(raw: unknown): { input: RunImportInput } | { error: string } {
  const parsed = runInputSchema.safeParse(raw)
  if (parsed.success) return { input: parsed.data }
  return { error: parsed.error.issues[0]?.message ?? 'Invalid import request' }
}
const invalid = (error: string) => ({ success: false as const, error })

export type RowFilter = 'all' | 'create' | 'update' | 'skip' | 'error' | 'warning'
const PAGE_SIZE = 100

export interface PlanPage {
  rows: RowPlan[]
  total: number
  page: number
  pageSize: number
}

/** One reason rows cannot be imported, and how many rows it stops. */
export interface IssueCount {
  code: RowIssue['code']
  field?: string
  count: number
  /** The first spreadsheet row it happens on, so the user can find it. */
  firstRow: number
  /** The value on that row, when the issue is about one. */
  value?: string
}

export interface DryRunResult {
  summary: PlanSummary
  limit: { maxCustomers: number; remaining: number; exceeded: boolean } | null
  page: PlanPage
  /** Why rows cannot be imported, most common first. */
  issues: IssueCount[]
}

function countIssues(plan: ImportPlan): IssueCount[] {
  const counts = new Map<string, IssueCount>()
  for (const row of plan.rows) {
    if (row.action !== 'error') continue
    for (const issue of row.errors) {
      const key = `${issue.code}|${issue.field ?? ''}`
      const hit = counts.get(key)
      if (hit) hit.count++
      else
        counts.set(key, {
          code: issue.code,
          field: issue.field,
          count: 1,
          firstRow: row.index + 2,
          value: issue.value,
        })
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count)
}

export interface CommitResult {
  batchId: string
  created: number
  updated: number
  skipped: number
  failed: number
  /** Rows that failed at write time, with what went wrong. */
  failures: { index: number; issue: RowIssue }[]
}

/** Only the field keys the entity can carry survive; anything else is ignored. */
function sanitizeMapping(
  mapping: ColumnMapping,
  entity: ImportEntity,
  opts: ImportFieldOptions
): ColumnMapping {
  const allowed = new Set(fieldsFor(entity, opts).map((f) => f.key))
  const out: ColumnMapping = {}
  for (const [col, key] of Object.entries(mapping)) if (allowed.has(key)) out[col] = key
  return out
}

async function loadExisting(organizationId: string, entity: ImportEntity): Promise<ExistingData> {
  const [customers, vehicles, records] = await Promise.all([
    db.customer.findMany({
      where: { organizationId },
      select: { id: true, name: true, customerNumber: true, email: true, phone: true },
    }),
    entity === 'customers'
      ? Promise.resolve([])
      : db.vehicle.findMany({
          where: { organizationId },
          select: {
            id: true,
            make: true,
            model: true,
            year: true,
            vin: true,
            licensePlate: true,
            customerId: true,
          },
        }),
    entity === 'services'
      ? db.serviceRecord.findMany({
          where: { organizationId, invoiceNumber: { not: null } },
          select: { invoiceNumber: true },
        })
      : Promise.resolve([]),
  ])
  return {
    customers,
    vehicles,
    invoiceNumbers: records.map((r) => r.invoiceNumber).filter((n): n is string => Boolean(n)),
  }
}

function pageOf(plan: ImportPlan, page: number, filter: RowFilter): PlanPage {
  const rows = plan.rows.filter((r) => {
    if (filter === 'all') return true
    if (filter === 'warning') return r.warnings.length > 0
    return r.action === filter
  })
  const start = Math.max(0, page) * PAGE_SIZE
  return {
    rows: rows.slice(start, start + PAGE_SIZE),
    total: rows.length,
    page,
    pageSize: PAGE_SIZE,
  }
}

/**
 * The stand-in name for a job with no words in the file. It is stored on the
 * job, so it is in the workshop's language, not the language of whoever runs
 * the import.
 */
async function untitledServiceTitle(organizationId: string): Promise<string> {
  const t = await organizationTranslator(organizationId, 'dataImport')
  return t('placeholders.serviceTitle')
}

async function buildPlan(
  organizationId: string,
  input: RunImportInput
): Promise<{
  plan: ImportPlan
  staged: NonNullable<Awaited<ReturnType<typeof readStagedImport>>>
}> {
  const staged = await readStagedImport(organizationId, input.token)
  if (!staged) throw new Error('The uploaded file has expired. Upload it again.')
  // The permission was checked for the entity the caller named; the file
  // decides what is written, so the two have to agree.
  if (staged.entity !== input.options.entity) {
    throw new Error('The uploaded file is a different kind of import')
  }
  const options: ImportOptions = {
    ...input.options,
    entity: staged.entity,
    untitledServiceTitle:
      staged.entity === 'services' ? await untitledServiceTitle(organizationId) : undefined,
  }
  const mapping = sanitizeMapping(input.mapping, staged.entity, {
    typeKey: await isTypeKeyEnabled(organizationId),
    customerReference: await isCustomerReferenceEnabled(organizationId),
    fleetNumber: await isFleetNumberEnabled(organizationId),
  })
  const existing = await loadExisting(organizationId, staged.entity)
  const plan = planImport(staged.sheet.rows, mapping, options, existing, input.overrides)
  return { plan, staged }
}

async function customerLimit(organizationId: string, toCreate: number) {
  const features = await getFeatures(organizationId)
  const current = await countCustomersTowardLimit(organizationId)
  const remaining = Math.max(0, features.maxCustomers - current)
  return { maxCustomers: features.maxCustomers, remaining, exceeded: toCreate > remaining }
}

// ── Dry run ───────────────────────────────────────────────────────────────────

/**
 * Run the whole pipeline against the live database and report what would
 * happen, row by row, without writing anything. This is the wizard's preview
 * and it is exactly the plan the commit executes.
 */
export async function dryRunImport(raw: unknown, page = 0, filter: RowFilter = 'all') {
  const parsed = parseRun(raw)
  if ('error' in parsed) return invalid(parsed.error)
  const { input } = parsed
  return withAuth(
    async ({ organizationId }): Promise<DryRunResult> => {
      const { plan, staged } = await buildPlan(organizationId, input)
      const limit =
        plan.summary.customersToCreate > 0 || staged.entity === 'customers'
          ? await customerLimit(organizationId, plan.summary.customersToCreate)
          : null
      return {
        summary: plan.summary,
        limit,
        page: pageOf(plan, page, filter),
        issues: countIssues(plan),
      }
    },
    { requiredPermissions: permissionsFor(input.options.entity) }
  )
}

/** A page of the dry-run plan, for browsing and filtering without recomputing on the client. */
export async function getImportPlanPage(raw: unknown, page: number, filter: RowFilter) {
  const parsed = parseRun(raw)
  if ('error' in parsed) return invalid(parsed.error)
  const { input } = parsed
  return withAuth(
    async ({ organizationId }) => {
      const { plan } = await buildPlan(organizationId, input)
      return pageOf(plan, page, filter)
    },
    { requiredPermissions: permissionsFor(input.options.entity) }
  )
}

/** The whole plan as CSV, one line per spreadsheet row, so it can be checked before anything is written. */
export async function getImportReportCsv(raw: unknown) {
  const parsed = parseRun(raw)
  if ('error' in parsed) return invalid(parsed.error)
  const { input } = parsed
  return withAuth(
    async ({ organizationId }) => {
      const { plan, staged } = await buildPlan(organizationId, input)
      const esc = (v: unknown) => {
        const s = v == null ? '' : String(v)
        return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
      }
      const lines = [
        [
          'Row',
          'Action',
          'Issues',
          'Customer',
          'Matched customer',
          'Vehicle',
          'Matched vehicle',
          'Service',
        ].join(','),
      ]
      for (const r of plan.rows) {
        const issues = [...r.errors, ...r.warnings]
          .map((i) => `${i.code}${i.value ? ` (${i.value})` : ''}`)
          .join('; ')
        const vehicle = r.vehicle
          ? [r.vehicle.year, r.vehicle.make, r.vehicle.model, r.vehicle.licensePlate]
              .filter(Boolean)
              .join(' ')
          : ''
        const service = r.service
          ? [r.service.date?.slice(0, 10), r.service.title].filter(Boolean).join(' ')
          : ''
        lines.push(
          [
            r.index + 2,
            r.action,
            issues,
            r.customer?.name ?? '',
            r.customerMatch?.name ?? '',
            vehicle,
            r.vehicleMatch?.label ?? '',
            service,
          ]
            .map(esc)
            .join(',')
        )
      }
      return {
        fileName: `${staged.fileName.replace(/\.[^.]+$/, '')}-dry-run.csv`,
        csv: lines.join('\r\n'),
      }
    },
    { requiredPermissions: permissionsFor(input.options.entity) }
  )
}

// ── Commit ────────────────────────────────────────────────────────────────────

const CHUNK = 100

type Tx = Parameters<Parameters<typeof db.$transaction>[0]>[0]

interface CommitState {
  organizationId: string
  userId: string
  batchId: string
  entity: ImportEntity
  /** Row index → id of the customer/vehicle that row created, for rows that share it. */
  customerIds: Map<number, string>
  vehicleIds: Map<number, string>
  /** Vehicles that got a job with a reading, settled once every row is written. */
  readingVehicleIds: Set<string>
  nextCustomerNumber: number
}

/**
 * Where numbers for customers without one start: above every number in use and
 * every number the file itself brings, so a number handed out early in the
 * import never collides with one a later row carries.
 */
async function nextCustomerNumberStart(organizationId: string, rows: RowPlan[]): Promise<number> {
  const existing = await db.customer.findMany({
    where: { organizationId, customerNumber: { not: null } },
    select: { customerNumber: true },
  })
  const numbers = [
    ...existing.map((c) => c.customerNumber),
    ...rows.map((r) => r.customer?.customerNumber),
  ]
  return (
    numbers.reduce<number>((acc, value) => {
      const n = Number.parseInt(value ?? '', 10)
      return Number.isFinite(n) && n > acc ? n : acc
    }, 1000) + 1
  )
}

/**
 * Imported text as the rich text the work order's editors hold, one paragraph
 * per line, so a list of work done keeps its lines and a "<" stays a "<".
 */
function textToHtml(text: string | null): string | null {
  if (!text) return null
  return text
    .split('\n')
    .map((line) => `<p>${escapeHtml(line)}</p>`)
    .join('')
}

/** Only the values the row actually carries; an update never blanks a field. */
function definedOnly<T extends Record<string, unknown>>(
  data: T
): { [K in keyof T]?: NonNullable<T[K]> } {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(data)) if (v != null) out[k] = v
  return out as { [K in keyof T]?: NonNullable<T[K]> }
}

/**
 * A row that created a customer or vehicle in place of the row meant to (which
 * could not be written) files it under that row too, so the rows after it
 * that share it find it there instead of each creating their own.
 */
function standIn(ids: Map<number, string>, origin: number | undefined, id: string) {
  if (origin != null) ids.set(origin, id)
}

/**
 * Forget the ids a row handed out, after its transaction rolled back: under
 * its own index, and under the row it stood in for.
 */
function forgetRow(state: CommitState, row: RowPlan) {
  for (const ids of [state.customerIds, state.vehicleIds]) {
    const own = ids.get(row.index)
    ids.delete(row.index)
    if (own == null) continue
    for (const [index, id] of ids) if (id === own) ids.delete(index)
  }
}

/**
 * The vehicles' readings, once every row is written. The newest imported job
 * on each vehicle speaks for it, by the rule every job reading follows
 * (vehicleReading.ts); asked row by row, a slip in an old row could become
 * the vehicle's reading just because of where it sat in the file.
 */
async function settleReadings(state: CommitState): Promise<void> {
  const { organizationId, batchId } = state
  for (const vehicleId of state.readingVehicleIds) {
    try {
      const jobs = await db.serviceRecord.findMany({
        where: { organizationId, vehicleId, importBatchId: batchId, mileage: { gt: 0 } },
        select: { id: true, mileage: true, startDateTime: true, serviceDate: true },
      })
      let newest: (typeof jobs)[number] | null = null
      for (const job of jobs) {
        if (!newest) {
          newest = job
          continue
        }
        const [at, best] = [jobReadingDate(job).getTime(), jobReadingDate(newest).getTime()]
        if (at > best || (at === best && (job.mileage ?? 0) > (newest.mileage ?? 0))) newest = job
      }
      if (!newest) continue
      const job = newest
      await db.$transaction((tx) =>
        applyJobReading(tx, {
          organizationId,
          vehicleId,
          jobId: job.id,
          jobDate: jobReadingDate(job),
          reading: job.mileage,
        })
      )
    } catch {
      // The history is in; a reading that could not be settled stays as it was.
    }
  }
}

async function writeRow(tx: Tx, state: CommitState, row: RowPlan): Promise<void> {
  const { organizationId, userId, batchId, entity } = state

  // Customer
  let customerId: string | null = null
  if (row.customer) {
    if (row.customerMatch) {
      customerId = row.customerMatch.id
      if (entity === 'customers' && row.action === 'update') {
        await tx.customer.update({
          where: { id: customerId },
          data: definedOnly({
            name: row.customer.name,
            email: row.customer.email,
            phone: row.customer.phone,
            company: row.customer.company,
            address: row.customer.address,
            taxId: row.customer.taxId,
            notes: row.customer.notes,
          }),
        })
      }
    } else if (row.customerSameAs != null && state.customerIds.has(row.customerSameAs)) {
      customerId = state.customerIds.get(row.customerSameAs) ?? null
    } else if (row.customer.name) {
      // Also reached when the row that was to create this customer could not be
      // written: this row creates it instead (see standIn below).
      const customerNumber = row.customer.customerNumber ?? String(state.nextCustomerNumber++)
      const created = await tx.customer.create({
        data: {
          name: row.customer.name,
          customerNumber,
          email: row.customer.email,
          phone: row.customer.phone,
          company: row.customer.company,
          address: row.customer.address,
          taxId: row.customer.taxId,
          notes: row.customer.notes,
          userId,
          organizationId,
          importBatchId: batchId,
        },
        select: { id: true },
      })
      customerId = created.id
      state.customerIds.set(row.index, customerId)
      standIn(state.customerIds, row.customerSameAs, customerId)
    }
  }

  // Vehicle
  let vehicleId: string | null = null
  if (row.vehicle) {
    const v = row.vehicle
    if (row.vehicleMatch) {
      vehicleId = row.vehicleMatch.id
      if (entity === 'vehicles' && row.action === 'update') {
        // A new owner in the file leaves the vehicle's history with the
        // previous one and ends their "no longer mine", as changing the owner
        // by hand does (updateVehicle).
        if (customerId) {
          await keepHistoryWithOwner(tx, {
            organizationId,
            userId,
            vehicleId,
            newOwnerId: customerId,
          })
          await tx.vehicle.updateMany({
            where: {
              id: vehicleId,
              soldReportedAt: { not: null },
              OR: [{ customerId: null }, { customerId: { not: customerId } }],
            },
            data: { soldReportedAt: null },
          })
        }
        await tx.vehicle.update({
          where: { id: vehicleId },
          data: {
            // A reading from the file is the vehicle's own, no longer a job's
            // that a correction on the job could take back (vehicleReading.ts).
            ...(v.mileage != null ? READING_SET_BY_HAND : {}),
            ...definedOnly({
              make: v.make,
              model: v.model,
              year: v.year,
              vin: v.vin,
              licensePlate: v.licensePlate,
              color: v.color,
              mileage: v.mileage,
              fuelType: v.fuelType,
              transmission: v.transmission,
              engineSize: v.engineSize,
              engineCode: v.engineCode,
              hsn: v.hsn,
              tsn: v.tsn,
              fleetNumber: v.fleetNumber,
              purchaseDate: v.purchaseDate ? new Date(v.purchaseDate) : null,
              purchasePrice: v.purchasePrice,
              customerId,
            }),
          },
        })
      } else if (customerId) {
        // A history row names the owner: attach it when the car has none.
        await tx.vehicle.updateMany({
          where: { id: vehicleId, customerId: null },
          data: { customerId, soldReportedAt: null },
        })
      }
    } else if (row.vehicleSameAs != null && state.vehicleIds.has(row.vehicleSameAs)) {
      vehicleId = state.vehicleIds.get(row.vehicleSameAs) ?? null
    } else if (v.make && v.model && v.year != null) {
      // Also reached when the row that was to create this vehicle could not be written.
      const created = await tx.vehicle.create({
        data: {
          make: v.make,
          model: v.model,
          year: v.year,
          vin: v.vin,
          licensePlate: v.licensePlate,
          color: v.color,
          // A reading on the job comes to the vehicle once every row is
          // in (settleReadings), not from whichever row happens to be first.
          mileage: v.mileage ?? 0,
          // Unknown fuel and gearbox take the schema defaults rather than a guess stored as fact.
          ...(v.fuelType && { fuelType: v.fuelType }),
          ...(v.transmission && { transmission: v.transmission }),
          engineSize: v.engineSize,
          engineCode: v.engineCode,
          hsn: v.hsn,
          tsn: v.tsn,
          fleetNumber: v.fleetNumber ?? null,
          purchaseDate: v.purchaseDate ? new Date(v.purchaseDate) : null,
          purchasePrice: v.purchasePrice,
          customerId,
          userId,
          organizationId,
          importBatchId: batchId,
        },
        select: { id: true },
      })
      vehicleId = created.id
      state.vehicleIds.set(row.index, vehicleId)
      standIn(state.vehicleIds, row.vehicleSameAs, vehicleId)
    }
  }

  // Service record
  if (entity === 'services' && row.service && row.action === 'create') {
    const s = row.service
    if (!vehicleId || !s.date || !s.title)
      throw new Error('Service row is missing its vehicle, date or title')
    const total = s.total ?? 0
    const serviceDate = new Date(s.date)
    await tx.serviceRecord.create({
      data: {
        title: s.title,
        description: textToHtml(s.description),
        type: 'maintenance',
        status: 'completed',
        cost: total,
        subtotal: total,
        totalAmount: total,
        mileage: s.mileage,
        serviceDate,
        // Reports and the calendar find a job by when it started; a job
        // without a start is in none of them.
        startDateTime: serviceDate,
        invoiceNumber: s.invoiceNumber,
        // Only ever set through a column the workshop was offered, which it
        // is not while the Reference / PO field is off (sanitizeMapping).
        customerReference: s.customerReference ?? null,
        invoiceDate: s.invoiceNumber ? new Date(s.date) : null,
        diagnosticNotes: textToHtml(s.notes),
        techName: s.technician,
        // Historical jobs are settled; without this they would show as receivables.
        manuallyPaid: total > 0,
        vehicleId,
        customerId,
        organizationId,
        importBatchId: batchId,
      },
    })
    if (s.mileage != null && s.mileage > 0) state.readingVehicleIds.add(vehicleId)
  }
}

/**
 * Execute the plan. Rows are written in chunks, each chunk in its own
 * transaction; a chunk that fails is written again a row at a time, so one
 * bad row costs only itself, and the result lists exactly which rows failed.
 * Every created row carries the batch id, which is what makes undo possible.
 */
export async function commitImport(raw: unknown) {
  const parsed = parseRun(raw)
  if ('error' in parsed) return invalid(parsed.error)
  const { input } = parsed
  return withAuth(
    async ({ organizationId, userId }): Promise<CommitResult> => {
      demoGuard()
      const { plan, staged } = await buildPlan(organizationId, input)
      const { entity } = staged

      if (plan.summary.customersToCreate > 0) {
        const limit = await customerLimit(organizationId, plan.summary.customersToCreate)
        if (limit.exceeded) {
          throw new FeatureGatedError(
            'maxCustomers',
            `Customer limit reached. You can import ${limit.remaining} more customer(s). Upgrade your plan for more.`,
            limit.maxCustomers
          )
        }
      }

      const batch = await db.importBatch.create({
        data: {
          organizationId,
          userId,
          source: staged.sheet.format === 'vcard' ? 'vcard' : (staged.presetId ?? 'spreadsheet'),
          entity,
          fileName: staged.fileName,
          totalRows: plan.summary.total,
          mapping: { mapping: input.mapping, options: input.options },
        },
        select: { id: true },
      })

      const state: CommitState = {
        organizationId,
        userId,
        batchId: batch.id,
        entity,
        customerIds: new Map(),
        vehicleIds: new Map(),
        readingVehicleIds: new Set(),
        nextCustomerNumber: await nextCustomerNumberStart(organizationId, plan.rows),
      }

      const runnable = plan.rows.filter((r) => r.action === 'create' || r.action === 'update')
      const failures: CommitResult['failures'] = []
      let created = 0
      let updated = 0
      let done = 0
      const total = runnable.length
      await writeImportProgress(organizationId, input.token, { phase: 'writing', done: 0, total })

      const count = (row: RowPlan) => {
        if (row.action === 'create') created++
        else updated++
      }
      // The transaction rolled back, so ids handed out inside it are void.
      const forget = (row: RowPlan) => forgetRow(state, row)

      for (let start = 0; start < runnable.length; start += CHUNK) {
        const chunk = runnable.slice(start, start + CHUNK)
        const numberBefore = state.nextCustomerNumber
        try {
          await db.$transaction(
            async (tx) => {
              for (const row of chunk) await writeRow(tx, state, row)
            },
            { timeout: 60_000 }
          )
          chunk.forEach(count)
        } catch {
          // One bad row must not cost the rows around it: run the chunk again a
          // row at a time, so only the row that cannot be written fails.
          chunk.forEach(forget)
          state.nextCustomerNumber = numberBefore
          for (const row of chunk) {
            try {
              await db.$transaction((tx) => writeRow(tx, state, row), { timeout: 30_000 })
              count(row)
            } catch (err) {
              forget(row)
              failures.push({
                index: row.index,
                issue: {
                  code: 'write_failed',
                  value: err instanceof Error ? err.message.slice(0, 200) : undefined,
                },
              })
            }
          }
        }
        done += chunk.length
        await writeImportProgress(organizationId, input.token, { phase: 'writing', done, total })
      }

      await settleReadings(state)

      const skipped = plan.summary.skip
      const failed = plan.summary.error + failures.length
      await db.importBatch.update({
        where: { id: batch.id },
        data: { created, updated, skipped, failed },
      })
      await writeImportProgress(organizationId, input.token, {
        phase: 'done',
        done,
        total,
        batchId: batch.id,
      })
      await discardStagedImport(organizationId, input.token).catch(() => {
        // The staged file is a cache; the import is already recorded.
      })

      revalidatePath('/customers')
      revalidatePath('/vehicles')
      revalidatePath('/work-orders')
      revalidatePath('/settings/data')

      return { batchId: batch.id, created, updated, skipped, failed, failures }
    },
    {
      requiredPermissions: permissionsFor(input.options.entity),
      audit: ({ result }) => ({
        action: 'import.commit',
        entity: 'ImportBatch',
        entityId: result.batchId,
        details: {
          key: 'import_commit',
          params: {
            entity: input.options.entity,
            created: result.created,
            updated: result.updated,
          },
        },
      }),
    }
  )
}

export async function getImportProgress(token: string) {
  if (!tokenSchema.safeParse(token).success) return invalid('Invalid import token')
  return withAuth(async ({ organizationId }): Promise<ImportProgress | null> => {
    return readImportProgress(organizationId, token)
  })
}

// ── History and undo ──────────────────────────────────────────────────────────

/** The jobs an undo deletes: the ones it created, and any since added to its vehicles. */
const jobsOfBatch = (importBatchId: string) => ({
  OR: [{ importBatchId }, { vehicle: { importBatchId } }],
})

export async function listImportBatches(limit = 20) {
  return withAuth(async ({ organizationId }) => {
    const batches = await db.importBatch.findMany({
      where: { organizationId },
      orderBy: { createdAt: 'desc' },
      take: limit,
    })
    // What is still attached tells the user what an undo would remove now,
    // which can be fewer than were created if some were deleted since.
    const attached = await Promise.all(
      batches.map(async (b) => {
        if (b.status !== 'completed') return { customers: 0, vehicles: 0, serviceRecords: 0 }
        const [customers, vehicles, serviceRecords] = await Promise.all([
          db.customer.count({ where: { importBatchId: b.id } }),
          db.vehicle.count({ where: { importBatchId: b.id } }),
          db.serviceRecord.count({ where: { organizationId, ...jobsOfBatch(b.id) } }),
        ])
        return { customers, vehicles, serviceRecords }
      })
    )
    return batches.map((b, i) => ({
      id: b.id,
      source: b.source,
      entity: b.entity as ImportEntity,
      fileName: b.fileName,
      status: b.status as 'completed' | 'undone',
      totalRows: b.totalRows,
      created: b.created,
      updated: b.updated,
      skipped: b.skipped,
      failed: b.failed,
      createdAt: b.createdAt.toISOString(),
      undoneAt: b.undoneAt?.toISOString() ?? null,
      attached: attached[i],
    }))
  })
}

/**
 * Remove everything a batch created. Rows the batch only updated or linked
 * are left as they are, since the previous values are not kept. Service
 * records go first so cascades do not surprise anyone.
 */
export async function undoImportBatch(batchId: string) {
  if (!batchId) return invalid('Import not found')
  return withAuth(
    async ({ organizationId, userId }) => {
      demoGuard()
      const batch = await db.importBatch.findFirst({ where: { id: batchId, organizationId } })
      if (!batch) throw new Error('Import not found')
      if (batch.status !== 'completed') throw new Error('This import has already been undone')

      // Anything added to the imported jobs and vehicles since (photos taken
      // on an imported job) goes with them; the files are let go afterwards.
      const [batchRecords, batchVehicles] = await Promise.all([
        db.serviceRecord.findMany({
          where: { importBatchId: batchId, organizationId },
          select: { id: true },
        }),
        db.vehicle.findMany({
          where: { importBatchId: batchId, organizationId },
          select: { id: true },
        }),
      ])
      const files = [
        ...(await serviceRecordFileUrls(
          organizationId,
          batchRecords.map((r) => r.id)
        )),
        ...(await vehicleFileUrls(
          organizationId,
          batchVehicles.map((v) => v.id)
        )),
      ]

      // Custom field values on those jobs, and on any job since added to an
      // imported vehicle (it cascades with the vehicle), go with them.
      const goneWorkOrderIds = [
        ...new Set([
          ...batchRecords.map((r) => r.id),
          ...(await workOrderIdsOfVehicles(
            organizationId,
            batchVehicles.map((v) => v.id)
          )),
        ]),
      ]

      const undo = async (tx: TxClient) => {
        const ofBatch = { importBatchId: batchId }
        await holdForDelete(tx, organizationId, {
          customers: ofBatch,
          // A customer's other vehicles stay, and lose the customer.
          vehicles: { OR: [ofBatch, { customer: ofBatch }] },
          jobs: ofBatch,
        })
        await assertImportCanBeUndone(tx, organizationId, batchId)
        await returnPartsOfDeletedJobs(tx, organizationId, jobsOfBatch(batchId), userId)
        const serviceRecords = await tx.serviceRecord.deleteMany({
          where: { organizationId, ...jobsOfBatch(batchId) },
        })
        const vehicles = await tx.vehicle.deleteMany({
          where: { importBatchId: batchId, organizationId },
        })
        await deleteCustomFieldValuesOf(tx, organizationId, 'service_record', goneWorkOrderIds)
        // Values filled in on an imported vehicle or customer since.
        await deleteCustomFieldValuesOf(
          tx,
          organizationId,
          'vehicle',
          batchVehicles.map((v) => v.id)
        )
        const batchCustomers = await tx.customer.findMany({
          where: { importBatchId: batchId, organizationId },
          select: { id: true },
        })
        await assertHistoryStaysPrivate(
          tx,
          organizationId,
          batchCustomers.map((c) => c.id)
        )
        const customers = await tx.customer.deleteMany({
          where: { importBatchId: batchId, organizationId },
        })
        await deleteCustomFieldValuesOf(
          tx,
          organizationId,
          'customer',
          batchCustomers.map((c) => c.id)
        )
        await tx.importBatch.update({
          where: { id: batchId },
          data: { status: 'undone', undoneAt: new Date() },
        })
        return {
          serviceRecords: serviceRecords.count,
          vehicles: vehicles.count,
          customers: customers.count,
        }
      }
      // An import can be thousands of rows, more than the usual five seconds.
      const result = await db.$transaction(undo, { timeout: 60_000 })
      await releaseFiles(files, { organizationId, reason: 'import undone' })
      // The jobs' parts went back on the shelf.
      await onInventoryChanged(organizationId)

      revalidatePath('/customers')
      revalidatePath('/vehicles')
      revalidatePath('/work-orders')
      revalidatePath('/settings/data')
      return result
    },
    {
      requiredPermissions: [
        { action: PermissionAction.DELETE, subject: PermissionSubject.CUSTOMERS },
        { action: PermissionAction.DELETE, subject: PermissionSubject.VEHICLES },
      ],
      audit: ({ result }) => ({
        action: 'import.undo',
        entity: 'ImportBatch',
        entityId: batchId,
        details: {
          key: 'import_undo',
          params: { records: result.customers + result.vehicles + result.serviceRecords },
        },
      }),
    }
  )
}

// ── AI mapping ────────────────────────────────────────────────────────────────

const aiMappingSchema = z.object({
  mapping: z.record(z.string(), z.string().nullable()),
  dateFormat: z.enum(['DMY', 'MDY', 'YMD']).nullable().optional(),
  decimalSeparator: z.enum(['.', ',']).nullable().optional(),
})

/**
 * Ask the workshop's configured model to map the columns. It sees the
 * headers and a few sample values per column, never the whole file, and its
 * answer is filtered to the fields the entity allows before it reaches the
 * user, who still confirms every column.
 */
export async function suggestMappingWithAi(token: string, includedAi?: boolean) {
  if (!tokenSchema.safeParse(token).success) return invalid('Invalid import token')
  return withAuth(
    async (
      ctx
    ): Promise<{
      mapping: ColumnMapping
      dateFormat: DateFormat
      decimalSeparator: DecimalSeparator
    }> => {
      const { organizationId } = ctx
      // The same door the upload that made the token came through.
      if (!(await canImportAnything(ctx))) throw new Error(await refusalText('forbidden'))
      const staged = await readStagedImport(organizationId, token)
      if (!staged) throw new Error('The uploaded file has expired. Upload it again.')
      const features = await getFeatures(organizationId)
      if (!features.ai)
        throw new FeatureGatedError('ai', 'AI features are not included in your plan.')

      const client = await aiClient(organizationId, includedAi === true)
      const fields = fieldsFor(staged.entity, {
        typeKey: await isTypeKeyEnabled(organizationId),
        customerReference: await isCustomerReferenceEnabled(organizationId),
        fleetNumber: await isFleetNumberEnabled(organizationId),
      })
      const { columns, rows } = staged.sheet

      const columnsForPrompt = columns.map((name, i) => {
        const samples: string[] = []
        for (const row of rows) {
          const v = (row[i] ?? '').trim()
          if (v) samples.push(v.slice(0, 40))
          if (samples.length >= 4) break
        }
        return `${i}. "${name}" e.g. ${samples.map((s) => JSON.stringify(s)).join(', ') || '(empty)'}`
      })

      const system = [
        'You map spreadsheet columns to fields for a vehicle workshop system.',
        'Reply with JSON only, no prose, in this shape:',
        '{"mapping":{"<column index>":"<field key or null>"},"dateFormat":"DMY|MDY|YMD|null","decimalSeparator":".|,|null"}',
        'Use each field key at most once. Leave a column null when nothing fits.',
        'Headers may be in any language. Judge by both the header and the sample values.',
      ].join('\n')
      const user = [
        `Import type: ${staged.entity}`,
        'Available field keys:',
        ...fields.map((f) => `- ${f.key} (${f.type})`),
        '',
        'Columns:',
        ...columnsForPrompt,
      ].join('\n')

      let content = ''
      try {
        const response = await client.complete({
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
          maxTokens: 1500,
          temperature: 0,
        })
        content = response.choices[0]?.message?.content ?? ''
      } catch (error) {
        throw await aiFailure(error)
      }

      const json = content.match(/\{[\s\S]*\}/)?.[0]
      if (!json) throw new Error('The model did not return a mapping.')
      const parsed = aiMappingSchema.parse(JSON.parse(json))

      const allowed = new Set(fields.map((f) => f.key))
      const used = new Set<string>()
      const mapping: ColumnMapping = {}
      for (const [col, key] of Object.entries(parsed.mapping)) {
        if (!key || !allowed.has(key) || used.has(key)) continue
        if (!/^\d+$/.test(col) || Number(col) >= columns.length) continue
        mapping[col] = key
        used.add(key)
      }

      const byKey = new Map(fields.map((f) => [f.key, f]))
      const dateValues: string[] = []
      const numberValues: string[] = []
      for (const [col, key] of Object.entries(mapping)) {
        const type = byKey.get(key)?.type
        for (const row of rows.slice(0, 50)) {
          const v = row[Number(col)]
          if (!v) continue
          if (type === 'date') dateValues.push(v)
          if (type === 'number' || type === 'integer') numberValues.push(v)
        }
      }
      const detectedDate = detectDateFormat(dateValues)
      const detectedDecimal = detectDecimalSeparator(numberValues)

      return {
        mapping,
        dateFormat: detectedDate !== 'auto' ? detectedDate : (parsed.dateFormat ?? 'auto'),
        decimalSeparator:
          detectedDecimal !== 'auto' ? detectedDecimal : (parsed.decimalSeparator ?? 'auto'),
      }
    }
  )
}

export type { DuplicateRule, RowAction, RowPlan, RowIssue, PlanSummary }
