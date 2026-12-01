'use server'

import { includedAi } from '@/features/integrations/Lib/ai'
import { withAuth } from '@/lib/with-auth'

/**
 * Whether AI here is the one in the workshop's plan, right now. Asked when a
 * place that sends something to AI opens, by whoever works here: several
 * roles reach one, each through a permission of its own, and all of them must
 * be told where things are sent.
 */
export async function getIncludedAiStatus() {
  return withAuth(
    async ({ organizationId }) => ({
      included: await includedAi(organizationId, { fresh: true }),
    }),
    { allowDuringRestore: true }
  )
}
