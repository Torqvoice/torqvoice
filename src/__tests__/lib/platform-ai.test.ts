// @vitest-environment node
/**
 * AI without an AI provider of your own.
 *
 * A paid Enterprise workshop on the cloud that has connected no provider runs
 * on the platform's Anthropic account: so many tokens a day for the workshop,
 * so much money a month for everybody. A workshop with a provider of its own,
 * working or not, is untouched. What a request may use is counted before it is
 * sent and put right afterwards, the key is never anywhere but the request to
 * Anthropic, and whatever is wrong with the account reads as "busy".
 *
 * The counting itself is SQL and is tested on PostgreSQL in
 * db/platform-ai-usage.db.test.ts; here a ledger in memory stands in for it.
 */

import { createCipheriv, randomBytes } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const isCloudInstance = vi.fn()
vi.mock('@/lib/cloud-instance', () => ({ isCloudInstance: () => isCloudInstance() }))

const demo = { on: false }
vi.mock('@/lib/demo', () => ({
  get isDemoMode() {
    return demo.on
  },
}))

// ─── The database ───────────────────────────────────────────────────────────

let systemSettings: Record<string, string> = {}
let appSettings: Record<string, string> = {}
let connections: {
  id: string
  connectorId: string
  status: string
  credentials?: string
  settings: object
}[] = []
let subscription: {
  status: string
  stripeSubscriptionId?: string | null
  currentPeriodEnd: Date | null
  plan: { name: string }
} | null = null

const settingsOf = (all: Record<string, string>, keys: string[]) =>
  Object.entries(all)
    .filter(([key]) => keys.includes(key))
    .map(([key, value]) => ({ key, value, userId: null }))

type ConnectionWhere = { status: string | { in: string[] } }
const matching = (where: ConnectionWhere) =>
  connections.filter((row) =>
    typeof where.status === 'string'
      ? row.status === where.status
      : where.status.in.includes(row.status)
  )

const systemSettingFindMany = vi.fn(async ({ where }: { where: { key: { in: string[] } } }) =>
  settingsOf(systemSettings, where.key.in)
)
vi.mock('@/lib/db', () => ({
  db: {
    systemSetting: { findMany: (args: never) => systemSettingFindMany(args) },
    appSetting: {
      findMany: async ({ where }: { where: { key: { in: string[] } } }) =>
        settingsOf(appSettings, where.key.in),
    },
    subscription: { findUnique: async () => subscription },
    integrationConnection: {
      findMany: async ({ where }: { where: ConnectionWhere }) => matching(where),
      findFirst: async ({ where }: { where: ConnectionWhere & { connectorId: unknown } }) =>
        typeof where.connectorId === 'string' ? null : (matching(where)[0] ?? null),
      findUnique: async () => null,
    },
  },
}))

// ─── The ledger ─────────────────────────────────────────────────────────────

const days = new Map<string, { requests: number; input: number; output: number; cost: number }>()
const months = new Map<string, number>()
/** What was reserved, in order, whatever became of it. */
let reservations: { day: string; month: string; inputTokens: number; outputTokens: number }[] = []
let settleFails = false

vi.mock('@/lib/platform-ai-usage', () => {
  type Use = { inputTokens: number; outputTokens: number; costMicros: number }
  type Reserved = Use & { organizationId: string; day: string; month: string }
  const row = (r: Reserved) => {
    const key = `${r.organizationId}:${r.day}`
    if (!days.has(key)) days.set(key, { requests: 0, input: 0, output: 0, cost: 0 })
    return days.get(key) as { requests: number; input: number; output: number; cost: number }
  }
  const add = (r: Reserved, by: Use, requests: number) => {
    const day = row(r)
    day.requests += requests
    day.input += by.inputTokens
    day.output += by.outputTokens
    day.cost += by.costMicros
    months.set(r.month, (months.get(r.month) ?? 0) + by.costMicros)
  }
  return {
    reserveAiUse: async (
      want: Reserved,
      limits: { tokensPerDay: number; ceilingMicros: number }
    ) => {
      const day = row(want)
      const tokens = want.inputTokens + want.outputTokens
      if (day.input + day.output + tokens > limits.tokensPerDay) return 'daily'
      if ((months.get(want.month) ?? 0) + want.costMicros > limits.ceilingMicros) return 'ceiling'
      reservations.push(want)
      add(want, want, 1)
      return 'reserved'
    },
    settleAiUse: async (r: Reserved, used: Use) => {
      if (settleFails) throw new Error('database is away')
      add(
        r,
        {
          inputTokens: used.inputTokens - r.inputTokens,
          outputTokens: used.outputTokens - r.outputTokens,
          costMicros: used.costMicros - r.costMicros,
        },
        0
      )
    },
    giveBackAiUse: async (r: Reserved) =>
      add(
        r,
        {
          inputTokens: -r.inputTokens,
          outputTokens: -r.outputTokens,
          costMicros: -r.costMicros,
        },
        -1
      ),
    aiUseSoFar: async (org: string, day: string, month: string) => {
      const used = days.get(`${org}:${day}`)
      return {
        tokens: used ? used.input + used.output : 0,
        costMicros: months.get(month) ?? 0,
      }
    },
  }
})

const { aiClient, generateServiceDescription, visionCompletion } = await import('@/lib/ai')
const {
  isAiConfigured,
  configuredAiProvider,
  usesIncludedAi,
  aiSetup,
  includedAi,
  includedAiForLayout,
} = await import('@/features/integrations/Lib/ai')
const { configuredDictation, speechSetup } = await import('@/features/integrations/Lib/speech')
const { sealCredentials } = await import('@/features/integrations/Lib/vault')
const {
  platformAiIncludedInEnterprise,
  platformAiLimit,
  resetPlatformAiCacheForTests,
  smallestRequest,
} = await import('@/lib/platform-ai')

// ─── Anthropic ──────────────────────────────────────────────────────────────

const ORG = 'org'
const PLATFORM_KEY = 'sk-ant-platform-0123456789abcdef'
const OWN_KEY = 'sk-ant-own-9876543210fedcba'
const ENCRYPTION_KEY = 'ab'.repeat(32)

interface Sent {
  url: string
  authorization: string
  body: {
    model: string
    max_tokens?: number
    temperature?: number
    stream?: boolean
    stream_options?: { include_usage?: boolean }
    messages: { role: string; content: unknown }[]
  }
}
let sent: Sent[] = []
let answer: (request: Sent, signal?: AbortSignal | null) => Response | Promise<Response>

const reply = (usage: object | null = { prompt_tokens: 400, completion_tokens: 100 }) =>
  Response.json({
    id: 'msg',
    object: 'chat.completion',
    choices: [
      { index: 0, message: { role: 'assistant', content: 'Done.' }, finish_reason: 'stop' },
    ],
    ...(usage && { usage: { ...usage, total_tokens: 0 } }),
  })

const refusal = (status: number, message: string, headers: Record<string, string> = {}) =>
  Response.json({ error: { type: 'invalid_request_error', message } }, { status, headers })

const chunk = (content: string) =>
  `data: ${JSON.stringify({ id: 'msg', object: 'chat.completion.chunk', choices: [{ index: 0, delta: { content } }] })}\n\n`
const USAGE_CHUNK = `data: ${JSON.stringify({ id: 'msg', object: 'chat.completion.chunk', choices: [], usage: { prompt_tokens: 400, completion_tokens: 100, total_tokens: 500 } })}\n\ndata: [DONE]\n\n`
const streamed = (body: BodyInit) =>
  new Response(body, { headers: { 'content-type': 'text/event-stream' } })

vi.stubGlobal('fetch', async (url: string | URL | Request, init?: RequestInit) => {
  const request: Sent = {
    url: String(url),
    authorization: new Headers(init?.headers).get('authorization') ?? '',
    body: JSON.parse(String(init?.body)),
  }
  sent.push(request)
  return answer(request, init?.signal)
})

// ─── Setting up ─────────────────────────────────────────────────────────────

/** Sealed as torqvoice.com seals it, so the two sides are held to one format. */
function seal(value: object, hex = ENCRYPTION_KEY): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(hex, 'hex'), iv)
  const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()])
  return ['v1', ...[iv, cipher.getAuthTag(), data].map((b) => b.toString('base64url'))].join('.')
}

const account = (): Record<string, string> => ({
  'platformAi.enabled': 'true',
  'platformAi.apiKey': seal({ apiKey: PLATFORM_KEY }),
  'platformAi.model': 'claude-haiku-5-5',
  'platformAi.inputPrice': '0.1',
  'platformAi.outputPrice': '0.5',
  'platformAi.tokensPerDay': '1000000',
  'platformAi.monthlyCeilingUsd': '100',
})

const ask = (text = 'What was done last?') =>
  aiClient(ORG, true).then((client) =>
    client.complete({
      messages: [
        { role: 'system', content: 'Help.' },
        { role: 'user', content: text },
      ],
      maxTokens: 1500,
      temperature: 0.4,
    })
  )

const today = () => [...days.entries()].find(([key]) => key.startsWith(`${ORG}:`))?.[1]
const DAY_MS = 86_400_000
const output: string[] = []

beforeEach(() => {
  vi.stubEnv('PLATFORM_AI_ENCRYPTION_KEY', ENCRYPTION_KEY)
  vi.stubEnv('INTEGRATIONS_ENCRYPTION_KEY', 'cd'.repeat(32))
  isCloudInstance.mockReset().mockReturnValue(true)
  demo.on = false
  systemSettings = account()
  appSettings = { 'workshop.timezone': 'UTC' }
  connections = []
  subscription = { status: 'active', currentPeriodEnd: null, plan: { name: 'Enterprise (annual)' } }
  days.clear()
  months.clear()
  reservations = []
  settleFails = false
  sent = []
  answer = () => reply()
  resetPlatformAiCacheForTests()
  systemSettingFindMany.mockClear()
  output.length = 0
  for (const level of ['log', 'warn', 'error', 'info'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      output.push(
        args
          .map((a) => (a instanceof Error ? `${a.stack} ${JSON.stringify(a)}` : String(a)))
          .join(' ')
      )
    })
  }
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

/** Offered AI and able to use it, or neither: never a button that cannot work. */
async function expectAi(has: boolean) {
  resetPlatformAiCacheForTests()
  expect(await isAiConfigured(ORG)).toBe(has)
  expect(await usesIncludedAi(ORG)).toBe(has)
  if (has) await expect(ask()).resolves.toBeTruthy()
  else await expect(ask()).rejects.toThrow('AI is not connected')
  expect(sent).toHaveLength(has ? 1 : 0)
}

// ─── Who gets it ────────────────────────────────────────────────────────────

describe('a paid Enterprise workshop with no AI provider of its own', () => {
  it('has AI, on the platform account and the model saved for it', async () => {
    await expectAi(true)
    expect(sent[0]).toMatchObject({
      url: 'https://api.anthropic.com/v1/chat/completions',
      authorization: `Bearer ${PLATFORM_KEY}`,
      body: { model: 'claude-haiku-5-5' },
    })
  })

  it.each([
    'claude-haiku-5-5',
    'claude-sonnet-5-5',
    'claude-opus-5-5',
  ])('sends %s no temperature, and room to think before it answers', async (model) => {
    systemSettings['platformAi.model'] = model
    await ask()
    expect(sent[0].body).not.toHaveProperty('temperature')
    expect(sent[0].body.max_tokens).toBeGreaterThan(1500)
  })

  it('keeps AI through the grace after a period that just ended', async () => {
    if (subscription) subscription.currentPeriodEnd = new Date(Date.now() - 2 * DAY_MS)
    await expectAi(true)
  })

  it('keeps AI on a plan given by hand in the admin, which is active and has no end', async () => {
    if (subscription) subscription.stripeSubscriptionId = null
    await expectAi(true)
  })
})

describe('a staging deployment', () => {
  it('is a cloud instance like any other, whatever it is called', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://staging.example.com')
    if (subscription) {
      subscription = {
        ...subscription,
        stripeSubscriptionId: 'sub_test_mode',
        currentPeriodEnd: new Date(Date.now() + 20 * DAY_MS),
      }
    }
    await expectAi(true)
  })
})

describe('who does not get it', () => {
  const on = (change: Partial<NonNullable<typeof subscription>>) => {
    if (subscription) subscription = { ...subscription, ...change }
  }

  it.each<[string, () => void]>([
    [
      'a self-hosted install, whatever its database says',
      () => isCloudInstance.mockReturnValue(false),
    ],
    [
      'the public demo',
      () => {
        demo.on = true
      },
    ],
    [
      'a workshop without a subscription',
      () => {
        subscription = null
      },
    ],
    ['a Pro workshop', () => on({ plan: { name: 'Torq Pro (monthly)' } })],
    [
      'a trial with a card on file',
      () => on({ status: 'trialing', stripeSubscriptionId: 'sub_1' }),
    ],
    ['a demo given from the admin', () => on({ status: 'trialing', stripeSubscriptionId: null })],
    ['a plan that is behind on payment', () => on({ status: 'past_due' })],
    ['a cancelled plan', () => on({ status: 'canceled' })],
    [
      'a plan whose grace is over',
      () => on({ currentPeriodEnd: new Date(Date.now() - 4 * DAY_MS) }),
    ],
    [
      'a workshop stopped in the admin',
      () => {
        systemSettings[`platformAi.workshop.${ORG}.stopped`] = 'true'
      },
    ],
  ])('%s', async (_who, arrange) => {
    arrange()
    await expectAi(false)
  })

  it('reads nothing at all on a self-hosted install', async () => {
    isCloudInstance.mockReturnValue(false)
    await isAiConfigured(ORG)
    expect(systemSettingFindMany).not.toHaveBeenCalled()
  })

  it('is not stopped by another workshop being stopped', async () => {
    systemSettings['platformAi.workshop.other.stopped'] = 'true'
    await expectAi(true)
  })
})

describe('an account that is not ready', () => {
  it.each<[string, () => void]>([
    [
      'switched off',
      () => {
        systemSettings['platformAi.enabled'] = 'false'
      },
    ],
    [
      'never entered',
      () => {
        systemSettings = {}
      },
    ],
    [
      'without an encryption key on this server',
      () => vi.stubEnv('PLATFORM_AI_ENCRYPTION_KEY', ''),
    ],
    [
      'with an encryption key that is not 32 bytes',
      () => vi.stubEnv('PLATFORM_AI_ENCRYPTION_KEY', 'ab'.repeat(16)),
    ],
    [
      'sealed with another encryption key',
      () => {
        systemSettings['platformAi.apiKey'] = seal({ apiKey: PLATFORM_KEY }, 'ef'.repeat(32))
      },
    ],
    [
      'sealed with the key the integrations use',
      () => {
        systemSettings['platformAi.apiKey'] = sealCredentials({ apiKey: PLATFORM_KEY })
      },
    ],
    [
      'with a key that was never sealed',
      () => {
        systemSettings['platformAi.apiKey'] = PLATFORM_KEY
      },
    ],
    [
      'with an empty key in the seal',
      () => {
        systemSettings['platformAi.apiKey'] = seal({ apiKey: ' ' })
      },
    ],
    [
      'without a key',
      () => {
        delete systemSettings['platformAi.apiKey']
      },
    ],
    [
      'without a model',
      () => {
        systemSettings['platformAi.model'] = ''
      },
    ],
    [
      "with another vendor's model",
      () => {
        systemSettings['platformAi.model'] = 'gpt-5.1'
      },
    ],
    [
      'without an input price',
      () => {
        delete systemSettings['platformAi.inputPrice']
      },
    ],
    [
      'with an output price of nothing',
      () => {
        systemSettings['platformAi.outputPrice'] = '0'
      },
    ],
    [
      'with a price that is not a number',
      () => {
        systemSettings['platformAi.inputPrice'] = '0,10'
      },
    ],
    [
      'with a limit that is not a whole number',
      () => {
        systemSettings['platformAi.tokensPerDay'] = '1e6'
      },
    ],
    [
      'without a ceiling',
      () => {
        delete systemSettings['platformAi.monthlyCeilingUsd']
      },
    ],
  ])('is off when %s', async (_what, arrange) => {
    arrange()
    await expectAi(false)
    expect(await platformAiIncludedInEnterprise()).toBe(false)
  })

  it('says once in the log what is missing, however many pages ask, and never the key', async () => {
    delete systemSettings['platformAi.inputPrice']
    systemSettings['platformAi.apiKey'] = seal({ apiKey: PLATFORM_KEY }, 'ef'.repeat(32))
    for (let i = 0; i < 5; i++) await ask().catch(() => null)
    const lines = output.filter((line) => line.startsWith('[platform-ai] switched on'))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('platformAi.inputPrice is missing or not valid')
    expect(lines[0]).toContain('platformAi.apiKey cannot be opened')
    expect(output.join()).not.toContain(PLATFORM_KEY)

    // Put right and broken again, it is said again.
    systemSettings = account()
    await ask()
    vi.stubEnv('PLATFORM_AI_ENCRYPTION_KEY', '')
    await ask().catch(() => null)
    const after = output.filter((line) => line.startsWith('[platform-ai] switched on'))
    expect(after).toHaveLength(2)
    expect(after[1]).toContain('PLATFORM_AI_ENCRYPTION_KEY is not set on this server')
  })

  it('has nothing to say while it is switched off', async () => {
    systemSettings = { 'platformAi.enabled': 'false' }
    await ask().catch(() => null)
    expect(output.filter((line) => line.includes('[platform-ai]'))).toEqual([])
  })

  it('takes a change within seconds, with no restart', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-01T12:00:00Z'), toFake: ['Date'] })
    systemSettings['platformAi.enabled'] = 'false'
    expect(await isAiConfigured(ORG)).toBe(false)
    systemSettings['platformAi.enabled'] = 'true'
    vi.setSystemTime(new Date('2026-12-01T12:00:16Z'))
    expect(await isAiConfigured(ORG)).toBe(true)
  })

  it('is off quietly when the settings cannot be read', async () => {
    systemSettingFindMany.mockRejectedValueOnce(new Error('database is away'))
    expect(await isAiConfigured(ORG)).toBe(false)
    resetPlatformAiCacheForTests()
    systemSettingFindMany.mockRejectedValueOnce(new Error('database is away'))
    expect(await platformAiIncludedInEnterprise()).toBe(false)
  })

  it('stops the very next request when switched off, whatever a page still shows', async () => {
    expect(await isAiConfigured(ORG)).toBe(true)
    const client = await aiClient(ORG, true)
    systemSettings['platformAi.enabled'] = 'false'

    await expect(
      client.complete({ messages: [{ role: 'user', content: 'Hi' }], maxTokens: 100 })
    ).rejects.toThrow('AI is busy right now')
    expect(sent).toHaveLength(0)
  })
})

describe('the plans page', () => {
  it('says AI is included while the account is ready, and only then', async () => {
    expect(await platformAiIncludedInEnterprise()).toBe(true)
    isCloudInstance.mockReturnValue(false)
    expect(await platformAiIncludedInEnterprise()).toBe(false)
  })

  it('reads the settings once for many pages', async () => {
    for (let i = 0; i < 20; i++) await platformAiIncludedInEnterprise()
    expect(systemSettingFindMany).toHaveBeenCalledTimes(1)
  })
})

// ─── Its own provider ───────────────────────────────────────────────────────

describe('a workshop with an AI provider of its own', () => {
  const own = (status: string, change: object = {}) => ({
    id: 'c1',
    connectorId: 'anthropic',
    status,
    credentials: sealCredentials({ apiKey: OWN_KEY }),
    settings: { model: 'claude-sonnet-5-5' },
    ...change,
  })

  it('keeps using it, uncounted', async () => {
    connections = [own('active')]
    await ask()
    expect(sent[0]).toMatchObject({
      authorization: `Bearer ${OWN_KEY}`,
      body: { model: 'claude-sonnet-5-5' },
    })
    expect(sent[0].body).not.toHaveProperty('stream_options')
    expect(reservations).toHaveLength(0)
    expect(await usesIncludedAi(ORG)).toBe(false)
  })

  it('still hears that its own key was rejected, and is not moved to the platform key', async () => {
    connections = [own('active')]
    answer = () => refusal(401, 'invalid x-api-key')
    await expect(generateServiceDescription(ORG, SERVICE, 'en', true)).rejects.toThrow(
      'The AI provider rejected the API key'
    )
    expect(sent.every((request) => request.authorization.includes(OWN_KEY))).toBe(true)
  })

  it.each<[string, () => object]>([
    ['failed its last test', () => own('error')],
    ['has no model picked', () => own('active', { settings: {} })],
    ['has credentials that cannot be opened', () => own('active', { credentials: 'v1.a.b.c' })],
  ])('fails as before when it %s', async (_what, connection) => {
    connections = [connection() as (typeof connections)[number]]
    await expect(ask()).rejects.toThrow('AI is not connected')
    expect(await usesIncludedAi(ORG)).toBe(false)
    expect(sent).toHaveLength(0)
  })

  it('is not replaced while its old settings still wait to be adopted', async () => {
    appSettings = {
      ...appSettings,
      'ai.enabled': 'true',
      'ai.provider': 'openai',
      'ai.apiKey': 'sk-old',
      'ai.model': 'gpt-4o',
    }
    expect(await isAiConfigured(ORG)).toBe(true)
    expect(await usesIncludedAi(ORG)).toBe(false)
  })

  it.each(['pending', 'disconnected'])('gets the included AI once it is %s', async (status) => {
    connections = [own(status)]
    await expectAi(true)
  })
})

// ─── A screen that did not know ─────────────────────────────────────────────

describe('a tab that had not said the AI in the plan is used', () => {
  it.each<[string, () => Promise<unknown>]>([
    ['a chat', () => aiClient(ORG)],
    ['a description', () => generateServiceDescription(ORG, SERVICE)],
    ['a photo', () => visionCompletion(ORG, 'Read.', 'This.', 'data:image/png;base64,AA')],
  ])('is refused %s, with nothing sent or counted', async (_what, attempt) => {
    await expect(attempt()).rejects.toMatchObject({
      name: 'FeatureGatedError',
      feature: 'platformAiNotice',
    })
    expect(sent).toHaveLength(0)
    expect(reservations).toHaveLength(0)
  })

  it("is answered as ever by the workshop's own provider, whatever it said", async () => {
    connections = [
      {
        id: 'c1',
        connectorId: 'anthropic',
        status: 'active',
        credentials: sealCredentials({ apiKey: OWN_KEY }),
        settings: { model: 'claude-sonnet-5-5' },
      },
    ]
    for (const noticeShown of [undefined, false, true]) {
      const client = await aiClient(ORG, noticeShown)
      await client.complete({ messages: [{ role: 'user', content: 'Hi' }], maxTokens: 100 })
    }
    expect(sent).toHaveLength(3)
  })
})

describe('what a screen is told', () => {
  it('is that it is possible and used, for a workshop that has it', async () => {
    expect(await includedAiForLayout(ORG)).toEqual({ possible: true, included: true })
  })

  it('is that it is possible while it is off, so the tab asks again later', async () => {
    systemSettings['platformAi.enabled'] = 'false'
    expect(await includedAiForLayout(ORG)).toEqual({ possible: true, included: false })
  })

  it.each<[string, () => void]>([
    ['a self-hosted install', () => isCloudInstance.mockReturnValue(false)],
    [
      'a Pro workshop',
      () => {
        subscription = { status: 'active', currentPeriodEnd: null, plan: { name: 'Pro' } }
      },
    ],
  ])('is that it cannot be, for %s, so it never asks', async (_who, arrange) => {
    arrange()
    expect(await includedAiForLayout(ORG)).toEqual({ possible: false, included: false })
  })

  it('is that it is used, when that cannot be told', async () => {
    systemSettingFindMany.mockRejectedValueOnce(new Error('database is away'))
    expect(await includedAiForLayout(ORG)).toEqual({ possible: true, included: true })
    systemSettingFindMany.mockRejectedValueOnce(new Error('database is away'))
    await expect(includedAi(ORG, { fresh: true })).rejects.toThrow()
  })

  it('is what holds now when asked, not what a page was drawn with', async () => {
    systemSettings['platformAi.enabled'] = 'false'
    expect(await includedAi(ORG)).toBe(false)
    systemSettings['platformAi.enabled'] = 'true'
    expect(await includedAi(ORG, { fresh: true })).toBe(true)
  })
})

// ─── Dictation ──────────────────────────────────────────────────────────────

describe('dictation', () => {
  it('does not see the included AI, which has no speech model', async () => {
    expect(await isAiConfigured(ORG)).toBe(true)
    expect(await configuredAiProvider(ORG)).toBeNull()
    expect(await aiSetup(ORG)).toBeNull()
    expect(await configuredDictation(ORG)).toEqual({ available: false, mode: 'choice' })
    expect(await speechSetup(ORG)).toBeNull()
  })
})

// ─── The day's limit ────────────────────────────────────────────────────────

const SERVICE = {
  vehicleMake: 'Volvo',
  vehicleModel: 'V70',
  vehicleYear: 2019,
  serviceType: 'repair',
  serviceTitle: 'Brakes',
  parts: [],
  labor: [],
}

describe('what a request is counted as', () => {
  it('is what the provider says it used, at the prices in force', async () => {
    await ask()
    // 400 in at 0.1 and 100 out at 0.5, in USD millionths.
    expect(today()).toEqual({ requests: 1, input: 400, output: 100, cost: 90 })
    expect([...months.values()]).toEqual([90])
  })

  it('is taken before it is sent: the input, and the whole answer it may give', async () => {
    let takenWhileWaiting = 0
    answer = () => {
      takenWhileWaiting = (today()?.input ?? 0) + (today()?.output ?? 0)
      return reply()
    }
    await ask()
    expect(takenWhileWaiting).toBe(reservations[0].inputTokens + reservations[0].outputTokens)
    expect(reservations[0].outputTokens).toBe(sent[0].body.max_tokens)
    expect(reservations[0].inputTokens).toBeGreaterThan(400)
  })

  it('stays the estimate when the server dies in the middle', async () => {
    answer = () => new Promise(() => undefined)
    void ask().catch(() => null)
    await vi.waitFor(() => expect(sent).toHaveLength(1))
    expect(today()?.requests).toBe(1)
    expect(today()?.output).toBe(sent[0].body.max_tokens)
  })

  it('stays the estimate when the provider does not say', async () => {
    answer = () => reply(null)
    await ask()
    expect(today()?.output).toBe(reservations[0].outputTokens)
  })

  it('stays the estimate, and the answer still arrives, when it cannot be put right', async () => {
    settleFails = true
    const response = await ask()
    expect(response.choices[0].message.content).toBe('Done.')
    expect(today()?.output).toBe(reservations[0].outputTokens)
  })

  it("is on the workshop's own day and the month of UTC", async () => {
    vi.useFakeTimers({ now: new Date('2026-12-31T23:30:00Z'), toFake: ['Date'] })
    appSettings = { 'workshop.timezone': 'Pacific/Auckland' }
    await ask()
    expect(reservations[0]).toMatchObject({ day: '2027-01-01', month: '2026-12' })

    appSettings = { 'workshop.timezone': 'America/Los_Angeles' }
    await ask()
    expect(reservations[1]).toMatchObject({ day: '2026-12-31', month: '2026-12' })
  })

  it('counts a photo as a photo, not as the letters it travels in', async () => {
    const photo = `data:image/jpeg;base64,${'A'.repeat(1_000_000)}`
    await visionCompletion(ORG, 'Read it.', 'This one.', photo, true)
    expect(reservations[0].inputTokens).toBeLessThan(7_000)
    expect(reservations[0].inputTokens).toBeGreaterThan(5_000)
  })
})

describe('when the provider refuses', () => {
  it('gives the request back', async () => {
    answer = () => refusal(400, 'messages: something is off')
    await expect(ask()).rejects.toThrow()
    expect(today()).toEqual({ requests: 0, input: 0, output: 0, cost: 0 })
    expect([...months.values()]).toEqual([0])
  })

  const broken = (code: string, syscall: string) =>
    new TypeError('fetch failed', { cause: Object.assign(new Error(code), { code, syscall }) })
  const allAddresses = (...errors: Error[]) =>
    new TypeError('fetch failed', { cause: new AggregateError(errors.map((e) => e.cause)) })

  it.each<[string, () => Error, boolean]>([
    ['the name is not found', () => broken('ENOTFOUND', 'getaddrinfo'), true],
    ['the connection is refused', () => broken('ECONNREFUSED', 'connect'), true],
    [
      'no address can be reached',
      () => allAddresses(broken('ECONNREFUSED', 'connect'), broken('ENETUNREACH', 'connect')),
      true,
    ],
    ['the line drops', () => broken('ECONNRESET', 'read'), false],
    ['the other end closes it', () => broken('UND_ERR_SOCKET', ''), false],
    [
      'one address dropped the line',
      () => allAddresses(broken('ECONNREFUSED', 'connect'), broken('ECONNRESET', 'read')),
      false,
    ],
    ['it times out', () => new Error('The operation timed out'), false],
    ['nobody can say what went wrong', () => new TypeError('fetch failed'), false],
  ])('when %s, gives back only what certainly cost nothing', async (_what, failure, free) => {
    answer = () => Promise.reject(failure())
    await expect(ask()).rejects.toMatchObject({ kind: 'platformBusy' })
    expect(today()?.requests).toBe(free ? 0 : 1)
    expect(today()?.output).toBe(free ? 0 : reservations[0].outputTokens)
    expect(sent).toHaveLength(1)
  })

  it('keeps a request whose answer could not be read', async () => {
    const body = { 'content-type': 'application/json' }
    const unreadable: (() => Response)[] = [
      () => new Response('{"choices": [', { headers: body }),
      () =>
        new Response(
          new ReadableStream({
            start: (out) => out.error(Object.assign(new Error('read'), { code: 'ECONNRESET' })),
          }),
          { headers: body }
        ),
    ]
    for (const [n, response] of unreadable.entries()) {
      answer = response
      await expect(ask()).rejects.toMatchObject({ kind: 'platformBusy' })
      expect(today()?.requests).toBe(n + 1)
    }
  })

  it('keeps it when the second try drops after the first was refused', async () => {
    answer = () =>
      sent.length === 1 ? refusal(529, 'Overloaded') : Promise.reject(broken('ECONNRESET', 'read'))
    await expect(ask()).rejects.toMatchObject({ kind: 'platformBusy' })
    expect(today()?.requests).toBe(1)
  })

  it('tries once more when it is overloaded, and counts the request once', async () => {
    answer = () => (sent.length === 1 ? refusal(529, 'Overloaded') : reply())
    await ask()
    expect(sent).toHaveLength(2)
    expect(today()).toMatchObject({ requests: 1, input: 400, output: 100 })
  })

  it('does not wait minutes for a rate limit', async () => {
    answer = () => refusal(429, 'rate limited', { 'retry-after': '120' })
    await expect(ask()).rejects.toThrow('busy')
    expect(sent).toHaveLength(1)
  })

  it.each<[string, () => Response]>([
    [
      'is rate limited',
      () => refusal(429, 'This request would exceed your organization rate limit'),
    ],
    [
      'is out of credit',
      () => refusal(400, 'Your credit balance is too low to access the Anthropic API.'),
    ],
    ['needs payment', () => refusal(402, 'payment required')],
    ['rejects the key', () => refusal(401, 'invalid x-api-key')],
    ['does not have the model', () => refusal(404, 'model: claude-haiku-5-5')],
    ['is down', () => refusal(503, 'unavailable')],
  ])('only ever says AI is busy when the account %s', async (_what, failure) => {
    answer = failure
    const error = (await generateServiceDescription(ORG, SERVICE, 'en', true).catch(
      (e) => e
    )) as Error
    expect(error.message).toBe('AI is busy right now. Try again in a moment.')
  })

  it('says what is wrong with the photo, which the workshop can do something about', async () => {
    answer = () => refusal(413, 'request too large')
    await expect(
      visionCompletion(ORG, 'Read it.', 'This.', 'data:image/jpeg;base64,AAAA', true)
    ).rejects.toThrow('The image was too large')
  })

  it('tells us, and never with the key', async () => {
    answer = () => refusal(401, `invalid key ${PLATFORM_KEY} given`)
    const error = (await generateServiceDescription(ORG, SERVICE, 'en', true).catch(
      (e) => e
    )) as Error
    const logged = output.join('\n')
    expect(logged).toContain('[platform-ai] request failed: workshop=org')
    expect(logged).toContain('status=401')
    for (const text of [logged, error.message, String(error.stack), JSON.stringify(error)]) {
      expect(text).not.toContain(PLATFORM_KEY)
    }
  })
})

describe('at the daily limit', () => {
  it('refuses the request that does not fit, as a limit and not as a failure', async () => {
    systemSettings['platformAi.tokensPerDay'] = '7000'
    await ask() // 500 used
    answer = () => reply({ prompt_tokens: 900, completion_tokens: 5_000 })
    await ask() // 6,400 used

    for (const attempt of [ask, () => generateServiceDescription(ORG, SERVICE, 'en', true)]) {
      await expect(attempt()).rejects.toMatchObject({
        name: 'FeatureGatedError',
        feature: 'platformAiDaily',
      })
    }
    expect(sent).toHaveLength(2)
  })

  it('still shows the buttons, and knows why they will not answer', async () => {
    systemSettings['platformAi.tokensPerDay'] = '7000'
    expect(await platformAiLimit(ORG)).toBeNull()
    answer = () => reply({ prompt_tokens: 900, completion_tokens: 5_000 })
    await ask()
    expect(await isAiConfigured(ORG)).toBe(true)
    expect(await platformAiLimit(ORG)).toBe('platformAiDaily')
  })

  it("is the workshop's own when it was given one, higher or lower", async () => {
    systemSettings[`platformAi.workshop.${ORG}.tokensPerDay`] = '1000'
    await expect(ask()).rejects.toMatchObject({ feature: 'platformAiDaily' })

    systemSettings['platformAi.tokensPerDay'] = '1000'
    systemSettings[`platformAi.workshop.${ORG}.tokensPerDay`] = '3000000'
    await expect(ask()).resolves.toBeTruthy()
  })

  it('starts again on the next day', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-01T12:00:00Z'), toFake: ['Date'] })
    systemSettings['platformAi.tokensPerDay'] = '7000'
    answer = () => reply({ prompt_tokens: 900, completion_tokens: 5_000 })
    await ask()
    await expect(ask()).rejects.toMatchObject({ feature: 'platformAiDaily' })
    vi.setSystemTime(new Date('2026-12-02T00:00:01Z'))
    await expect(ask()).resolves.toBeTruthy()
  })
})

describe('the smallest request', () => {
  it.each([
    ['claude-haiku-5-5', 5000],
    ['claude-sonnet-5-5', 5000],
    ['claude-opus-5-5', 5000],
    ['claude-opus-4-7', 5000],
    ['claude-haiku-4-5', 1000],
    ['claude-haiku-4-5-20251001', 1000],
    ['claude-sonnet-4-6', 1000],
    ['claude-3-5-sonnet-20241022', 1000],
  ])('on %s is an empty prompt and an answer capped at %i', (model, outputTokens) => {
    expect(smallestRequest(model)).toEqual({ inputTokens: 600, outputTokens })
  })

  const used = (tokens: number) => {
    const day = new Date().toISOString().slice(0, 10)
    days.set(`${ORG}:${day}`, { requests: 1, input: tokens, output: 0, cost: 0 })
  }
  const spent = (micros: number) => months.set(new Date().toISOString().slice(0, 7), micros)

  it.each([
    ['claude-haiku-5-5', 5600],
    ['claude-haiku-4-5', 1600],
  ])('is all %s needs left of the day', async (model, needed) => {
    systemSettings['platformAi.model'] = model
    systemSettings['platformAi.tokensPerDay'] = '100000'
    used(100_000 - needed)
    expect(await platformAiLimit(ORG)).toBeNull()
    used(100_001 - needed)
    expect(await platformAiLimit(ORG)).toBe('platformAiDaily')
  })

  it('costs its answer at the price of answers', async () => {
    systemSettings['platformAi.monthlyCeilingUsd'] = '1'
    // 600 at 0.1 and 5,000 at 0.5.
    spent(1_000_000 - 2_560)
    expect(await platformAiLimit(ORG)).toBeNull()
    spent(1_000_001 - 2_560)
    expect(await platformAiLimit(ORG)).toBe('platformAiPaused')
  })

  it('never closes Ask AI to a question that fits', async () => {
    systemSettings['platformAi.model'] = 'claude-haiku-4-5'
    systemSettings['platformAi.tokensPerDay'] = '100000'
    // A one-word question, and Ask AI's own answer of 1,500.
    await ask('Hi')
    const needed = reservations[0].inputTokens + reservations[0].outputTokens
    used(100_000 - needed)
    expect(await platformAiLimit(ORG, 1500)).toBeNull()
    await expect(ask('Hi')).resolves.toBeTruthy()
    // And it is closed once not even the smallest of its own would.
    used(100_001 - 2_100)
    expect(await platformAiLimit(ORG, 1500)).toBe('platformAiDaily')
  })
})

describe("at everybody's monthly ceiling", () => {
  it('refuses, as a pause rather than a day used up', async () => {
    systemSettings['platformAi.monthlyCeilingUsd'] = '0.005'
    answer = () => reply({ prompt_tokens: 900, completion_tokens: 8_000 })
    await ask() // 4,090 of 5,000 millionths
    await expect(ask()).rejects.toMatchObject({
      name: 'FeatureGatedError',
      feature: 'platformAiPaused',
    })
    expect(sent).toHaveLength(1)
    expect(await isAiConfigured(ORG)).toBe(true)
  })
})

// ─── The size of one request ────────────────────────────────────────────────

describe('a request too big for one go', () => {
  it('is refused with the reason, before it is sent or counted', async () => {
    await expect(ask('lang '.repeat(60_000))).rejects.toThrow('too long for the included AI')
    expect(sent).toHaveLength(0)
    expect(reservations).toHaveLength(0)
  })

  it('never asks Anthropic to fetch an address', async () => {
    await expect(
      visionCompletion(ORG, 'Read it.', 'This.', 'https://example.com/photo.jpg', true)
    ).rejects.toThrow()
    expect(sent).toHaveLength(0)
  })

  it('loses a long chat its oldest turns, never the question just asked', async () => {
    const client = await aiClient(ORG, true)
    const turn = (n: number) => [
      { role: 'user' as const, content: `question ${n} ${'x'.repeat(8_000)}` },
      { role: 'assistant' as const, content: `answer ${n} ${'x'.repeat(8_000)}` },
    ]
    const asked = { role: 'user' as const, content: `the question ${'y'.repeat(19_000)}` }
    const { messages, dropped } = client.fit([
      { role: 'system', content: 'Help.' },
      ...Array.from({ length: 30 }, (_, n) => turn(n)).flat(),
      asked,
    ])

    expect(dropped).toBeGreaterThan(0)
    expect(messages[0]).toEqual({ role: 'system', content: 'Help.' })
    expect(messages[1].role).toBe('user')
    expect(messages.at(-1)).toEqual(asked)
    expect(messages.at(-2)?.content).toContain('answer 29')
    await expect(client.complete({ messages, maxTokens: 1500 })).resolves.toBeTruthy()
  })

  it('keeps a chat that fits whole', async () => {
    const client = await aiClient(ORG, true)
    const chat = [
      { role: 'system' as const, content: 'Help.' },
      { role: 'user' as const, content: 'Hi' },
    ]
    expect(client.fit(chat)).toEqual({ messages: chat, dropped: 0 })
  })
})

// ─── Answers that stream ────────────────────────────────────────────────────

describe('a streamed answer', () => {
  const stream = async (signal?: AbortSignal) =>
    (await aiClient(ORG, true)).stream(
      { messages: [{ role: 'user', content: 'Hi' }], maxTokens: 1500 },
      { signal }
    )
  const read = async (
    chunks: AsyncIterable<{ choices: { delta?: { content?: string | null } }[] }>
  ) => {
    let text = ''
    for await (const c of chunks) text += c.choices[0]?.delta?.content ?? ''
    return text
  }

  it('asks for the usage, and counts it when the answer is whole', async () => {
    answer = () => streamed(chunk('Bra') + chunk('kes') + USAGE_CHUNK)
    expect(await read(await stream())).toBe('Brakes')
    expect(sent[0].body.stream_options).toEqual({ include_usage: true })
    expect(today()).toEqual({ requests: 1, input: 400, output: 100, cost: 90 })
  })

  it('is still counted when the reader closes it half way', async () => {
    answer = () => streamed(chunk('Bra') + chunk('kes') + USAGE_CHUNK)
    for await (const _ of await stream()) break
    expect(today()?.requests).toBe(1)
    expect(today()?.output).toBe(reservations[0].outputTokens)
  })

  it('is still counted when the request is given up on half way', async () => {
    const controller = new AbortController()
    answer = (_request, signal) =>
      streamed(
        new ReadableStream({
          start(out) {
            out.enqueue(new TextEncoder().encode(chunk('Bra')))
            signal?.addEventListener('abort', () => out.error(signal.reason))
          },
        })
      )
    const reading = (async () => {
      for await (const _ of await stream(controller.signal)) controller.abort()
    })()
    await reading.catch(() => null)
    expect(today()?.requests).toBe(1)
    expect(today()?.output).toBe(reservations[0].outputTokens)
  })

  it('stays counted when it dies before its first word, since it was accepted', async () => {
    const deaths: (() => Response)[] = [
      () =>
        streamed(
          new ReadableStream({
            start: (out) => out.error(Object.assign(new Error('read'), { code: 'ECONNRESET' })),
          })
        ),
      () =>
        streamed(`event: error\ndata: ${JSON.stringify({ error: { message: 'Overloaded' } })}\n\n`),
      () => streamed('data: {"choices": [\n\n'),
    ]
    for (const [n, death] of deaths.entries()) {
      answer = death
      await expect(stream().then(read)).rejects.toMatchObject({ kind: 'platformBusy' })
      expect(today()?.requests).toBe(n + 1)
    }
    expect(today()?.output).toBe(reservations.reduce((sum, r) => sum + r.outputTokens, 0))
  })

  it('is given back when it was refused instead of started', async () => {
    answer = () => refusal(400, 'no')
    await expect(stream()).rejects.toMatchObject({ kind: 'unexpected' })
    expect(today()?.requests).toBe(0)
  })

  it('stays counted when the provider fails in the middle of the answer', async () => {
    answer = () =>
      streamed(chunk('Bra') + `data: ${JSON.stringify({ error: { message: 'Overloaded' } })}\n\n`)
    await expect(stream().then(read)).rejects.toMatchObject({ kind: 'platformBusy' })
    expect(today()?.requests).toBe(1)
  })

  it('is refused at the limit before anything is sent', async () => {
    systemSettings['platformAi.tokensPerDay'] = '1000'
    await expect(stream()).rejects.toMatchObject({ feature: 'platformAiDaily' })
    expect(sent).toHaveLength(0)
  })
})
