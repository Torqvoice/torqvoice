'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import {
  CREATE_VEHICLE_PERMISSION,
  createVehicleRow,
  vehicleCreatedAudit,
} from '@/features/vehicles/Lib/createVehicleRow'
import { createVehicleSchema } from '@/features/vehicles/Schema/vehicleSchema'
import { assertOwnedCustomer } from '@/lib/owned-records'
import { PermissionAction, type PermissionInput, PermissionSubject } from '@/lib/permissions'
import { withAuth } from '@/lib/with-auth'
import { resolutionsSchema } from '../Lib/conversionConflicts'
import { addQuoteToJob, raiseJobFromQuote, type SettleVehicle } from '../Lib/convertQuote.server'
import { typedVehicleColumns, typedVehicleOf } from '../Lib/typedVehicle'

const VEHICLE_CHANGED = 'The vehicle on this quote has changed. Reload the page and try again.'

/**
 * A job on a vehicle is its owner's: the portal lists it for them, whatever
 * customer the job itself names. So a quote for one customer never becomes a
 * job on another customer's vehicle.
 */
const VEHICLE_OF_ANOTHER =
  'This vehicle belongs to another customer. Save the vehicle on the quote as a new one, or change the owner or the quote’s customer first.'
const JOB_OF_ANOTHER = 'That work order is for another customer than the quote'

const inputSchema = z
  .object({
    quoteId: z.string().min(1),
    vehicle: z.discriminatedUnion('kind', [
      z.object({
        kind: z.literal('save'),
        /** What the quote was missing, as asked in the dialog. Never replaces what it says. */
        year: z.union([z.string(), z.number()]).optional(),
        make: z.string().optional(),
        model: z.string().optional(),
      }),
      z.object({ kind: z.literal('saved'), vehicleId: z.string().min(1) }),
    ]),
    /** The open work order it is added to; left out, a new one is raised. */
    workOrder: z
      .object({ id: z.string().min(1), resolutions: resolutionsSchema.optional() })
      .optional(),
  })
  // A vehicle saved by this very conversion has no work order to be added to.
  .refine((input) => !(input.vehicle.kind === 'save' && input.workOrder), {
    message: 'A new vehicle has no work orders yet',
    path: ['workOrder'],
  })

/**
 * Converts a quote whose vehicle is only on the quote: saves that vehicle for
 * the quote's customer, or takes one the workshop already has, and raises the
 * job (or adds to an open one) in the same transaction. The quote then points
 * at the saved vehicle and what was typed on it is emptied, so a conversion
 * that fails, or a second click, leaves no vehicle behind.
 *
 * Beside the two older conversions rather than in place of them: a page opened
 * before this one still calls those, and they take a saved vehicle as ever.
 */
export async function convertQuoteWithTypedVehicle(input: unknown) {
  const parsed = inputSchema.safeParse(input)
  if (!parsed.success) return { success: false as const, error: 'Invalid choices' }
  const { quoteId, vehicle, workOrder } = parsed.data

  // The rights the conversion itself asks for, as the older actions do, and
  // those of adding a vehicle when one is added.
  const requiredPermissions: PermissionInput[] = workOrder
    ? [
        { action: PermissionAction.UPDATE, subject: PermissionSubject.SERVICES },
        { action: PermissionAction.UPDATE, subject: PermissionSubject.QUOTES },
      ]
    : [{ action: PermissionAction.CREATE, subject: PermissionSubject.SERVICES }]
  if (vehicle.kind === 'save') requiredPermissions.push(CREATE_VEHICLE_PERMISSION)

  return withAuth(
    async ({ userId, organizationId }) => {
      let saved: Awaited<ReturnType<typeof createVehicleRow>> | null = null

      const settle: SettleVehicle = async (tx, quote) => {
        const typed = typedVehicleOf(quote)
        if (!typed) throw new Error(VEHICLE_CHANGED)
        let vehicleId: string
        let customerId: string | null = null
        if (vehicle.kind === 'saved') {
          vehicleId = vehicle.vehicleId
          const owner = await tx.vehicle.findFirst({
            where: { id: vehicleId, organizationId },
            select: { customerId: true },
          })
          if (!owner) throw new Error('Vehicle not found')
          if (quote.customerId && owner.customerId && owner.customerId !== quote.customerId) {
            throw new Error(VEHICLE_OF_ANOTHER)
          }
          // With no owner to find the customer through, the job names the
          // quote's itself. The vehicle's owner is never changed here.
          if (!owner.customerId) customerId = quote.customerId
          if (workOrder && quote.customerId) {
            await tx.serviceRecord.updateMany({
              where: {
                id: workOrder.id,
                organizationId,
                customerId: null,
                vehicle: { customerId: null },
              },
              data: { customerId: quote.customerId },
            })
            const job = await tx.serviceRecord.findFirst({
              where: { id: workOrder.id, organizationId },
              select: { customerId: true, vehicle: { select: { customerId: true } } },
            })
            const jobCustomer = job?.customerId ?? job?.vehicle?.customerId ?? null
            if (jobCustomer !== quote.customerId) throw new Error(JOB_OF_ANOTHER)
          }
        } else {
          await assertOwnedCustomer(quote.customerId, organizationId, tx)
          // The vehicle form's own rules, so nothing is saved here that the
          // form would refuse.
          const { inspectionDueAt, registryLookup, customFields, purchaseDate, ...data } =
            createVehicleSchema.parse({
              year: typed.year ?? vehicle.year,
              make: typed.make ?? vehicle.make?.trim(),
              model: typed.model ?? vehicle.model?.trim(),
              licensePlate: typed.licensePlate ?? undefined,
              vin: typed.vin ?? undefined,
              customerId: quote.customerId ?? undefined,
            })
          saved = await createVehicleRow(tx, {
            organizationId,
            userId,
            fleetNumberOn: false,
            purchaseDate: null,
            data,
          })
          vehicleId = saved.id
        }
        // The inspection the quote was raised from stays with it only when it
        // is of this vehicle: its certificate goes out with the quote's link,
        // and one of another vehicle is nothing to do with it.
        const ownInspection = quote.inspectionId
          ? await tx.inspection.findFirst({
              where: { id: quote.inspectionId, organizationId, vehicleId },
              select: { id: true },
            })
          : null
        // Only while the quote still says what it said when it was read: the
        // second of two clicks finds nothing typed any more, and its vehicle
        // is undone with everything else it wrote.
        const pointed = await tx.quote.updateMany({
          where: {
            id: quote.id,
            organizationId,
            customerId: quote.customerId,
            vehicleId: null,
            typedVehicleYear: quote.typedVehicleYear,
            typedVehicleMake: quote.typedVehicleMake,
            typedVehicleModel: quote.typedVehicleModel,
            typedVehiclePlate: quote.typedVehiclePlate,
            typedVehicleVin: quote.typedVehicleVin,
          },
          data: {
            vehicleId,
            ...typedVehicleColumns(null),
            ...(quote.inspectionId && !ownInspection ? { inspectionId: null } : {}),
          },
        })
        if (pointed.count === 0) {
          const now = await tx.quote.findFirst({
            where: { id: quote.id, organizationId },
            select: { status: true },
          })
          throw new Error(
            now?.status === 'converted' ? 'Quote is already converted' : VEHICLE_CHANGED
          )
        }
        return { vehicleId, customerId }
      }

      if (workOrder && vehicle.kind === 'saved') {
        const added = await addQuoteToJob(
          { userId, organizationId },
          quoteId,
          vehicle.vehicleId,
          workOrder.id,
          workOrder.resolutions ?? {},
          settle
        )
        revalidatePath(`/quotes/${quoteId}`)
        return {
          id: added.id,
          vehicleId: vehicle.vehicleId,
          invoiceNumber: added.invoiceNumber,
          quoteId,
          quoteRef: added.quoteRef,
          referenceKept: added.referenceKept,
          addedToExisting: true,
          savedVehicle: null,
        }
      }

      const record = await raiseJobFromQuote(
        { userId, organizationId },
        quoteId,
        vehicle.kind === 'saved' ? { id: vehicle.vehicleId, settle } : { id: null, settle }
      )
      revalidatePath(`/quotes/${quoteId}`)
      const made = saved as Awaited<ReturnType<typeof createVehicleRow>> | null
      if (made) {
        revalidatePath('/')
        revalidatePath('/vehicles')
      }
      return {
        id: record.id,
        vehicleId: record.vehicleId as string,
        invoiceNumber: record.invoiceNumber,
        quoteId,
        quoteRef: quoteId,
        referenceKept: null,
        addedToExisting: false,
        savedVehicle: made && {
          id: made.id,
          year: made.year,
          make: made.make,
          model: made.model,
        },
      }
    },
    {
      requiredPermissions,
      audit: ({ result }) => [
        ...(result.savedVehicle ? [vehicleCreatedAudit(result.savedVehicle)] : []),
        {
          action: 'quote.convert',
          entity: 'Quote',
          entityId: result.quoteId,
          details: result.addedToExisting
            ? {
                key: 'quote_convert_existing',
                params: { ref: result.quoteRef, jobRef: result.invoiceNumber ?? result.id },
              }
            : {
                key: 'quote_convert',
                params: { ref: result.quoteRef, serviceRecordId: result.id },
              },
          metadata: {
            quoteId: result.quoteId,
            serviceRecordId: result.id,
            ...(result.addedToExisting ? { mergedIntoExisting: true } : {}),
          },
        },
      ],
    }
  )
}
