import 'server-only'
import { aiSetup, ownAiProvider } from '@/features/integrations/Lib/ai'
import { localeNames, type Locale } from '@/i18n/config'
import OpenAI from 'openai'
import { type AiClient, type AiConfig, completionTuning, createClient } from '@/lib/ai-client'
import { isAccountLimitError } from '@/lib/ai-error'
import { aiErrorDescriber } from '@/lib/ai-error-message'
import { PLATFORM_AI_NOTICE } from '@/features/ai/constants'
import { FeatureGatedError, requireFeature } from '@/lib/features'
import { platformAiClient } from '@/lib/platform-ai'
import { vehicleName } from '@/lib/vehicle-name'

/** The same client under the name the rest of the app knows. */
export {
  AI_REQUEST_TIMEOUT_MS,
  completionTuning,
  createClient,
  MAX_RETRY_AFTER_MS,
  SELF_HOSTED_TIMEOUT_MS,
} from '@/lib/ai-client'

const NOT_CONNECTED = 'AI is not connected. Connect an AI provider in Settings → Integrations.'

/** The workshop's own provider, as something to send requests with. */
function ownClient(config: AiConfig): AiClient {
  const client = createClient(config)
  const params = (request: Parameters<AiClient['complete']>[0]) => ({
    model: config.model,
    messages: request.messages,
    ...(request.tools && { tools: request.tools }),
    ...completionTuning(config, request.maxTokens, request.temperature),
  })
  return {
    complete: (request) => client.chat.completions.create(params(request)),
    stream: (request, options) =>
      client.chat.completions.create({ ...params(request), stream: true }, options),
    fit: (messages) => ({ messages, dropped: 0 }),
  }
}

/**
 * What this workshop's AI requests go out through. The one way to a model.
 *
 * Its own provider when it has one: an active connection in the integrations
 * catalog, or the settings saved before AI moved there, adopted into one on
 * this first call. A provider that is connected but broken stays broken, and
 * says so; it is never quietly replaced, because what is sent would then go to
 * a company the workshop did not choose. Only a workshop with none may get the
 * AI included in its plan (lib/platform-ai).
 *
 * `noticeShown` is whether the screen that asks had said that the AI in the
 * plan is used and what is sent where. A tab is kept open for days, so one that
 * did not know is refused, not answered: it shows the notice and asks again.
 * It changes nothing for a workshop with its own provider.
 */
export async function aiClient(organizationId: string, noticeShown = false): Promise<AiClient> {
  await requireFeature(organizationId, 'ai')

  const setup = await aiSetup(organizationId)
  if (setup) {
    return ownClient({
      provider: setup.provider,
      apiKey: setup.apiKey,
      model: setup.model,
      ...(setup.baseUrl && { baseUrl: setup.baseUrl }),
    })
  }

  if (await ownAiProvider(organizationId)) throw new Error(NOT_CONNECTED)
  const included = await platformAiClient(organizationId)
  if (!included) throw new Error(NOT_CONNECTED)
  if (!noticeShown) {
    throw new FeatureGatedError(
      PLATFORM_AI_NOTICE,
      'This workshop now uses the AI included in its plan, run by Anthropic. Reload the page and try again.'
    )
  }
  return included
}

/**
 * What a failed request is thrown on as: the workshop's limit exactly as it
 * is, which `withAuth` turns into `gated`, and everything else as one line in
 * the language of whoever asked.
 */
export async function aiFailure(error: unknown): Promise<Error> {
  // By name, as `withAuth` does: tests replace the module the class is from.
  if (error instanceof Error && error.name === 'FeatureGatedError') return error
  return new Error((await aiErrorDescriber())(error))
}

function languageInstruction(locale: Locale): string {
  if (locale === 'en') return ''
  const name = localeNames[locale] || locale
  return `\n\nIMPORTANT: You MUST respond entirely in ${name}.`
}

async function chatCompletion(
  organizationId: string,
  systemPrompt: string,
  userPrompt: string,
  noticeShown: boolean
): Promise<string> {
  const client = await aiClient(organizationId, noticeShown)

  try {
    const response = await client.complete({
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      maxTokens: 2000,
      temperature: 0.7,
    })

    return response.choices[0]?.message?.content ?? ''
  } catch (error) {
    const failure = await aiFailure(error)
    if (failure !== error) console.error('[ai] chat completion failed:', error)
    throw failure
  }
}

export async function visionCompletion(
  organizationId: string,
  systemPrompt: string,
  userText: string,
  imageUrls: string | string[],
  noticeShown = false,
  /** For a document with more to copy out of it than one form's fields. */
  { maxTokens = 1000, temperature = 0.3 }: { maxTokens?: number; temperature?: number } = {}
): Promise<string> {
  const client = await aiClient(organizationId, noticeShown)

  const urls = Array.isArray(imageUrls) ? imageUrls : [imageUrls]
  const content: Array<
    { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }
  > = [
    { type: 'text', text: userText },
    ...urls.map((url) => ({ type: 'image_url' as const, image_url: { url } })),
  ]

  try {
    const response = await client.complete({
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content },
      ],
      maxTokens,
      temperature,
    })

    return response.choices[0]?.message?.content ?? ''
  } catch (error) {
    const failure = await aiFailure(error)
    if (failure !== error) console.error('[ai] vision completion failed:', error)
    throw failure
  }
}

// ─── AI Feature Functions ────────────────────────────────────────────────────

export interface ServiceContext {
  vehicleMake: string | null
  vehicleModel: string | null
  vehicleYear: number | null
  licensePlate?: string | null
  serviceType: string
  serviceTitle: string
  parts: { name: string; quantity: number }[]
  labor: { description: string; hours: number }[]
}

export async function generateServiceDescription(
  organizationId: string,
  context: ServiceContext,
  locale: Locale = 'en',
  noticeShown = false
): Promise<string> {
  const systemPrompt = `You are a professional automotive service writer. Generate a clear, professional service description for a customer-facing invoice. Be concise but thorough. Do not include pricing. Write in plain text, no markdown.${languageInstruction(locale)}`

  const partsStr =
    context.parts.length > 0
      ? context.parts.map((p) => `- ${p.name} (qty: ${p.quantity})`).join('\n')
      : 'No parts listed'

  const laborStr =
    context.labor.length > 0
      ? context.labor.map((l) => `- ${l.description} (${l.hours}h)`).join('\n')
      : 'No labor listed'

  const vehicleStr = context.vehicleMake
    ? `${context.vehicleYear} ${context.vehicleMake} ${context.vehicleModel}${context.licensePlate ? ` (${context.licensePlate})` : ''}`
    : 'None (parts-only sale, no vehicle)'

  const userPrompt = `Vehicle: ${vehicleStr}
Service type: ${context.serviceType}
Title: ${context.serviceTitle}

Parts used:
${partsStr}

Labor performed:
${laborStr}

Write a professional service description and diagnostic notes for the invoice.`

  return chatCompletion(organizationId, systemPrompt, userPrompt, noticeShown)
}

export interface ServiceHistoryRecord {
  title: string
  description: string | null
  serviceDate: Date | null
  startDateTime?: Date | null
  type: string
  cost: number
  mileage: number | null
}

export async function summarizeServiceHistory(
  organizationId: string,
  vehicle: { make: string; model: string; year: number; licensePlate?: string | null },
  records: ServiceHistoryRecord[],
  locale: Locale = 'en',
  noticeShown = false
): Promise<string> {
  const systemPrompt = `You are an automotive service advisor. Summarize a vehicle's complete service history as structured JSON.

Return ONLY valid JSON, no markdown, no explanation. Use this exact schema:
{"overview":"1-2 sentence general condition summary","majorWork":[{"title":"Work title","date":"YYYY-MM-DD or null","cost":0}],"recurringIssues":[{"title":"Issue name","description":"Brief explanation of the pattern"}],"upcomingMaintenance":[{"item":"Maintenance item","urgency":"high|medium|low","reason":"Why it's needed"}]}

majorWork: list the 3-5 most significant services performed (most recent first).
recurringIssues: list any patterns or repeated problems with title and description (empty array if none).
upcomingMaintenance: predict 2-4 likely upcoming needs based on mileage, age, and service history.${languageInstruction(locale)}`

  const recordsStr = records
    .map(
      (r) =>
        `- ${r.serviceDate ? new Date(r.startDateTime ?? r.serviceDate).toISOString().slice(0, 10) : 'Unknown date'}: ${r.title} (${r.type}) — Cost: ${r.cost}${r.mileage ? `, Mileage: ${r.mileage}` : ''}${r.description ? `\n  Notes: ${r.description}` : ''}`
    )
    .join('\n')

  const userPrompt = `Vehicle: ${vehicleName(vehicle)}${vehicle.licensePlate ? ` (${vehicle.licensePlate})` : ''}

Service history (${records.length} records):
${recordsStr || 'No service records found.'}

Return JSON only.`

  return chatCompletion(organizationId, systemPrompt, userPrompt, noticeShown)
}

export async function getCommonIssues(
  organizationId: string,
  vehicle: { make: string; model: string; year: number },
  locale: Locale = 'en',
  noticeShown = false
): Promise<string> {
  const systemPrompt = `You are an expert automotive technician. Return a JSON array of exactly 5 critical known issues for the requested vehicle, sorted by severity and cost (highest first). Only serious, well-documented problems.

Return ONLY valid JSON, no markdown, no explanation. Use this exact schema:
[{"title":"Issue name","description":"1-2 sentence explanation","cost":"X,XXX–X,XXX","risk":"safety|engine|transmission|electrical|other","severity":5}]

severity is 1-5 based on how widely reported the issue is (5 = extremely common/well-documented, affects majority of vehicles; 1 = rare but critical).${languageInstruction(locale)}`

  const userPrompt = `What are the 5 most critical and common issues with the ${vehicleName(vehicle)}? Return JSON only.`

  return chatCompletion(organizationId, systemPrompt, userPrompt, noticeShown)
}

/**
 * The answer budget of a connection test. The reply is never read, so this
 * is the smallest cap no model turns down: OpenAI's Responses API refuses
 * one under 16 outright, and a cap of 1 made its GPT-5 models fail other
 * tools' health checks. `completionTuning` adds the thinking headroom on top
 * for the models that need it, as it does for a real request. The cap is a
 * ceiling; the test costs the few tokens of a one-word reply.
 */
const PROBE_TOKENS = 16

/**
 * OpenAI's GPT-5 family answers a cap that ran out before the reply was
 * whole with a 400 where the other models return a cut-off reply. Either way
 * the key was accepted, the account could pay and the model ran.
 */
function cutOffByTokenCap(error: unknown): boolean {
  return (
    error instanceof OpenAI.APIError &&
    error.status === 400 &&
    /max_tokens or model output limit was reached/i.test(error.message)
  )
}

/** How long a connection test waits on the model before it gives up. */
const PROBE_TIMEOUT_MS = 30_000

/**
 * A failure that says nothing about the key: the provider was busy, down or
 * slow, or never answered. A real rate limit is one of these; an account
 * that cannot pay is not, though it arrives under the same status.
 */
function providerTrouble(error: unknown): boolean {
  if (!(error instanceof OpenAI.APIError)) return false
  if (error.status === undefined || error.status >= 500) return true
  return error.status === 429 && !isAccountLimitError(error)
}

/**
 * One tiny completion on the model the workshop chose, for a connector's
 * connection test. Listing models proves the key exists; only a completion
 * proves the account has credit and the key may use that model, and without
 * it a test passed on a connection where every request then failed. It goes
 * out the way real requests do, and a failure is worded the way theirs is.
 *
 * Any reply passes, an empty or cut-off one included: what it says is not
 * the question. No temperature is sent, because several models refuse one.
 *
 * It is asked once and not for long, shorter than a real request: somebody
 * is watching a spinner on the connection page, and a busy provider is not
 * worth a second try here. And a failed test switches the connection off, so when
 * the provider was merely busy the answer is `inconclusive`: the caller
 * falls back to the check it had before rather than turn off an AI
 * connection that works.
 */
export async function probeAiModel(
  config: AiConfig
): Promise<{ ok: boolean; message?: string; inconclusive?: boolean }> {
  const client = createClient(config)
  try {
    await client.chat.completions.create(
      {
        model: config.model,
        messages: [{ role: 'user', content: 'Reply with OK.' }],
        ...completionTuning(config, PROBE_TOKENS),
      },
      { maxRetries: 0, timeout: PROBE_TIMEOUT_MS }
    )
    return { ok: true }
  } catch (error) {
    if (cutOffByTokenCap(error)) return { ok: true }
    console.error('[ai] connection test failed:', error)
    return {
      ok: false,
      message: (await aiErrorDescriber())(error),
      ...(providerTrouble(error) && { inconclusive: true }),
    }
  }
}
