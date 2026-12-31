'use server'

import { db } from '@/lib/db'
import { findSharedDocument } from '@/lib/share-link.server'
import {
  inspectionCustomer,
  inspectionCustomers,
} from '@/features/inspections/Lib/inspectionOwner.server'
import { withAuth } from '@/lib/with-auth'
import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { notify } from '@/lib/notify'
import { assertNotRestoring } from '@/lib/backup/freeze'
import { z } from 'zod'
import { revalidatePath } from 'next/cache'

const createQuoteRequestSchema = z.object({
  inspectionId: z.string().min(1),
  publicToken: z.string().min(1),
  selectedItemIds: z.array(z.string()).min(1, 'Select at least one item'),
  message: z.string().optional(),
})

/**
 * Public action — no auth required.
 * Customer submits a quote request from the shared inspection page.
 */
export async function createQuoteRequest(input: unknown) {
  const data = createQuoteRequestSchema.parse(input)

  // Verify the inspection exists and the token matches
  const inspection = await db.inspection.findFirst({
    where: { id: data.inspectionId, publicToken: data.publicToken },
    include: {
      vehicle: { select: { customer: { select: { name: true } } } },
      items: {
        where: { id: { in: data.selectedItemIds } },
        select: { id: true, name: true },
        orderBy: { sortOrder: 'asc' },
      },
    },
  })
  if (!inspection) {
    return { success: false, error: 'Inspection not found' }
  }
  if (!(await findSharedDocument('inspection', data.publicToken))?.open) {
    return { success: false, error: 'This link has expired' }
  }
  // No withAuth on a public action, so the restore freeze is checked here.
  assertNotRestoring(inspection.organizationId)

  // Check for existing pending request
  const existing = await db.inspectionQuoteRequest.findFirst({
    where: { inspectionId: data.inspectionId, status: 'pending' },
  })
  if (existing) {
    return {
      success: false,
      error: 'A quote request is already pending for this inspection',
      alreadyRequested: true,
    }
  }

  await db.inspectionQuoteRequest.create({
    data: {
      inspectionId: data.inspectionId,
      selectedItemIds: data.selectedItemIds,
      message: data.message,
      organizationId: inspection.organizationId,
    },
  })

  const customer = await inspectionCustomer(
    inspection.organizationId,
    inspection,
    inspection.vehicle?.customer ?? null,
    { name: true }
  )
  const customerName = customer?.name || 'A customer'
  // The desk reads the notification before the page: name what was asked
  // for, the first few checks, and how many more there are.
  const names = (inspection.items ?? []).map((item) => item.name)
  const shown = names.slice(0, 3)
  const rest = data.selectedItemIds.length - shown.length
  const asked =
    shown.length === 0
      ? `${data.selectedItemIds.length} item(s)`
      : `${shown.join(', ')}${rest > 0 ? ` and ${rest} more` : ''}`
  notify({
    organizationId: inspection.organizationId,
    type: 'inspection_quote_request',
    title: 'Quote Requested from Inspection',
    message: `${customerName} requested a quote for ${asked} from an inspection`,
    entityType: 'inspection',
    entityId: inspection.id,
    entityUrl: `/inspections/${inspection.id}`,
  })

  return { success: true }
}

/**
 * Public action — no auth required.
 * Customer cancels a pending quote request from the shared inspection page.
 */
export async function cancelQuoteRequest(input: { inspectionId: string; publicToken: string }) {
  const { inspectionId, publicToken } = input

  // Verify the inspection exists and the token matches
  const inspection = await db.inspection.findFirst({
    where: { id: inspectionId, publicToken },
    include: { vehicle: { select: { customer: { select: { name: true } } } } },
  })
  if (!inspection) {
    return { success: false, error: 'Inspection not found' }
  }
  if (!(await findSharedDocument('inspection', publicToken))?.open) {
    return { success: false, error: 'This link has expired' }
  }
  assertNotRestoring(inspection.organizationId)

  // Find the pending request
  const existing = await db.inspectionQuoteRequest.findFirst({
    where: { inspectionId, status: 'pending' },
  })
  if (!existing) {
    return { success: false, error: 'No pending quote request found' }
  }

  await db.inspectionQuoteRequest.delete({ where: { id: existing.id } })

  // The desk was told of the request. Without this it only disappeared from
  // the dashboard, and whoever had seen it looked for it in vain.
  notify({
    organizationId: inspection.organizationId,
    type: 'inspection_quote_request',
    title: 'Quote Request Cancelled',
    message: `${inspection.vehicle?.customer?.name || 'A customer'} no longer wants the quote they asked for from an inspection`,
    entityType: 'inspection',
    entityId: inspection.id,
    entityUrl: `/inspections/${inspection.id}`,
  })

  return { success: true }
}

/**
 * Authenticated — fetch pending quote requests for the dashboard.
 */
export async function getQuoteRequests() {
  return withAuth(
    async ({ organizationId }) => {
      const requests = await db.inspectionQuoteRequest.findMany({
        where: { organizationId, status: 'pending' },
        include: {
          inspection: {
            include: {
              vehicle: {
                select: {
                  id: true,
                  make: true,
                  model: true,
                  year: true,
                  licensePlate: true,
                  customer: { select: { id: true, name: true } },
                },
              },
              items: {
                select: { id: true, name: true, section: true, condition: true, notes: true },
              },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 20,
      })
      const customerOf = await inspectionCustomers(
        organizationId,
        requests.map((request) => request.inspection)
      )
      return requests.map((request) => {
        const { inspection } = request
        const customer = customerOf(inspection.id, inspection.vehicle.customer)
        return {
          ...request,
          inspection: { ...inspection, vehicle: { ...inspection.vehicle, customer } },
        }
      })
    },
    {
      requiredPermissions: [
        { action: PermissionAction.READ, subject: PermissionSubject.INSPECTIONS },
      ],
    }
  )
}

/**
 * Authenticated — update quote request status (quoted / dismissed).
 */
export async function updateQuoteRequestStatus(id: string, status: 'quoted' | 'dismissed') {
  return withAuth(
    async ({ organizationId }) => {
      const request = await db.inspectionQuoteRequest.findFirst({
        where: { id, organizationId },
      })
      if (!request) throw new Error('Quote request not found')

      await db.inspectionQuoteRequest.update({
        where: { id },
        data: { status },
      })

      revalidatePath('/')
      revalidatePath(`/inspections/${request.inspectionId}`)
      return { success: true, requestId: id, status }
    },
    {
      requiredPermissions: [
        { action: PermissionAction.UPDATE, subject: PermissionSubject.INSPECTIONS },
      ],
      audit: ({ result }) => ({
        action: 'quoteRequest.update',
        entity: 'InspectionQuoteRequest',
        entityId: result.requestId,
        details: { key: 'quoteRequest_update', params: { status: result.status } },
        metadata: { requestId: result.requestId, status: result.status },
      }),
    }
  )
}
