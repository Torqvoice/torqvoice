import 'server-only'
import { isAiConfigured } from '@/features/integrations/Lib/ai'
import { getFeatures } from '@/lib/features'
import { canOpenAndEditSettings } from '@/lib/settings-access'

export interface ScanAvailability {
  available: boolean
  /** Set when scanning is off: the plan leaves AI out, or no AI provider is set up. */
  reason: 'notInPlan' | 'notConfigured' | null
  /** Whether this person may open settings to change that, so the line may link there. */
  canEditSettings: boolean
}

/** Whether a document can be scanned, and if not, why and who can change it. */
export async function scanAvailability(
  organizationId: string,
  userId: string,
  role: string
): Promise<ScanAvailability> {
  const editor = await canOpenAndEditSettings(userId, role)
  if (await isAiConfigured(organizationId))
    return { available: true, reason: null, canEditSettings: editor }
  // A provider can only be connected on a plan with AI, so without one
  // the plan is the reason, not the missing key.
  const features = await getFeatures(organizationId)
  return {
    available: false,
    reason: features.ai ? 'notConfigured' : 'notInPlan',
    canEditSettings: editor,
  }
}
