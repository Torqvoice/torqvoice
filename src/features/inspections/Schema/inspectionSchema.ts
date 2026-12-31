import { z } from 'zod'
import { VEHICLE_CATEGORY_MAX } from '../Lib/vehicleCategories'
import { READING_MAX } from '@/lib/input-limits'

export const createInspectionSchema = z.object({
  vehicleId: z.string().min(1, 'Vehicle is required'),
  templateId: z.string().min(1, 'Template is required'),
  mileage: z.coerce.number().int().min(0).max(READING_MAX).optional(),
  /** The booked job this inspection is the work of, when started from one. */
  serviceRecordId: z.string().min(1).optional(),
})

/** Only what is named is changed: somebody else may be on the same check. */
export const updateInspectionItemSchema = z.object({
  // "attention" is the EU minor category and "fail" the major one; see
  // Lib/conditions.ts for why the stored names differ from the EU wording.
  condition: z
    .enum(['pass', 'fail', 'attention', 'dangerous', 'not_applicable', 'not_inspected'])
    .optional(),
  notes: z.string().optional(),
  imageUrls: z.array(z.string()).optional(),
  measuredValue: z.number().nullable().optional(),
  textValue: z.string().nullable().optional(),
})

/** Roadworthiness certificate fields — Directive 2014/45/EU Annex IV. */
export const updateInspectionDetailsSchema = z.object({
  mileage: z.coerce.number().int().min(0).max(READING_MAX).nullable().optional(),
  // An EU code such as M1, or a category the workshop wrote itself.
  vehicleCategory: z.string().max(VEHICLE_CATEGORY_MAX).nullable().optional(),
  certificateNumber: z.string().max(64).nullable().optional(),
  // The inspector is picked from the workshop's technicians; the name is
  // snapshotted from the chosen record rather than sent by the client.
  technicianId: z.string().nullable().optional(),
  testLocation: z.string().max(200).nullable().optional(),
  nextTestDue: z.coerce.date().nullable().optional(),
  notes: z.string().max(5000).nullable().optional(),
})

export type CreateInspectionInput = z.infer<typeof createInspectionSchema>
export type UpdateInspectionItemInput = z.infer<typeof updateInspectionItemSchema>
export type UpdateInspectionDetailsInput = z.infer<typeof updateInspectionDetailsSchema>
