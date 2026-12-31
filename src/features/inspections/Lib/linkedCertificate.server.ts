import 'server-only'
import { isAnotherOwnersInspection } from '@/features/inspections/Lib/inspectionOwner.server'
import { db } from '@/lib/db'

/**
 * The inspection whose certificate goes with an invoice or a quote: the one
 * linked to it, once it is finished. An unfinished inspection has no
 * certificate to give; it would say what has not been checked yet. Nor is one
 * that stayed with the vehicle's previous owner given to `customerId`, whom
 * the document is for: it names them.
 */
export async function linkedCertificateInspectionId(
  organizationId: string,
  inspectionId: string | null | undefined,
  customerId: string | null
): Promise<string | null> {
  if (!inspectionId) return null
  const inspection = await db.inspection.findFirst({
    where: { id: inspectionId, organizationId, status: 'completed' },
    select: { id: true, vehicleId: true },
  })
  if (!inspection) return null
  if (await isAnotherOwnersInspection(organizationId, inspection, customerId)) return null
  return inspection.id
}
