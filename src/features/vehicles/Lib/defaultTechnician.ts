import { db, type TxClient } from '@/lib/db'

/** The settings that name a workshop's default technician. */
export const DEFAULT_TECHNICIAN_SETTING_KEYS = [
  'workshop.defaultTechnicianId',
  'workshop.defaultTechnician',
] as const

/**
 * The technician a new job is given when nobody chose one: the workshop's
 * default by id, or by the name older installs saved. Only an active
 * technician of this workshop's; a default that was deactivated or points
 * elsewhere leaves the job unassigned. Every way a job is raised (a new work
 * order, a quote converted) goes through here, so a job shows up on the same
 * dashboard and in the same technician app list however it was made.
 */
export async function resolveDefaultTechnician(
  organizationId: string,
  settings: Record<string, string>,
  client: Pick<TxClient, 'technician'> = db
): Promise<{ id: string; name: string } | null> {
  const defaultId = settings['workshop.defaultTechnicianId']
  if (defaultId) {
    const tech = await client.technician.findFirst({
      where: { id: defaultId, organizationId, isActive: true },
      select: { id: true, name: true },
    })
    if (tech) return tech
  }
  // Legacy fallback: look up by name
  const defaultName = settings['workshop.defaultTechnician']
  if (defaultName) {
    const tech = await client.technician.findFirst({
      where: { organizationId, name: defaultName, isActive: true },
      select: { id: true, name: true },
    })
    if (tech) return tech
  }
  return null
}
