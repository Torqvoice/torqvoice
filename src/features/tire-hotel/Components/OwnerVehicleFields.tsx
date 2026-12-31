'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { CustomerCombobox } from '@/features/quotes/Components/CustomerCombobox'
import { VehicleCombobox } from '@/features/quotes/Components/VehicleCombobox'
import { X } from 'lucide-react'

export type VehicleOption = {
  id: string
  make: string
  model: string
  year: number
  licensePlate: string | null
  customerId: string | null
  /** The owner, so the form can show who the vehicle decided on. */
  customer: { id: string; name: string } | null
}

/**
 * Whose tires these are, and which car they came off.
 *
 * One pair of fields with one rule: a car has an owner, so once a vehicle is
 * chosen the customer is read from it rather than asked for. Leaving the
 * customer editable there lets somebody file one owner's tires against
 * another owner's vehicle, and nothing downstream would ever catch it.
 *
 * The exception is a vehicle with nobody on file. Naming a customer there is
 * how that pairing gets made, so the picker stays.
 *
 * Shared by check-in and by editing a set because they ask the same question.
 * Two copies of this rule would drift, and the copy that drifts is the one
 * nobody remembers to fix.
 */
export function OwnerVehicleFields({
  customerId,
  onCustomerChange,
  vehicleId,
  onVehicleChange,
  initialCustomer,
  initialVehicle,
  onPairChanged,
  idPrefix,
}: {
  customerId: string
  onCustomerChange: (id: string) => void
  vehicleId: string
  onVehicleChange: (id: string) => void
  /** Seeds the combobox label when editing something already saved. */
  initialCustomer?: { id: string; name: string; company: string | null } | null
  /** The vehicle behind `vehicleId` when it was not picked here. */
  initialVehicle?: VehicleOption | null
  /** Called whenever the pair changes, for state that hangs off it. */
  onPairChanged?: () => void
  idPrefix: string
}) {
  const t = useTranslations('tireHotel')

  const [picked, setPicked] = useState<VehicleOption | null>(null)

  // Named for as long as it is chosen: a car with nobody on file is not in
  // the list of the customer picked for it, and the tires are filed on it.
  const selectedVehicle = [picked, initialVehicle].find((v) => v && v.id === vehicleId) ?? null
  const ownerFromVehicle = selectedVehicle?.customerId ? selectedVehicle : null

  const handleVehicle = (id: string, vehicle: VehicleOption | null) => {
    setPicked(vehicle)
    onVehicleChange(id)
    onPairChanged?.()
    // Overwrites rather than filling a blank: whoever was named before, this
    // car's owner is the answer now.
    if (vehicle?.customerId) onCustomerChange(vehicle.customerId)
  }

  /** Hands the question back, for a set that came in on the wrong car. */
  const clearVehicle = () => {
    onVehicleChange('')
    onCustomerChange('')
    onPairChanged?.()
  }

  // Only reachable while no owned vehicle is chosen, since the picker is not
  // offered then.
  const handleCustomer = (id: string) => {
    onCustomerChange(id)
    onPairChanged?.()
    if (id && selectedVehicle?.customerId && selectedVehicle.customerId !== id) {
      onVehicleChange('')
    }
  }

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="space-y-2">
        <Label htmlFor={`${idPrefix}Customer`}>{t('checkIn.customer')}</Label>
        {ownerFromVehicle ? (
          <>
            <div
              id={`${idPrefix}Customer`}
              className="flex h-9 items-center rounded-md border bg-muted/40 px-3 text-sm"
            >
              <span className="truncate">
                {ownerFromVehicle.customer?.name ?? t('checkIn.vehicleOwner')}
              </span>
            </div>
            <p className="text-xs text-muted-foreground">{t('checkIn.ownerFromVehicle')}</p>
          </>
        ) : (
          <CustomerCombobox
            value={customerId}
            initialCustomer={initialCustomer ?? undefined}
            onChange={handleCustomer}
            placeholder={t('checkIn.selectCustomer')}
            noneLabel={t('checkIn.noCustomer')}
          />
        )}
      </div>

      <div className="space-y-2">
        <Label htmlFor={`${idPrefix}Vehicle`}>{t('checkIn.vehicle')}</Label>
        <div className="flex items-center gap-1.5">
          {/* Naming the customer narrows the list to theirs. Without one the
              whole workshop is searched, so staff can start from the plate. */}
          <div className="min-w-0 flex-1">
            <VehicleCombobox
              id={`${idPrefix}Vehicle`}
              value={vehicleId}
              onChange={handleVehicle}
              initialVehicle={selectedVehicle}
              customerId={customerId || undefined}
              allowNone={false}
              autoPick={false}
              placeholder={t('checkIn.selectVehicle')}
              emptyLabel={t('checkIn.noVehiclesFound')}
              noneYetLabel={t(
                customerId ? 'checkIn.noVehiclesForCustomer' : 'checkIn.noVehiclesFound'
              )}
            />
          </div>
          {/* The way back to another customer, since choosing a car narrows
              the list to that customer's cars. */}
          {vehicleId && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-9 w-9 shrink-0 p-0"
              onClick={clearVehicle}
              aria-label={t('checkIn.clearVehicle')}
              title={t('checkIn.clearVehicle')}
            >
              <X className="h-4 w-4" />
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}
