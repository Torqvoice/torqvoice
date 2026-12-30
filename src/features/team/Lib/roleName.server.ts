import { getTranslations } from 'next-intl/server'
import { db } from '@/lib/db'

/**
 * Refuses a role name the workshop already uses, by name. The database has
 * the last word, but all it can say is "something went wrong", and trying
 * again never helps.
 */
export async function assertRoleNameFree(
  organizationId: string,
  name: string,
  exceptRoleId?: string
): Promise<void> {
  const taken = await db.role.findFirst({
    where: { organizationId, name, ...(exceptRoleId && { id: { not: exceptRoleId } }) },
    select: { id: true },
  })
  if (!taken) return
  const t = await getTranslations('settings.team')
  throw new Error(t('roleNameTaken', { name }))
}
