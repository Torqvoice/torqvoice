/** Longest answer Ask AI asks for. Plenty for a summary, short enough to stay cheap. */
export const ASK_AI_ANSWER_TOKENS = 1500

/**
 * Refused because the AI in the plan would be used and the screen that asked
 * had not said so; by `FeatureGatedError.feature`. The screen learns it from
 * the event, shows the notice, and the person asks again.
 */
export const PLATFORM_AI_NOTICE = 'platformAiNotice'
export const AI_NOTICE_NEEDED_EVENT = 'torqvoice:ai-notice-needed'

export const AI_MESSAGE_TYPES = {
  SUMMARY: 'summary',
  COMMON_ISSUES: 'common_issues',
} as const

/**
 * The workshop-wide assistant at /ai. Not part of the current release: while
 * false the sidebar has no link, the page is a 404 and its server actions
 * refuse. The record-scoped Ask AI sheet is separate and unaffected.
 */
export const WORKSHOP_CHAT_ENABLED = false
