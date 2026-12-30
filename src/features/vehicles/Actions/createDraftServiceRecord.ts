'use server'

import { db } from '@/lib/db'
import { organizationTranslator } from '@/i18n/organization-translator'
import { withAuth } from '@/lib/with-auth'
import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { createDraftRecord } from '../Lib/createDraftRecord'

export async function createDraftServiceRecord(
  vehicleId: string,
  startDateTime?: Date,
  endDateTime?: Date,
  technicianId?: string,
  workBayId?: string,
  /** The day the job is wanted, when no time was given; see createDraftRecord. */
  bookFrom?: Date
) {
  return withAuth(
    async ({ organizationId, userId }) => {
      const vehicle = await db.vehicle.findFirst({
        where: { id: vehicleId, organizationId },
        include: { customer: { select: { taxExempt: true } } },
      })
      if (!vehicle) throw new Error('Vehicle not found')

      return createDraftRecord(
        { organizationId, userId },
        {
          vehicleId,
          customerId: null,
          customerExempt: vehicle.customer?.taxExempt ?? false,
          // Named from the workshop's title template once the number is known.
          title: null,
          startDateTime,
          endDateTime,
          technicianId,
          workBayId,
          bookFrom,
        }
      )
    },
    {
      requiredPermissions: [
        {
          action: PermissionAction.CREATE,
          subject: PermissionSubject.SERVICES,
        },
      ],
      audit: ({ result }) => ({
        action: 'service.create',
        entity: 'ServiceRecord',
        entityId: result.id,
        details: { key: 'service_createDraft', params: { ref: result.invoiceNumber || result.id } },
        metadata: { serviceRecordId: result.id, vehicleId: result.vehicleId },
      }),
    }
  )
}

export async function createDraftCounterSale(customerId: string) {
  return withAuth(
    async ({ organizationId, userId }) => {
      const customer = await db.customer.findFirst({
        where: { id: customerId, organizationId },
        select: { id: true, taxExempt: true },
      })
      if (!customer) throw new Error('Customer not found')
      // The title is printed on the invoice, so it is in the workshop's language.
      const t = await organizationTranslator(organizationId, 'workOrders')

      return createDraftRecord(
        { organizationId, userId },
        {
          vehicleId: null,
          customerId: customer.id,
          customerExempt: customer.taxExempt,
          title: t('vehiclePicker.saleTitle'),
        }
      )
    },
    {
      requiredPermissions: [
        {
          action: PermissionAction.CREATE,
          subject: PermissionSubject.SERVICES,
        },
      ],
      audit: ({ result }) => ({
        action: 'service.create',
        entity: 'ServiceRecord',
        entityId: result.id,
        details: {
          key: 'service_createCounterSale',
          params: { ref: result.invoiceNumber || result.id },
        },
        metadata: { serviceRecordId: result.id, customerId: result.customerId },
      }),
    }
  )
}
