import { z } from 'zod'
import { VEHICLE_YEAR_MIN, vehicleYearMax } from '@/features/vehicles/Lib/vehicleYear'
import { NAME_MAX_LENGTH, SHORT_TEXT_MAX_LENGTH } from '@/lib/input-limits'
import { normalizePlate } from '@/lib/license-plate'

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => value || null)

/**
 * A vehicle typed on a quote: the vehicle form's limits, with only a make or
 * a model required. The rest is asked for when it is saved as a vehicle.
 */
export const typedVehicleSchema = z
  .object({
    /** An empty box is a year nobody gave. */
    year: z.preprocess(
      (value) => (value === '' || value === undefined ? null : value),
      z.coerce
        .number()
        .int()
        .min(VEHICLE_YEAR_MIN, 'Year must be after 1900')
        .max(vehicleYearMax(), 'Year is too far in the future')
        .nullable()
    ),
    make: text(NAME_MAX_LENGTH),
    model: text(NAME_MAX_LENGTH),
    licensePlate: text(SHORT_TEXT_MAX_LENGTH).transform((value) => normalizePlate(value)),
    vin: text(SHORT_TEXT_MAX_LENGTH),
  })
  .refine((vehicle) => vehicle.make !== null || vehicle.model !== null, {
    message: 'Enter a make or a model',
    path: ['make'],
  })
