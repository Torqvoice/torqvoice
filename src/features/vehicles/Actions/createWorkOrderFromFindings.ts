'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { laborRateFor } from '@/features/customers/Lib/laborRate'
import { findingWebhookFields } from '@/features/fault-codes/Lib/findings'
import { readTaxApplies, TAX_APPLIES_SETTING_KEYS } from '@/features/settings/Lib/workshopTax'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'
import { db } from '@/lib/db'
import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { withAuth } from '@/lib/with-auth'
import { createDraftRecord } from '../Lib/createDraftRecord'
import { findingLaborLine } from '../Lib/findingLaborLine'

const inputSchema = z.object({
  vehicleId: z.string().min(1).max(100),
  findingIds: z.array(z.string().min(1).max(100)).min(1).max(1000),
})

/**
 * A new work order from observations ticked on the vehicle. It starts like any
 * other new job (title, tax, technician, warranty), with one labor line per
 * observation at the customer's rate, or the workshop's. The observations stay on the vehicle,
 * pointing at the job, so what was found is still known when the customer says
 * no. All of it is saved, or none of it.
 */
export async function createWorkOrderFromFindings(input: z.input<typeof inputSchema>) {
  return withAuth(
    async ({ organizationId, userId }) => {
      const { vehicleId, findingIds } = inputSchema.parse(input)
      const vehicle = await db.vehicle.findFirst({
        where: { id: vehicleId, organizationId },
        select: { id: true, customer: { select: { taxExempt: true, laborRate: true } } },
      })
      if (!vehicle) throw new Error('Vehicle not found')

      const rows = await db.appSetting.findMany({
        where: {
          organizationId,
          key: { in: [SETTING_KEYS.DEFAULT_LABOR_RATE, ...TAX_APPLIES_SETTING_KEYS] },
        },
      })
      const settings = Object.fromEntries(rows.map((row) => [row.key, row.value]))
      const rate = laborRateFor(
        vehicle.customer,
        Number(settings[SETTING_KEYS.DEFAULT_LABOR_RATE]) || 0
      )
      const taxable = readTaxApplies(settings).labor

      const { job, findings } = await db.$transaction(async (tx) => {
        const job = await createDraftRecord(
          { organizationId, userId },
          {
            vehicleId: vehicle.id,
            customerId: null,
            customerExempt: vehicle.customer?.taxExempt ?? false,
            title: null,
            type: 'repair',
            tx,
          }
        )
        const open = {
          id: { in: findingIds },
          vehicleId: vehicle.id,
          status: { not: 'resolved' },
        }
        const found = await tx.vehicleFinding.findMany({ where: open })
        // Claimed by this update, so two people pressing at once make one job.
        const taken = await tx.vehicleFinding.updateMany({
          where: open,
          data: { status: 'resolved', resolvedServiceRecordId: job.id },
        })
        if (found.length === 0 || taken.count !== found.length) {
          throw new Error('These observations are already on a work order')
        }
        const findings = findingIds.flatMap((id) => found.filter((f) => f.id === id))
        await tx.serviceLabor.createMany({
          data: findings.map((finding) => ({
            ...findingLaborLine(finding, rate),
            taxable,
            serviceRecordId: job.id,
          })),
        })
        return { job, findings }
      })

      revalidatePath(`/vehicles/${vehicle.id}`)
      revalidatePath('/')
      return { id: job.id, vehicleId: vehicle.id, invoiceNumber: job.invoiceNumber, findings }
    },
    {
      requiredPermissions: [
        { action: PermissionAction.CREATE, subject: PermissionSubject.SERVICES },
        { action: PermissionAction.READ, subject: PermissionSubject.VEHICLES },
      ],
      audit: ({ result }) => [
        {
          action: 'service.create',
          entity: 'ServiceRecord',
          entityId: result.id,
          details: {
            key: 'service_createDraft',
            params: { ref: result.invoiceNumber || result.id },
          },
          metadata: { serviceRecordId: result.id, vehicleId: result.vehicleId },
        },
        ...result.findings.map((finding) => ({
          action: 'finding.resolve' as const,
          entity: 'VehicleFinding',
          entityId: finding.id,
          details: {
            key: 'finding_resolve' as const,
            params: { description: finding.description },
          },
          metadata: {
            findingId: finding.id,
            vehicleId: finding.vehicleId,
            ...findingWebhookFields(finding),
          },
        })),
      ],
    }
  )
}
