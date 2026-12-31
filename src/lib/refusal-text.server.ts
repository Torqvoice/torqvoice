import { getTranslations } from 'next-intl/server'
import { UNEXPECTED_ERROR_MESSAGE } from '@/lib/public-error-message'

/**
 * The refusals every action can answer with, in the language of the person
 * who asked. They land in a toast or in the middle of a page, so they are
 * written for somebody in a workshop: what stopped, and who to ask.
 *
 * Nothing may look at these words to find out what happened. `forbidden` on
 * the result says that the role refused. The technician app has its own
 * refusals in with-api-auth.ts, which are fixed English that it reads.
 */
const ENGLISH = {
  forbidden: 'Your role does not let you do this. Ask the owner or an admin at your workshop.',
  signedOut: 'You have been signed out. Sign in again to go on.',
  noWorkshop:
    'Your account is not part of a workshop yet. Ask the owner or an admin to invite you.',
  somethingWrong: UNEXPECTED_ERROR_MESSAGE,
} as const

export type Refusal = keyof typeof ENGLISH

export async function refusalText(refusal: Refusal): Promise<string> {
  try {
    const t = await getTranslations('common.errors')
    return t(refusal)
  } catch {
    // Outside a request there is no language to take. English beats losing
    // the refusal itself.
    return ENGLISH[refusal]
  }
}
