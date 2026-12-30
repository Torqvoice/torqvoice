import { PermissionAction, type PermissionInput, PermissionSubject } from '@/lib/permissions'
import { normalizePlate } from '@/lib/license-plate'
import type { AuditEvent } from '@/lib/audit'
import type { db } from '@/lib/db'
import type { CreateVehicleInput } from '../Schema/vehicleSchema'
import { normalizeFleetNumber } from './fleetNumber'

/**
 * What adding a vehicle to the workshop takes, whichever way it is added: the
 * permission, the row and the audit entry. The vehicle form and a quote whose
 * vehicle is saved when it is converted both come through here.
 */
export const CREATE_VEHICLE_PERMISSION: PermissionInput = {
  action: PermissionAction.CREATE,
  subject: PermissionSubject.VEHICLES,
}

export function createVehicleRow(
  store: { vehicle: Pick<typeof db.vehicle, 'create'> },
  {
    organizationId,
    userId,
    fleetNumberOn,
    purchaseDate,
    data,
  }: {
    organizationId: string
    userId: string
    /** Only a workshop that has the field keeps one: nobody else has a box for it. */
    fleetNumberOn: boolean
    purchaseDate: Date | null
    data: Omit<
      CreateVehicleInput,
      'inspectionDueAt' | 'registryLookup' | 'customFields' | 'purchaseDate'
    >
  }
) {
  return store.vehicle.create({
    data: {
      ...data,
      licensePlate: normalizePlate(data.licensePlate),
      // Not chosen is stored as not known; left out, the database would fill
      // in gasoline and automatic.
      fuelType: data.fuelType || null,
      transmission: data.transmission || null,
      hsn: data.hsn || null,
      tsn: data.tsn || null,
      fleetNumber: fleetNumberOn ? normalizeFleetNumber(data.fleetNumber) : null,
      purchaseDate,
      customerId: data.customerId || null,
      userId,
      organizationId,
    },
  })
}

export function vehicleCreatedAudit(vehicle: {
  id: string
  year: number
  make: string
  model: string
}): AuditEvent {
  return {
    action: 'vehicle.create',
    entity: 'Vehicle',
    entityId: vehicle.id,
    details: {
      key: 'vehicle_create',
      params: { year: vehicle.year, make: vehicle.make, model: vehicle.model },
    },
    metadata: { vehicleId: vehicle.id },
  }
}
