/**
 * The platform AI allowance on a real PostgreSQL (`npm run test:db`): what a
 * request takes of the workshop's day and everybody's month, and that requests
 * racing for the last of either cannot both have it.
 *
 * It writes under a workshop id and a month of its own and removes them again.
 */
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const url = process.env.E2E_DATABASE_URL ?? ''
const databaseName = url.split('/').pop()?.split('?')[0]?.toLowerCase() ?? ''
if (url && !/test|e2e/.test(databaseName)) {
  throw new Error(
    `Refusing to use database "${databaseName}": its name must say test or e2e, like the rest of this suite.`
  )
}
process.env.DATABASE_URL = url

let db: typeof import('@/lib/db')['db']
let usage: typeof import('@/lib/platform-ai-usage')

const organizationId = `zz-ai-${randomUUID()}`
const otherOrganizationId = `zz-ai-${randomUUID()}`
const day = '2026-12-01'
const month = `zz-${randomUUID().slice(0, 8)}`
const want = (change = {}) => ({
  organizationId,
  day,
  month,
  inputTokens: 600,
  outputTokens: 400,
  costMicros: 260,
  ...change,
})
const PLENTY = { tokensPerDay: 1_000_000, ceilingMicros: 100_000_000 }

const dayRow = async (id = organizationId) =>
  db.platformAiUsage.findUnique({
    where: { organizationId_day: { organizationId: id, day } },
    select: { requests: true, inputTokens: true, outputTokens: true, costMicros: true },
  })
const spent = async () =>
  (await db.platformAiMonth.findUnique({ where: { month } }))?.costMicros ?? null

async function clear() {
  await db.platformAiUsage.deleteMany({
    where: { organizationId: { in: [organizationId, otherOrganizationId] } },
  })
  await db.platformAiMonth.deleteMany({ where: { month } })
}

describe.skipIf(!url)('platform AI usage', () => {
  beforeAll(async () => {
    db = (await import('@/lib/db')).db
    usage = await import('@/lib/platform-ai-usage')
  })
  beforeEach(clear)
  afterAll(async () => {
    await clear()
    await db.$disconnect()
  })

  it('takes, then settles to what was really used', async () => {
    const before = Date.now()
    expect(await usage.reserveAiUse(want(), PLENTY)).toBe('reserved')
    expect(await dayRow()).toEqual({
      requests: 1,
      inputTokens: BigInt(600),
      outputTokens: BigInt(400),
      costMicros: BigInt(260),
    })
    const row = await db.platformAiUsage.findFirst({ where: { organizationId } })
    expect(Math.abs((row?.lastUsedAt.getTime() ?? 0) - before)).toBeLessThan(60_000)

    await usage.settleAiUse(want(), { inputTokens: 200, outputTokens: 900, costMicros: 470 })
    expect(await dayRow()).toEqual({
      requests: 1,
      inputTokens: BigInt(200),
      outputTokens: BigInt(900),
      costMicros: BigInt(470),
    })
    expect(await spent()).toBe(BigInt(470))
    expect(await usage.aiUseSoFar(organizationId, day, month)).toEqual({
      tokens: 1100,
      costMicros: 470,
    })
  })

  it('gives a refused request back, and nobody else’s', async () => {
    await usage.reserveAiUse(want(), PLENTY)
    await usage.reserveAiUse(want({ organizationId: otherOrganizationId }), PLENTY)
    await usage.giveBackAiUse(want())
    expect(await dayRow()).toEqual({
      requests: 0,
      inputTokens: BigInt(0),
      outputTokens: BigInt(0),
      costMicros: BigInt(0),
    })
    expect((await dayRow(otherOrganizationId))?.requests).toBe(1)
    expect(await spent()).toBe(BigInt(260))
  })

  it('hands the last of the day out once, however many ask at the same time', async () => {
    // Room for seven of the twenty.
    const answers = await Promise.all(
      Array.from({ length: 20 }, () =>
        usage.reserveAiUse(want(), { ...PLENTY, tokensPerDay: 7_999 })
      )
    )
    expect(answers.filter((a) => a === 'reserved')).toHaveLength(7)
    expect(answers.filter((a) => a === 'daily')).toHaveLength(13)
    expect(await dayRow()).toMatchObject({
      requests: 7,
      inputTokens: BigInt(4200),
      outputTokens: BigInt(2800),
    })
    // The refused ones took nothing of the month either.
    expect(await spent()).toBe(BigInt(7) * BigInt(260))
  })

  it('hands the last of the month out once, whichever workshops ask', async () => {
    const answers = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        usage.reserveAiUse(want({ organizationId: i % 2 ? organizationId : otherOrganizationId }), {
          ...PLENTY,
          ceilingMicros: 5 * 260,
        })
      )
    )
    expect(answers.filter((a) => a === 'reserved')).toHaveLength(5)
    expect(answers.filter((a) => a === 'ceiling')).toHaveLength(15)
    expect(await spent()).toBe(BigInt(5) * BigInt(260))
    // And a request the month refused is not counted on the workshop's day.
    const requests =
      ((await dayRow())?.requests ?? 0) + ((await dayRow(otherOrganizationId))?.requests ?? 0)
    expect(requests).toBe(5)
  })

  it('settles and reserves at the same time without losing either', async () => {
    await Promise.all(Array.from({ length: 10 }, () => usage.reserveAiUse(want(), PLENTY)))
    await Promise.all([
      ...Array.from({ length: 10 }, () =>
        usage.settleAiUse(want(), { inputTokens: 100, outputTokens: 100, costMicros: 60 })
      ),
      ...Array.from({ length: 10 }, () => usage.reserveAiUse(want(), PLENTY)),
    ])
    expect(await dayRow()).toEqual({
      requests: 20,
      inputTokens: BigInt(7000),
      outputTokens: BigInt(5000),
      costMicros: BigInt(3200),
    })
    expect(await spent()).toBe(BigInt(3200))
  })

  it('refuses a request bigger than the limit itself', async () => {
    expect(await usage.reserveAiUse(want(), { ...PLENTY, tokensPerDay: 999 })).toBe('daily')
    expect(await usage.reserveAiUse(want(), { ...PLENTY, ceilingMicros: 259 })).toBe('ceiling')
    expect(await dayRow()).toBeNull()
  })
})
