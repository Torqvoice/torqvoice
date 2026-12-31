'use server'

import {
  gateCustomerReference,
  isCustomerReferenceEnabled,
} from '@/features/customer-reference/Lib/referenceSetting'
import { ATTENTION_STATUSES, SETTLED_STATUSES } from '@/features/quotes/Lib/quoteStatus'
import { assertQuoteEditable, getDocumentLockSettings } from '@/lib/document-lock.server'
import { DocumentLockedError, invoiceLockState, quoteLockState } from '@/lib/document-lock'
import { deleteCustomFieldValuesOf } from '@/features/custom-fields/Lib/deleteCustomFieldValues'
import { OPEN_SERVICE_STATUSES } from '@/lib/service-record'
import { db } from '@/lib/db'
import { assertOwnedCustomer, assertOwnedVehicle } from '@/lib/owned-records'
import { parseTaxComponentDefinitions } from '@/lib/tax-components'
import { documentTotals, savedDocumentTax } from '@/features/settings/Lib/workshopTax'
import { restatedSubtotal, subtotalFromLines } from '@/features/vehicles/Lib/subtotalFromLines'
import { loadTaxApplies } from '@/features/settings/Lib/loadTaxApplies'
import { withTaxableLabor, withTaxableParts } from '@/lib/taxable-lines'
import { parseSentFields, sentId } from '@/lib/parse-sent-fields'
import { normalizeWarranty } from '@/lib/warranty'
import { withAuth } from '@/lib/with-auth'
import { createQuoteSchema, quoteStatusSchema, updateQuoteSchema } from '../Schema/quoteSchema'
import { createQuoteRecord } from '../Lib/createQuoteRecord'
import { assertOneVehicle, typedVehicleColumns } from '../Lib/typedVehicle'
import {
  type ConversionConflict,
  conversionConflicts,
  resolutionsSchema,
} from '../Lib/conversionConflicts'
import {
  addQuoteToJob,
  CONFLICT_JOB_SELECT,
  CONFLICT_QUOTE_SELECT,
  raiseJobFromQuote,
} from '../Lib/convertQuote.server'
import { revalidatePath } from 'next/cache'
import { workshopTimeZone } from '@/lib/workshop-timezone'
import { toSafeWorkshopDate } from '@/lib/workshop-datetime'
import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { clearedToNull } from '@/lib/clearable'
import { releaseFiles } from '@/lib/files/manager'
import { quoteFileUrls } from '@/lib/files/collect'
import { gateTypeKey, isTypeKeyEnabled } from '@/features/vehicles/Lib/typeKeySetting'

/**
 * Default valid-until for new quotes: today plus workshop.quoteValidDays
 * (30 when unset). An explicit 0 or negative disables the prefill.
 */
export async function getQuotesPaginated(params: {
  page?: number
  pageSize?: number
  search?: string
  status?: string
  sortBy?: string
  sortOrder?: 'asc' | 'desc'
}) {
  return withAuth(
    async ({ userId, organizationId }) => {
      const page = params.page || 1
      const pageSize = params.pageSize || 20
      const skip = (page - 1) * pageSize

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const where: any = { organizationId }

      if (params.status === 'attention') {
        where.status = { in: ATTENTION_STATUSES }
      } else if (params.status && params.status !== 'all') {
        where.status = params.status
      }

      // The customer's reference / PO, for a workshop that uses the field.
      const referenceOn = await isCustomerReferenceEnabled(organizationId)
      if (params.search) {
        where.OR = [
          { title: { contains: params.search, mode: 'insensitive' } },
          { quoteNumber: { contains: params.search, mode: 'insensitive' } },
          { customer: { name: { contains: params.search, mode: 'insensitive' } } },
          ...(referenceOn
            ? [{ customerReference: { contains: params.search, mode: 'insensitive' } }]
            : []),
        ]
      }

      const [records, total, statusCounts] = await Promise.all([
        db.quote.findMany({
          where,
          include: {
            customer: { select: { id: true, name: true } },
            vehicle: {
              select: { id: true, make: true, model: true, year: true, licensePlate: true },
            },
          },
          orderBy: (() => {
            const dir = params.sortOrder || 'desc'
            switch (params.sortBy) {
              case 'quoteNumber':
                return { quoteNumber: { sort: dir, nulls: 'last' as const } }
              case 'title':
                return { title: dir }
              case 'customer':
                return { customer: { name: dir } }
              // Column shows "year make model"; sort make, model, year so
              // identical models group together
              case 'vehicle':
                return [
                  { vehicle: { make: dir } },
                  { vehicle: { model: dir } },
                  { vehicle: { year: dir } },
                ]
              case 'status':
                return { status: dir }
              case 'totalAmount':
                return { totalAmount: dir }
              case 'createdAt':
                return { createdAt: dir }
              default:
                return { createdAt: 'desc' as const }
            }
          })(),
          skip,
          take: pageSize,
        }),
        db.quote.count({ where }),
        db.quote.groupBy({
          by: ['status'],
          where: { organizationId },
          _count: true,
        }),
      ])

      const counts: Record<string, number> = {}
      for (const g of statusCounts) {
        counts[g.status] = g._count
      }
      counts.attention = ATTENTION_STATUSES.reduce((sum, status) => sum + (counts[status] ?? 0), 0)

      return {
        records: records.map((record) => gateCustomerReference(record, referenceOn)),
        total,
        page,
        pageSize,
        totalPages: Math.ceil(total / pageSize),
        statusCounts: counts,
      }
    },
    { requiredPermissions: [{ action: PermissionAction.READ, subject: PermissionSubject.QUOTES }] }
  )
}

export async function getVehicleQuotes(vehicleId: string) {
  return withAuth(
    async ({ organizationId }) => {
      return db.quote.findMany({
        where: { vehicleId, organizationId },
        select: {
          id: true,
          quoteNumber: true,
          title: true,
          status: true,
          totalAmount: true,
          createdAt: true,
          validUntil: true,
          customer: { select: { id: true, name: true } },
        },
        orderBy: { createdAt: 'desc' },
      })
    },
    { requiredPermissions: [{ action: PermissionAction.READ, subject: PermissionSubject.QUOTES }] }
  )
}

export async function getQuote(quoteId: string) {
  return withAuth(
    async ({ userId, organizationId }) => {
      const quote = await db.quote.findFirst({
        where: { id: quoteId, organizationId },
        include: {
          partItems: { orderBy: { sortOrder: 'asc' } },
          laborItems: { orderBy: { sortOrder: 'asc' } },
          attachments: true,
          customer: {
            select: {
              id: true,
              name: true,
              email: true,
              phone: true,
              address: true,
              company: true,
              laborRate: true,
            },
          },
          vehicle: {
            select: {
              id: true,
              make: true,
              model: true,
              year: true,
              vin: true,
              licensePlate: true,
              hsn: true,
              tsn: true,
              mileage: true,
              customerId: true,
            },
          },
          inspection: {
            select: { id: true },
          },
        },
      })
      // Missing or foreign-org quote yields null rather than an error: the page
      // renders its not-found state, and this also runs during the post-delete
      // re-render of the quote route.
      if (!quote) return quote
      // The job it became, for the link to it; null once that job is deleted.
      const convertedJob = quote.convertedToId
        ? await db.serviceRecord.findFirst({
            where: { id: quote.convertedToId, organizationId },
            select: { id: true, vehicleId: true },
          })
        : null
      const shown = {
        ...gateCustomerReference(quote, await isCustomerReferenceEnabled(organizationId)),
        convertedJob,
      }
      if (!shown.vehicle) return shown
      const enabled = await isTypeKeyEnabled(organizationId)
      return { ...shown, vehicle: gateTypeKey(shown.vehicle, enabled) }
    },
    { requiredPermissions: [{ action: PermissionAction.READ, subject: PermissionSubject.QUOTES }] }
  )
}

export async function createQuote(input: unknown) {
  return withAuth(
    async ({ userId, organizationId }) => {
      const data = createQuoteSchema.parse(input)
      const quote = await createQuoteRecord({ organizationId, userId }, data)
      revalidatePath('/quotes')
      return quote
    },
    {
      requiredPermissions: [{ action: PermissionAction.CREATE, subject: PermissionSubject.QUOTES }],
      audit: ({ result }) => ({
        action: 'quote.create',
        entity: 'Quote',
        entityId: result.id,
        details: { key: 'quote_create', params: { ref: result.quoteNumber || result.id } },
        metadata: { quoteId: result.id },
      }),
    }
  )
}

export async function updateQuote(input: unknown) {
  return withAuth(
    async ({ userId, organizationId }) => {
      // The lock answers before the input is read: a locked page sends a form
      // with its inputs off, and the person saving it is told about the lock,
      // not about a field that did not arrive.
      const quoteId = sentId(input)
      if (quoteId) await assertQuoteEditable(quoteId, organizationId)
      // Only what was sent: see parseSentFields for what the defaults did.
      const data = parseSentFields(updateQuoteSchema, input)
      const existing = await db.quote.findFirst({
        where: { id: data.id, organizationId },
      })
      if (!existing) throw new Error('Quote not found')
      assertOneVehicle(data)
      // The customer and vehicle the quote is being pointed at must be ours.
      await assertOwnedCustomer(data.customerId, organizationId)
      await assertOwnedVehicle(data.vehicleId, organizationId)

      const {
        id,
        status,
        partItems,
        laborItems,
        typedVehicle,
        warrantyStatus,
        warrantyMonths,
        warrantyMileage,
        warrantyNotes,
        ...quoteData
      } = data

      // The four warranty columns move together, as on a work order: naming
      // any of them restates the whole, with the row filling in the rest.
      const warrantyTouched =
        warrantyStatus !== undefined ||
        warrantyMonths !== undefined ||
        warrantyMileage !== undefined ||
        warrantyNotes !== undefined
      const warranty = warrantyTouched
        ? normalizeWarranty({
            warrantyStatus: warrantyStatus ?? existing.warrantyStatus,
            warrantyMonths: warrantyMonths ?? existing.warrantyMonths,
            warrantyMileage: warrantyMileage ?? existing.warrantyMileage,
            warrantyNotes: warrantyNotes ?? existing.warrantyNotes,
          })
        : {}

      // Same as the work order: a quote with tax components has its split
      // recomputed from the row, since the editor sends one combined figure.
      //
      // And the same for a quote with a line left out of the tax: what the
      // tax is charged on comes from the lines as they are about to be
      // stored. Lines the caller did not send are the ones already there.
      const linesSent = partItems !== undefined || laborItems !== undefined
      const taxApplies = linesSent ? await loadTaxApplies(organizationId) : null
      const taxedParts =
        partItems !== undefined && taxApplies ? withTaxableParts(partItems, taxApplies) : undefined
      const taxedLabor =
        laborItems !== undefined && taxApplies
          ? withTaxableLabor(laborItems, taxApplies)
          : undefined
      // Lines are stored to the cent (quoteSchema). The subtotal the page sent
      // was added up from its own figures, and a tab opened before the lines
      // were rounded sends 99.95 for lines stored as 99.96, so it is restated
      // from the lines as stored, the discount and tax with it, as on a work
      // order. Lines left out of the customer's total do not count.
      let fromLines: ReturnType<typeof restatedSubtotal> = null
      if (linesSent && quoteData.subtotal !== undefined) {
        const counted = <T extends { excluded?: boolean | null }>(lines: T[]) =>
          lines.filter((line) => !line.excluded)
        fromLines = restatedSubtotal({
          sentSubtotal: quoteData.subtotal,
          linesSubtotal: subtotalFromLines(
            counted(
              partItems ??
                (await db.quotePart.findMany({
                  where: { quoteId: id },
                  select: { total: true, excluded: true },
                }))
            ),
            counted(
              laborItems ??
                (await db.quoteLabor.findMany({
                  where: { quoteId: id },
                  select: { total: true, excluded: true },
                }))
            )
          ),
          discountType: quoteData.discountType ?? existing.discountType,
          discountValue: quoteData.discountValue ?? existing.discountValue,
        })
        if (fromLines) {
          quoteData.subtotal = fromLines.subtotal
          if (fromLines.discountAmount !== undefined) {
            quoteData.discountAmount = fromLines.discountAmount
          }
        }
      }
      const moneyTouched =
        linesSent ||
        quoteData.subtotal !== undefined ||
        quoteData.discountAmount !== undefined ||
        quoteData.taxRate !== undefined
      const savedTax = moneyTouched
        ? savedDocumentTax({
            subtotal: quoteData.subtotal ?? existing.subtotal,
            discountAmount: quoteData.discountAmount ?? existing.discountAmount,
            // A quote with components keeps the rate they add up to.
            taxRate: parseTaxComponentDefinitions(existing.taxComponents)
              ? existing.taxRate
              : (quoteData.taxRate ?? existing.taxRate),
            taxInclusive: quoteData.taxInclusive ?? existing.taxInclusive,
            taxComponents: existing.taxComponents,
            parts:
              taxedParts ??
              (await db.quotePart.findMany({
                where: { quoteId: id },
                select: { total: true, taxable: true, excluded: true },
              })),
            labor:
              taxedLabor ??
              (await db.quoteLabor.findMany({
                where: { quoteId: id },
                select: { total: true, taxable: true, excluded: true, pricingType: true },
              })),
          })
        : null
      const restated =
        savedTax?.totals && (quoteData.subtotal !== undefined || savedTax.taxableSubtotal !== null)
          ? savedTax.totals
          : null
      if (restated) {
        if (restated.taxComponents) quoteData.taxRate = existing.taxRate
        quoteData.taxAmount = restated.taxAmount
        quoteData.totalAmount = restated.totalAmount
      } else if (fromLines) {
        // A plain quote, every line taxed at one rate: its tax and total
        // follow the restated subtotal too.
        const totals = documentTotals({
          subtotal: fromLines.subtotal,
          discountAmount: quoteData.discountAmount ?? existing.discountAmount,
          taxRate: quoteData.taxRate ?? existing.taxRate,
          taxInclusive: quoteData.taxInclusive ?? existing.taxInclusive,
          taxComponents: existing.taxComponents,
          taxableSubtotal: null,
        })
        quoteData.taxAmount = totals.taxAmount
        quoteData.totalAmount = totals.totalAmount
      }

      const quote = await db.$transaction(async (tx) => {
        // Left out for a settled quote, where the rest of the save still goes
        // through. Asked in the write itself: the customer may have answered
        // since the read above.
        if (status !== undefined && status !== existing.status) {
          await tx.quote.updateMany({
            where: { id, organizationId, status: { notIn: SETTLED_STATUSES } },
            data: { status },
          })
        }

        const updated = await tx.quote.update({
          where: { id },
          // Fields left out of the input stay as they are; emptied ones are
          // cleared.
          data: {
            ...quoteData,
            ...warranty,
            taxComponents: restated?.taxComponents,
            ...(savedTax ? { taxableSubtotal: savedTax.taxableSubtotal } : {}),
            description: clearedToNull(quoteData.description),
            notes: clearedToNull(quoteData.notes),
            customerId: clearedToNull(quoteData.customerId),
            // A saved vehicle or a typed one, never both. A caller that does
            // not know the typed one leaves it alone, unless it picks a saved
            // vehicle.
            ...(typedVehicle
              ? { vehicleId: null, ...typedVehicleColumns(typedVehicle) }
              : {
                  vehicleId: clearedToNull(quoteData.vehicleId),
                  ...(typedVehicle === null || quoteData.vehicleId
                    ? typedVehicleColumns(null)
                    : {}),
                }),
            validUntil:
              quoteData.validUntil !== undefined
                ? (toSafeWorkshopDate(
                    quoteData.validUntil,
                    await workshopTimeZone(organizationId)
                  ) ?? null)
                : undefined,
            discountType: quoteData.discountType === 'none' ? null : quoteData.discountType,
          },
        })

        // A quote moved to another vehicle (or to none) no longer works on the
        // old vehicle's equipment, as a job does when it moves. An item that
        // moved on its own while the quote stayed is still the quote's.
        if (updated.vehicleId !== existing.vehicleId) {
          await tx.quoteEquipment.deleteMany({
            where: {
              organizationId,
              quoteId: id,
              ...(updated.vehicleId ? { item: { vehicleId: { not: updated.vehicleId } } } : {}),
            },
          })
        }

        if (partItems !== undefined) {
          await tx.quotePart.deleteMany({ where: { quoteId: id } })
          if (taxedParts && taxedParts.length > 0) {
            await tx.quotePart.createMany({
              // The array order is the order the workshop arranged the lines in.
              data: taxedParts.map((p, index) => ({ ...p, sortOrder: index, quoteId: id })),
            })
          }
        }

        if (laborItems !== undefined) {
          await tx.quoteLabor.deleteMany({ where: { quoteId: id } })
          if (taxedLabor && taxedLabor.length > 0) {
            await tx.quoteLabor.createMany({
              data: taxedLabor.map((l, index) => ({ ...l, sortOrder: index, quoteId: id })),
            })
          }
        }

        return updated
      })

      revalidatePath('/quotes')
      revalidatePath(`/quotes/${id}`)
      return quote
    },
    {
      requiredPermissions: [{ action: PermissionAction.UPDATE, subject: PermissionSubject.QUOTES }],
      audit: ({ result }) => ({
        action: 'quote.update',
        entity: 'Quote',
        entityId: result.id,
        details: { key: 'quote_update', params: { ref: result.id } },
        metadata: { quoteId: result.id },
      }),
    }
  )
}

export async function updateQuoteStatus(quoteId: string, status: string) {
  return withAuth(
    async ({ userId, organizationId }) => {
      const parsedStatus = quoteStatusSchema.parse(status)
      const quote = await db.quote.findFirst({
        where: { id: quoteId, organizationId },
      })
      if (!quote) throw new Error('Quote not found')

      // Status changes are workflow and stay open, except the ones that would
      // release the lock: the lock derives from the status, so moving an
      // accepted quote back to draft is the admin-only unlock in disguise.
      const settings = await getDocumentLockSettings(organizationId)
      const before = quoteLockState(quote, settings)
      const after = quoteLockState({ ...quote, status: parsedStatus }, settings)
      if (before.locked && !after.locked && before.reason) {
        throw new DocumentLockedError(before.reason)
      }

      await db.quote.updateMany({
        where: { id: quoteId, organizationId },
        data: {
          status: parsedStatus,
          // Set by the workshop, so not an answer for its dashboard to show.
          ...(parsedStatus === 'rejected' ? { responseDismissedAt: new Date() } : {}),
        },
      })

      revalidatePath('/quotes')
      revalidatePath(`/quotes/${quoteId}`)
      return { success: true, quoteId, status }
    },
    {
      requiredPermissions: [{ action: PermissionAction.UPDATE, subject: PermissionSubject.QUOTES }],
      audit: ({ result }) => ({
        action: 'quote.status',
        entity: 'Quote',
        entityId: result.quoteId,
        details: { key: 'quote_status', params: { status: result.status } },
        metadata: { quoteId: result.quoteId, status: result.status },
      }),
    }
  )
}

export async function deleteQuote(quoteId: string) {
  return withAuth(
    async ({ userId, organizationId }) => {
      await assertQuoteEditable(quoteId, organizationId)
      const quote = await db.quote.findFirst({
        where: { id: quoteId, organizationId },
      })
      if (!quote) throw new Error('Quote not found')

      // Its attachments cascade with it; their files are let go afterwards.
      const files = await quoteFileUrls(organizationId, [quoteId])
      // Its custom field values hang on its id alone, so nothing cascades.
      await db.$transaction(async (tx) => {
        await tx.quote.deleteMany({ where: { id: quoteId, organizationId } })
        await deleteCustomFieldValuesOf(tx, organizationId, 'quote', [quoteId])
      })
      await releaseFiles(files, { organizationId, reason: 'quote deleted' })
      revalidatePath('/quotes')
      return { quoteId, ref: quote.quoteNumber || quote.title }
    },
    {
      requiredPermissions: [{ action: PermissionAction.DELETE, subject: PermissionSubject.QUOTES }],
      audit: ({ result }) => ({
        action: 'quote.delete',
        entity: 'Quote',
        entityId: result.quoteId,
        details: { key: 'quote_delete', params: { ref: result.ref } },
        metadata: { quoteId: result.quoteId },
      }),
    }
  )
}

export async function convertQuoteToServiceRecord(quoteId: string, vehicleId: string) {
  return withAuth(
    async ({ userId, organizationId }) => {
      const record = await raiseJobFromQuote({ userId, organizationId }, quoteId, {
        id: vehicleId,
      })
      return { ...record, convertedFromQuoteId: quoteId }
    },
    {
      requiredPermissions: [
        { action: PermissionAction.CREATE, subject: PermissionSubject.SERVICES },
      ],
      audit: ({ result }) => ({
        action: 'quote.convert',
        entity: 'Quote',
        entityId: result.convertedFromQuoteId,
        details: {
          key: 'quote_convert',
          params: { ref: result.convertedFromQuoteId, serviceRecordId: result.id },
        },
        metadata: { quoteId: result.convertedFromQuoteId, serviceRecordId: result.id },
      }),
    }
  )
}

/**
 * The jobs a quote could be added to instead of raising a new one: the chosen
 * vehicle's open work orders that still take edits. Diagnostics usually come
 * first, so by the time the quote is accepted the car already has a job, and
 * a second one would split one visit across two invoices.
 */
export async function getWorkOrdersForQuoteConversion(vehicleId: string) {
  return withAuth(
    async ({ organizationId }) => {
      if (!vehicleId) return []
      const [records, lockSettings] = await Promise.all([
        db.serviceRecord.findMany({
          where: {
            organizationId,
            vehicleId,
            status: { in: [...OPEN_SERVICE_STATUSES] },
          },
          orderBy: { createdAt: 'desc' },
          take: 20,
          select: {
            id: true,
            title: true,
            invoiceNumber: true,
            status: true,
            serviceDate: true,
            sentAt: true,
            manuallyPaid: true,
            totalAmount: true,
            cost: true,
            editUnlockedAt: true,
            payments: { select: { amount: true } },
          },
        }),
        getDocumentLockSettings(organizationId),
      ])

      // A locked job would refuse the lines, so it is not offered.
      return records
        .filter((record) => !invoiceLockState(record, lockSettings).locked)
        .map((record) => ({
          id: record.id,
          title: record.title,
          invoiceNumber: record.invoiceNumber,
          status: record.status,
          serviceDate: record.serviceDate,
        }))
    },
    {
      requiredPermissions: [{ action: PermissionAction.READ, subject: PermissionSubject.SERVICES }],
    }
  )
}

/**
 * Where the quote and the chosen job disagree, for the dialog to ask about
 * before the quote is added: a discount that cannot be kept twice, a
 * different tax basis, a warranty the customer accepted that the job does
 * not state. Nothing is changed here.
 */
export async function getQuoteConversionConflicts(quoteId: string, serviceRecordId: string) {
  return withAuth(
    async ({ organizationId }): Promise<ConversionConflict[]> => {
      const [quote, job] = await Promise.all([
        db.quote.findFirst({
          where: { id: quoteId, organizationId },
          select: CONFLICT_QUOTE_SELECT,
        }),
        db.serviceRecord.findFirst({
          where: { id: serviceRecordId, organizationId },
          select: CONFLICT_JOB_SELECT,
        }),
      ])
      if (!quote) throw new Error('Quote not found')
      if (!job) throw new Error('Work order not found')
      return conversionConflicts(quote, job)
    },
    {
      requiredPermissions: [
        { action: PermissionAction.READ, subject: PermissionSubject.QUOTES },
        { action: PermissionAction.READ, subject: PermissionSubject.SERVICES },
      ],
    }
  )
}

/**
 * Puts an accepted quote onto a job that already exists, in place of raising
 * a new one. The quote's lines and files are added after the job's own, which
 * are left as they are, and the job is re-totalled.
 *
 * Where the two disagree on a standing answer (a percentage discount, the
 * tax basis, the warranty) the caller has to say which the job keeps; the
 * dialog asked, and an answer missing here means the job changed since it
 * did, so nothing is done. The job's title and shop fee were decided when it
 * was created and are not the quote's to change, nor is its Reference / PO:
 * a job without one takes the quote's, and one that has a different one keeps
 * it and the answer names both (`referenceKept`) for the page to say.
 */
export async function addQuoteToServiceRecord(
  quoteId: string,
  vehicleId: string,
  serviceRecordId: string,
  resolutions?: unknown
) {
  const parsedResolutions = resolutionsSchema.safeParse(resolutions ?? {})
  if (!parsedResolutions.success) return { success: false as const, error: 'Invalid choices' }
  const answers = parsedResolutions.data

  return withAuth(
    async ({ userId, organizationId }) => {
      return addQuoteToJob({ userId, organizationId }, quoteId, vehicleId, serviceRecordId, answers)
    },
    {
      // It changes an open job and closes the quote: the rights each edit
      // asks for on its own, not the right to raise a job.
      requiredPermissions: [
        { action: PermissionAction.UPDATE, subject: PermissionSubject.SERVICES },
        { action: PermissionAction.UPDATE, subject: PermissionSubject.QUOTES },
      ],
      audit: ({ result }) => ({
        action: 'quote.convert',
        entity: 'Quote',
        entityId: result.convertedFromQuoteId,
        details: {
          key: 'quote_convert_existing',
          params: { ref: result.quoteRef, jobRef: result.invoiceNumber ?? result.id },
        },
        metadata: {
          quoteId: result.convertedFromQuoteId,
          serviceRecordId: result.id,
          mergedIntoExisting: true,
        },
      }),
    }
  )
}
