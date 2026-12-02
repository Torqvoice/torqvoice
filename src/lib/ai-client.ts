/**
 * The client every AI request goes out through, for a workshop's own provider
 * and for the platform's account alike: where each vendor answers, how long to
 * wait, and which parameters each model takes.
 */

import 'server-only'
import OpenAI from 'openai'
import {
  ANTHROPIC_BASE,
  ANTHROPIC_VERSION,
  OPENAI_BASE,
  normalizeBaseUrl,
} from '@/integrations/ai/models'

export interface AiConfig {
  provider: string
  apiKey: string
  model: string
  /** API root of an OpenAI-compatible server, for the connector that takes one. */
  baseUrl?: string
}

/**
 * How long one request may go unanswered. Somebody is waiting on every AI
 * request with a spinner, and the SDK's own default is ten minutes. A
 * reasoning model writing a long summary answers well inside two; a model
 * running on the workshop's own hardware may be a lot slower, so a
 * self-hosted server gets longer. For a streamed answer this is the wait for
 * the first words, not for the whole reply.
 */
export const AI_REQUEST_TIMEOUT_MS = 120_000
export const SELF_HOSTED_TIMEOUT_MS = 300_000

/** One more try when the provider hiccuped: a 500, an overloaded server. */
const AI_MAX_RETRIES = 1

/**
 * The longest pause a provider may ask for before that one retry. The SDK
 * otherwise sleeps for whatever Retry-After says, minutes if a rate-limited
 * account is told so, with nothing on screen. A provider that wants a longer
 * pause gets no retry, and the person hears at once that it is busy.
 */
export const MAX_RETRY_AFTER_MS = 5_000

export function retryAfterMs(headers: Headers): number | undefined {
  const ms = Number.parseFloat(headers.get('retry-after-ms') ?? '')
  if (!Number.isNaN(ms)) return ms
  const value = headers.get('retry-after')
  if (!value) return undefined
  const seconds = Number.parseFloat(value)
  if (!Number.isNaN(seconds)) return seconds * 1000
  const at = Date.parse(value)
  return Number.isNaN(at) ? undefined : at - Date.now()
}

/**
 * `fetch` for the SDK, marking a refusal that asks for a long pause as not
 * worth retrying (the SDK obeys `x-should-retry`). Everything else passes
 * through untouched.
 */
async function fetchWithoutLongWaits(
  input: string | URL | Request,
  init?: RequestInit
): Promise<Response> {
  const response = await fetch(input, init)
  if (response.ok) return response
  const wait = retryAfterMs(response.headers)
  if (wait === undefined || wait <= MAX_RETRY_AFTER_MS) return response
  const headers = new Headers(response.headers)
  headers.set('x-should-retry', 'false')
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

/**
 * Every provider gets its address spelled out. Left blank, the SDK would
 * read OPENAI_BASE_URL from the environment on its own, and completions
 * would quietly go somewhere the connector's key check never looked.
 */
export function createClient(
  config: AiConfig,
  { maxRetries = AI_MAX_RETRIES }: { maxRetries?: number } = {}
): OpenAI {
  const limits = {
    maxRetries,
    timeout: AI_REQUEST_TIMEOUT_MS,
    fetch: fetchWithoutLongWaits,
  }
  if (config.provider === 'anthropic') {
    return new OpenAI({
      ...limits,
      apiKey: config.apiKey,
      baseURL: `${ANTHROPIC_BASE}/`,
      defaultHeaders: {
        'anthropic-version': ANTHROPIC_VERSION,
      },
    })
  }
  if (config.provider === 'openai-compatible') {
    return new OpenAI({
      ...limits,
      timeout: SELF_HOSTED_TIMEOUT_MS,
      // The SDK refuses to start without a key; a server that wants none
      // ignores whatever the header says.
      apiKey: config.apiKey || 'none',
      baseURL: normalizeBaseUrl(config.baseUrl ?? ''),
    })
  }
  return new OpenAI({ ...limits, apiKey: config.apiKey, baseURL: OPENAI_BASE })
}

/**
 * OpenAI's reasoning models (the o-series and the GPT-5 family) reject the
 * classic `max_tokens` parameter with a 400 and only accept
 * `max_completion_tokens`; they likewise refuse any temperature other than the
 * default. Every current OpenAI chat model accepts `max_completion_tokens`, so
 * it is used across the board there. The Anthropic compatibility endpoint
 * keeps the classic parameter, and so does a self-hosted OpenAI-compatible
 * server: Ollama and LocalAI still only read `max_tokens`.
 *
 * Reasoning models spend billed-but-hidden thinking tokens inside the same
 * cap before producing a visible answer, so they get headroom on top of the
 * requested answer budget; without it the reply comes back truncated or empty.
 */
const REASONING_HEADROOM = 4000

/**
 * The o-series and GPT-5 and every later major version (5.6, 6, 6.1, 7, 10 and
 * on) reason before they answer; GPT-4.x, GPT-4o and GPT-3.5 do not.
 */
function isReasoningModel(model: string): boolean {
  return /^(?:o\d|gpt-(?:[5-9]|[1-9]\d+)(?=[.-]|$))/i.test(model)
}

/**
 * The Claude models that still take a temperature: the 3.x line and Claude 4
 * up to 4.6, with or without a date in the id. Claude 4.7 and every later
 * model (the 5 family, Fable, whatever comes next) answer a temperature with
 * a 400, so it is only sent to the models listed here. Those later models
 * also think before they answer, inside the same token cap, so they get the
 * same headroom as OpenAI's reasoning models.
 */
function isLegacyClaude(model: string): boolean {
  return /^claude-(?:[23]|instant)|^claude-(?:opus|sonnet|haiku)-4(?:-[0-6])?(?:-\d{8})?$/i.test(
    model
  )
}

export function completionTuning(
  config: AiConfig,
  maxTokens: number,
  temperature?: number
): { max_tokens?: number; max_completion_tokens?: number; temperature?: number } {
  if (config.provider === 'anthropic' && !isLegacyClaude(config.model)) {
    return { max_tokens: maxTokens + REASONING_HEADROOM }
  }
  if (config.provider !== 'openai') {
    return { max_tokens: maxTokens, ...(temperature !== undefined && { temperature }) }
  }
  const reasoning = isReasoningModel(config.model)
  return {
    max_completion_tokens: reasoning ? maxTokens + REASONING_HEADROOM : maxTokens,
    ...(temperature !== undefined && !reasoning && { temperature }),
  }
}

/** One request to a model, without the parts that differ per vendor. */
export interface AiRequest {
  messages: OpenAI.ChatCompletionMessageParam[]
  /** The answer's budget; thinking headroom is added for models that need it. */
  maxTokens: number
  temperature?: number
  tools?: OpenAI.ChatCompletionTool[]
}

/**
 * All a feature gets to talk to a model with. It never holds the key or the
 * SDK's own client, so a request on the platform's account cannot go out
 * without being counted.
 */
export interface AiClient {
  complete(request: AiRequest): Promise<OpenAI.ChatCompletion>
  stream(
    request: AiRequest,
    options?: { signal?: AbortSignal }
  ): Promise<AsyncIterable<OpenAI.ChatCompletionChunk>>
  /**
   * A chat cut down to what one request may hold, the oldest turns first. The
   * first message (the instructions) and the last (what was just asked) always
   * stay. A workshop's own provider decides for itself, so nothing is cut.
   */
  fit(messages: OpenAI.ChatCompletionMessageParam[]): {
    messages: OpenAI.ChatCompletionMessageParam[]
    dropped: number
  }
}
