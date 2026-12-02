/**
 * The AI included in the Enterprise plan on the cloud: one Anthropic account
 * owned by the platform, for paid workshops that have not connected an AI
 * provider of their own. The same arrangement as Platform SMS (platform-sms),
 * down to there being nothing to turn on.
 *
 * The account is entered in the torqvoice.com admin, which writes the rows
 * below into `system_settings`; this app only reads them. They are kept out of
 * SYSTEM_SETTING_KEYS on purpose, so the app's own admin page neither shows
 * nor overwrites the key.
 *
 * The key is sealed, and opened only in this file, inside the one function
 * that has already counted the request against the workshop's day and the
 * month's ceiling. Nothing exported here hands it out, or a client that holds
 * it, so no caller can use it uncounted.
 */

import 'server-only'
import OpenAI from 'openai'
import { openSealed } from '@/features/integrations/Lib/vault'
import {
  type AiClient,
  type AiRequest,
  completionTuning,
  createClient,
  retryAfterMs,
} from './ai-client'
import { PlatformAiError } from './ai-error'
import { isCloudInstance } from './cloud-instance'
import { db } from './db'
import { isDemoMode } from './demo'
import { FeatureGatedError, subscriptionLapsed } from './features'
import {
  type AiReservation,
  aiUseSoFar,
  giveBackAiUse,
  reserveAiUse,
  settleAiUse,
} from './platform-ai-usage'
import { zonedDayKey } from './timezone'
import { workshopTimeZone } from './workshop-timezone'

/** Keep in step with the torqvoice.com admin, which writes these rows. */
export const PLATFORM_AI_KEYS = {
  ENABLED: 'platformAi.enabled',
  API_KEY: 'platformAi.apiKey',
  MODEL: 'platformAi.model',
  INPUT_PRICE: 'platformAi.inputPrice',
  OUTPUT_PRICE: 'platformAi.outputPrice',
  TOKENS_PER_DAY: 'platformAi.tokensPerDay',
  MONTHLY_CEILING_USD: 'platformAi.monthlyCeilingUsd',
} as const

const workshopKeys = (organizationId: string) => ({
  tokensPerDay: `platformAi.workshop.${organizationId}.tokensPerDay`,
  stopped: `platformAi.workshop.${organizationId}.stopped`,
})

/** What a limit reached is refused as, by `FeatureGatedError.feature`. */
export const PLATFORM_AI_DAILY = 'platformAiDaily'
export const PLATFORM_AI_PAUSED = 'platformAiPaused'

// ─── The account ────────────────────────────────────────────────────────────

interface Account {
  sealedKey: string
  model: string
  /** USD per million tokens, which is also USD millionths per token. */
  inputPrice: number
  outputPrice: number
  tokensPerDay: number
  ceilingMicros: number
}

const decimal = (value: string | undefined) =>
  /^\d{1,9}(\.\d{1,9})?$/.test(value ?? '') ? Number(value) : Number.NaN
const whole = (value: string | undefined) =>
  /^\d{1,12}$/.test(value ?? '') ? Number(value) : Number.NaN

/**
 * The key inside the seal, or why it cannot be opened. The reason is one of
 * ours and never the error itself, so nothing of the key can be in it.
 */
function openKey(sealed: string): { key: string } | { problem: string } {
  const secret = process.env.PLATFORM_AI_ENCRYPTION_KEY?.trim() ?? ''
  if (!secret) return { problem: 'PLATFORM_AI_ENCRYPTION_KEY is not set on this server' }
  if (!/^[0-9a-f]{64}$/i.test(secret)) {
    return { problem: 'PLATFORM_AI_ENCRYPTION_KEY is not 32 bytes as 64 hex characters' }
  }
  if (!sealed) return { problem: `${PLATFORM_AI_KEYS.API_KEY} is missing` }
  try {
    const { apiKey } = openSealed(sealed, () => Buffer.from(secret, 'hex'))
    if (typeof apiKey === 'string' && apiKey.trim()) return { key: apiKey.trim() }
    return { problem: `${PLATFORM_AI_KEYS.API_KEY} is empty` }
  } catch {
    return {
      problem: `${PLATFORM_AI_KEYS.API_KEY} cannot be opened with this PLATFORM_AI_ENCRYPTION_KEY; it must be the same on torqvoice.com`,
    }
  }
}

let lastProblem = ''

/**
 * Says once why the AI is off although it was switched on, and again only
 * when the reason changes or it broke anew: every page asks, and the line is
 * for whoever is setting it up.
 */
function reportProblems(problems: string[]): void {
  const problem = problems.join('; ')
  if (problem && problem !== lastProblem) {
    console.error(`[platform-ai] switched on, but off until this is put right: ${problem}`)
  }
  lastProblem = problem
}

/** The account when every part of it is there and valid, otherwise nothing. */
async function readAccount(): Promise<Account | null> {
  const rows = await db.systemSetting.findMany({
    where: { key: { in: Object.values(PLATFORM_AI_KEYS) } },
    select: { key: true, value: true },
  })
  const stored = new Map(rows.map((row) => [row.key, row.value.trim()]))
  if (stored.get(PLATFORM_AI_KEYS.ENABLED) !== 'true') {
    reportProblems([])
    return null
  }

  const account: Account = {
    sealedKey: stored.get(PLATFORM_AI_KEYS.API_KEY) ?? '',
    model: stored.get(PLATFORM_AI_KEYS.MODEL) ?? '',
    inputPrice: decimal(stored.get(PLATFORM_AI_KEYS.INPUT_PRICE)),
    outputPrice: decimal(stored.get(PLATFORM_AI_KEYS.OUTPUT_PRICE)),
    tokensPerDay: whole(stored.get(PLATFORM_AI_KEYS.TOKENS_PER_DAY)),
    ceilingMicros: Math.floor(
      decimal(stored.get(PLATFORM_AI_KEYS.MONTHLY_CEILING_USD)) * 1_000_000
    ),
  }
  // A half-entered account would either fail every request or, without its
  // prices, spend money nobody counts.
  const opened = openKey(account.sealedKey)
  const problems = [
    ...('problem' in opened ? [opened.problem] : []),
    ...[
      [PLATFORM_AI_KEYS.MODEL, /^claude-[a-z0-9.-]{1,80}$/i.test(account.model)] as const,
      [PLATFORM_AI_KEYS.INPUT_PRICE, account.inputPrice > 0] as const,
      [PLATFORM_AI_KEYS.OUTPUT_PRICE, account.outputPrice > 0] as const,
      [PLATFORM_AI_KEYS.TOKENS_PER_DAY, account.tokensPerDay > 0] as const,
      [PLATFORM_AI_KEYS.MONTHLY_CEILING_USD, account.ceilingMicros > 0] as const,
    ].flatMap(([key, valid]) => (valid ? [] : [`${key} is missing or not valid`])),
  ]
  reportProblems(problems)
  return problems.length === 0 ? account : null
}

const ACCOUNT_CACHE_MS = 15_000
let cachedAccount: { at: number; account: Promise<Account | null> } | null = null

/** Only for tests: forget what was read. */
export function resetPlatformAiCacheForTests(): void {
  cachedAccount = null
  lastProblem = ''
}

/**
 * The account for a page that only decides what to draw: read at most every
 * few seconds, since almost every page asks. A request that will be sent
 * always reads it again, so turning it off stops the next one.
 */
function accountForDisplay(): Promise<Account | null> {
  const now = Date.now()
  if (!cachedAccount || now - cachedAccount.at > ACCOUNT_CACHE_MS) {
    const account = readAccount()
    const entry = { at: now, account }
    cachedAccount = entry
    account.catch(() => {
      if (cachedAccount === entry) cachedAccount = null
    })
  }
  return cachedAccount.account
}

/** Whether the Enterprise plan includes AI right now, for the plans page. */
export async function platformAiIncludedInEnterprise(): Promise<boolean> {
  if (!isCloudInstance() || isDemoMode) return false
  try {
    return (await accountForDisplay()) !== null
  } catch (err) {
    console.error('[platform-ai] could not read the settings:', err)
    return false
  }
}

// ─── Who gets it ────────────────────────────────────────────────────────────

/**
 * An Enterprise plan that is being paid for. `active` only: a trial and a demo
 * given from the admin are both `trialing`, and are not what the account is
 * paid out of.
 */
async function hasPaidEnterprise(organizationId: string): Promise<boolean> {
  const subscription = await db.subscription.findUnique({
    where: { organizationId },
    select: { status: true, currentPeriodEnd: true, plan: { select: { name: true } } },
  })
  return (
    subscription?.status === 'active' &&
    subscription.plan.name.toLowerCase().includes('enterprise') &&
    !subscriptionLapsed(subscription.currentPeriodEnd)
  )
}

/** The workshop's own number of tokens a day, or null when it gets none. */
async function tokensPerDayFor(organizationId: string, account: Account): Promise<number | null> {
  const keys = workshopKeys(organizationId)
  const [paid, rows] = await Promise.all([
    hasPaidEnterprise(organizationId),
    db.systemSetting.findMany({
      where: { key: { in: [keys.tokensPerDay, keys.stopped] } },
      select: { key: true, value: true },
    }),
  ])
  const own = new Map(rows.map((row) => [row.key, row.value.trim()]))
  if (!paid || own.get(keys.stopped) === 'true') return null
  const limit = whole(own.get(keys.tokensPerDay))
  return Number.isNaN(limit) ? account.tokensPerDay : limit
}

/**
 * Whether this workshop could be given the included AI without its plan
 * changing: switched on in the admin, say, or its own provider disconnected.
 */
export async function platformAiPossible(organizationId: string): Promise<boolean> {
  return isCloudInstance() && !isDemoMode && (await hasPaidEnterprise(organizationId))
}

/**
 * Whether this workshop gets the included AI, as long as it has no provider of
 * its own; that half of the question is `ownAiProvider`'s.
 */
export async function platformAiOffered(
  organizationId: string,
  { fresh = false }: { fresh?: boolean } = {}
): Promise<boolean> {
  if (!isCloudInstance() || isDemoMode) return false
  const account = await (fresh ? readAccount() : accountForDisplay())
  return account !== null && (await tokensPerDayFor(organizationId, account)) !== null
}

/** The two clocks a request is counted on: the workshop's day, UTC's month. */
async function dayAndMonth(organizationId: string, now = new Date()) {
  return {
    day: zonedDayKey(now, await workshopTimeZone(organizationId)),
    month: now.toISOString().slice(0, 7),
  }
}

/** The shortest answer any AI feature asks for: what a photo is read into. */
const SMALLEST_ANSWER_TOKENS = 1_000

/**
 * The least a request can reserve on a model: an empty prompt, and the answer
 * with the thinking the model does before it. Less than this left and no
 * request fits. The torqvoice.com admin shows workshops at their limit by the
 * same numbers; change them there too.
 */
export function smallestRequest(
  model: string,
  answerTokens = SMALLEST_ANSWER_TOKENS
): { inputTokens: number; outputTokens: number } {
  return { inputTokens: OVERHEAD_TOKENS, outputTokens: outputTokensOf(model, answerTokens) }
}

/** The output cap a request is sent with, and reserved at. */
function outputTokensOf(model: string, answerTokens: number): number {
  const config = { provider: 'anthropic', apiKey: '', model }
  return completionTuning(config, answerTokens).max_tokens ?? answerTokens
}

/**
 * Which of the two limits leaves no room for even the smallest request with
 * this answer, or null. Only what a screen says: whether a request is sent is
 * decided when it is counted.
 */
export async function platformAiLimit(
  organizationId: string,
  answerTokens = SMALLEST_ANSWER_TOKENS
): Promise<typeof PLATFORM_AI_DAILY | typeof PLATFORM_AI_PAUSED | null> {
  const account = await accountForDisplay()
  if (!account) return null
  const [tokensPerDay, { day, month }] = await Promise.all([
    tokensPerDayFor(organizationId, account),
    dayAndMonth(organizationId),
  ])
  if (tokensPerDay === null) return null
  const used = await aiUseSoFar(organizationId, day, month)
  const { inputTokens, outputTokens } = smallestRequest(account.model, answerTokens)
  if (used.tokens + inputTokens + outputTokens > tokensPerDay) return PLATFORM_AI_DAILY
  const cost = inputTokens * account.inputPrice + outputTokens * account.outputPrice
  if (used.costMicros + cost > account.ceilingMicros) {
    return PLATFORM_AI_PAUSED
  }
  return null
}

// ─── The size of a request ──────────────────────────────────────────────────

/**
 * The most one request may hold. Haiku costs five times as much for a prompt
 * over 100,000 tokens, so the estimate, itself on the high side, is kept well
 * under it.
 */
export const MAX_INPUT_TOKENS = 90_000

/** The most any of the models charges for one image, whatever its size. */
const IMAGE_TOKENS = 5_000
/** What every request carries besides its text: roles, the tool preamble. */
const OVERHEAD_TOKENS = 600

/**
 * How many tokens a request may come to. Two bytes of UTF-8 to a token is
 * more than English uses (nearer four) and about what Cyrillic and Greek do,
 * so this errs on counting too much, which settling puts right.
 */
function estimateInputTokens(request: Pick<AiRequest, 'messages' | 'tools'>): number {
  let images = 0
  const text = JSON.stringify([request.messages, request.tools ?? []], (_key, value) => {
    if (value && typeof value === 'object' && value.type === 'image_url') {
      images += 1
      return null
    }
    return value
  })
  return Math.ceil(Buffer.byteLength(text, 'utf8') / 2) + images * IMAGE_TOKENS + OVERHEAD_TOKENS
}

/** Only pictures sent along: an address would have the account fetch a page. */
function hasRemoteImage(request: AiRequest): boolean {
  return request.messages.some(
    (message) =>
      Array.isArray(message.content) &&
      message.content.some(
        (part) => part.type === 'image_url' && !part.image_url.url.startsWith('data:image/')
      )
  )
}

const fit: AiClient['fit'] = (messages) => {
  const [first, ...rest] = messages
  if (!first || rest.length === 0) return { messages, dropped: 0 }
  const before = rest.length
  const tooLong = () => estimateInputTokens({ messages: [first, ...rest] }) > MAX_INPUT_TOKENS
  while (rest.length > 1 && tooLong()) {
    rest.shift()
    // A turn is a question and its answer, and a chat must open with a question.
    while (rest.length > 1 && rest[0].role !== 'user') rest.shift()
  }
  return { messages: [first, ...rest], dropped: before - rest.length }
}

// ─── When the provider says no ──────────────────────────────────────────────

const isAbort = (error: unknown) =>
  error instanceof OpenAI.APIUserAbortError ||
  (error instanceof Error && error.name === 'AbortError')

/**
 * What the person is told. The account is ours, so its limits, its credit and
 * its key are never theirs to fix: all of that is "busy, try again". Only what
 * is wrong with the request itself is said.
 */
function toPlatformError(error: unknown): PlatformAiError {
  const api = error instanceof OpenAI.APIError ? error : null
  if (api?.status === 413) return new PlatformAiError('imageTooLarge')
  if (api?.status === 400 || api?.status === 422) {
    if (/image/i.test(api.message) && /exceed|too large|maximum|size/i.test(api.message)) {
      return new PlatformAiError('imageTooLarge')
    }
    if (!/credit|billing|balance|spend|usage limit/i.test(api.message)) {
      return new PlatformAiError('unexpected')
    }
  }
  return new PlatformAiError('platformBusy')
}

/** For us, and without the key whatever the provider wrote. */
function logFailure(organizationId: string, model: string, key: string, error: unknown): void {
  const api = error instanceof OpenAI.APIError ? error : null
  const words = (error instanceof Error ? error.message : String(error))
    .replaceAll(key, '[key]')
    .replace(/sk-[\w-]{6,}/g, '[key]')
    .slice(0, 300)
  console.error(
    `[platform-ai] request failed: workshop=${organizationId} model=${model} ` +
      `status=${api?.status ?? 'none'} type=${api?.type ?? 'none'} ` +
      `request=${api?.requestID ?? 'none'} ${words}`
  )
}

/** One more try when the provider refused at once and may not a moment later. */
async function withOneRetry<T>(send: () => Promise<T>): Promise<T> {
  try {
    return await send()
  } catch (error) {
    // No status is a timeout or a dropped line: it may have been answered, and
    // paid for, so it is not asked twice.
    if (!(error instanceof OpenAI.APIError) || !error.status) throw error
    if (error.status !== 429 && error.status < 500) throw error
    const headers = error.headers
    // Set for a provider that asks for a long pause (ai-client).
    if (headers?.get('x-should-retry') === 'false') throw error
    const wait = headers ? retryAfterMs(headers) : undefined
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, wait ?? 500)))
    return send()
  }
}

// ─── The metered client ─────────────────────────────────────────────────────

interface Job {
  client: OpenAI
  params: OpenAI.ChatCompletionCreateParamsNonStreaming
  /** Replaces the estimate, when the provider said what was used. */
  settle(usage: OpenAI.CompletionUsage | null | undefined): Promise<void>
  /** Takes the request off the count when it cost nothing, and words the failure. */
  failed(error: unknown, free: boolean): Promise<unknown>
}

/**
 * Counts a request and only then opens the key to send it with. Everything is
 * read again here: turned off, stopped, over the limit, or paid for no longer,
 * and the request is not sent.
 */
async function startJob(organizationId: string, request: AiRequest): Promise<Job> {
  const account = isCloudInstance() && !isDemoMode ? await readAccount() : null
  const tokensPerDay = account && (await tokensPerDayFor(organizationId, account))
  if (!account || tokensPerDay === null) throw new PlatformAiError('platformBusy')

  if (hasRemoteImage(request)) throw new PlatformAiError('unexpected')
  const tuning = completionTuning(
    { provider: 'anthropic', apiKey: '', model: account.model },
    request.maxTokens,
    request.temperature
  )
  const inputTokens = estimateInputTokens(request)
  if (inputTokens > MAX_INPUT_TOKENS) throw new PlatformAiError('platformTooLarge')

  const price = (input: number, output: number) => ({
    inputTokens: input,
    outputTokens: output,
    costMicros: Math.ceil(input * account.inputPrice + output * account.outputPrice),
  })
  const reserved: AiReservation = {
    organizationId,
    ...(await dayAndMonth(organizationId)),
    ...price(inputTokens, outputTokensOf(account.model, request.maxTokens)),
  }
  const answer = await reserveAiUse(reserved, {
    tokensPerDay,
    ceilingMicros: account.ceilingMicros,
  })
  if (answer === 'daily') {
    throw new FeatureGatedError(
      PLATFORM_AI_DAILY,
      "Today's AI is used up. It starts again at midnight. Connect your own AI provider to keep going now."
    )
  }
  if (answer === 'ceiling') {
    console.error(
      `[platform-ai] the monthly ceiling stopped a request of workshop=${organizationId}`
    )
    throw new FeatureGatedError(
      PLATFORM_AI_PAUSED,
      'The included AI is paused for now. Connect your own AI provider to keep going.'
    )
  }

  // What was counted stays counted if it cannot be corrected.
  const quietly = (work: Promise<void>) =>
    work.catch((err) => {
      console.error(`[platform-ai] could not correct the usage of workshop=${organizationId}:`, err)
    })

  // readAccount only answers with a key that opens.
  const opened = openKey(account.sealedKey)
  const apiKey = 'key' in opened ? opened.key : ''
  return {
    client: createClient(
      { provider: 'anthropic', apiKey, model: account.model },
      { maxRetries: 0 }
    ),
    params: {
      model: account.model,
      messages: request.messages,
      ...(request.tools && { tools: request.tools }),
      ...tuning,
    },
    async settle(usage) {
      if (!usage) return
      await quietly(settleAiUse(reserved, price(usage.prompt_tokens, usage.completion_tokens)))
    },
    async failed(error, free) {
      if (free) await quietly(giveBackAiUse(reserved))
      if (isAbort(error)) return error
      logFailure(organizationId, account.model, apiKey, error)
      return toPlatformError(error)
    },
  }
}

/** What a socket error says when no connection was ever made. */
const NEVER_CONNECTED = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED'])

function neverConnected(error: unknown, depth = 0): boolean {
  if (!(error instanceof Error) || depth > 4) return false
  // Every address of a name tried and failed: only when each one did.
  if (error instanceof AggregateError && error.errors.length > 0) {
    return error.errors.every((each) => neverConnected(each, depth + 1))
  }
  const { code, syscall } = error as Error & { code?: unknown; syscall?: unknown }
  if (NEVER_CONNECTED.has(String(code)) || syscall === 'connect') return true
  return neverConnected(error.cause, depth + 1)
}

/**
 * Whether a request certainly cost nothing: the provider answered with a
 * refusal, or was never reached. A line that dropped, a reply that could not
 * be read, a timeout and a request given up on may all have been answered,
 * and paid for, so they stay counted.
 */
const refusedOutright = (error: unknown) =>
  error instanceof OpenAI.APIConnectionError
    ? !(error instanceof OpenAI.APIConnectionTimeoutError) && neverConnected(error.cause)
    : error instanceof OpenAI.APIError && error.status !== undefined && error.status >= 400

async function* metered(
  job: Job,
  chunks: AsyncIterable<OpenAI.ChatCompletionChunk>,
  signal: AbortSignal | undefined
): AsyncGenerator<OpenAI.ChatCompletionChunk> {
  let usage: OpenAI.CompletionUsage | null = null
  try {
    for await (const chunk of chunks) {
      if (chunk.usage) usage = chunk.usage
      yield chunk
    }
  } catch (error) {
    // It was accepted, so it is paid for, first word or none.
    throw await job.failed(error, false)
  }
  // Only a reply that ran to its end says what it used. One the reader closed
  // half way is paid for too, and keeps the estimate.
  if (!signal?.aborted) await job.settle(usage)
}

/** The included AI for a workshop without a provider of its own, or null. */
export async function platformAiClient(organizationId: string): Promise<AiClient | null> {
  if (!isCloudInstance() || isDemoMode) return null
  const account = await readAccount()
  if (!account || (await tokensPerDayFor(organizationId, account)) === null) return null

  return {
    fit,
    async complete(request) {
      const job = await startJob(organizationId, request)
      let response: OpenAI.ChatCompletion
      try {
        response = await withOneRetry(() => job.client.chat.completions.create(job.params))
      } catch (error) {
        throw await job.failed(error, refusedOutright(error))
      }
      await job.settle(response.usage)
      return response
    },
    async stream(request, options) {
      const job = await startJob(organizationId, request)
      try {
        const chunks = await withOneRetry(() =>
          job.client.chat.completions.create(
            { ...job.params, stream: true, stream_options: { include_usage: true } },
            options
          )
        )
        return metered(job, chunks, options?.signal)
      } catch (error) {
        throw await job.failed(error, refusedOutright(error))
      }
    },
  }
}
