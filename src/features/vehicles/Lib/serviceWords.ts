import { statusMessageKeys } from '../Components/service-detail/types'

/**
 * Status keys under service.basicInfo.statusOptions, by stored value. A
 * booking stores `scheduled`, and older demo data still has `in_progress`
 * from before the values were hyphenated.
 */
const STATUS_KEYS: Record<string, string> = {
  ...statusMessageKeys,
  scheduled: 'scheduled',
  in_progress: 'in_progress',
  waiting_parts: 'waiting_parts',
}

const TYPES = new Set(['maintenance', 'repair', 'upgrade', 'inspection'])

/** The words themselves, for `t` of `service.basicInfo` in any language. */
export function serviceWords(t: (key: string) => string) {
  return {
    status: (value: string) =>
      STATUS_KEYS[value] ? t(`statusOptions.${STATUS_KEYS[value]}`) : value,
    type: (value: string) => (TYPES.has(value) ? t(`typeOptions.${value}`) : value),
  }
}
