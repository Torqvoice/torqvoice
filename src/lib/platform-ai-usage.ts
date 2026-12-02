/**
 * What the platform's AI account has been used for: one row per workshop and
 * day, and one per month for everybody. Used only by lib/platform-ai.
 *
 * Tokens are taken before a request is sent and corrected afterwards. Whatever
 * happens in between, a crash included, leaves the estimate counted rather
 * than nothing.
 */

import 'server-only'
import { db } from './db'

/** Tokens and what they cost, in USD millionths. */
export interface AiUse {
  inputTokens: number
  outputTokens: number
  costMicros: number
}

/** The rows a request was counted on, which stay the same past midnight. */
export interface AiReservation extends AiUse {
  organizationId: string
  day: string
  month: string
}

class Refused extends Error {
  constructor(readonly why: 'daily' | 'ceiling') {
    super(why)
  }
}

/**
 * Takes a request's share of the day and of the month, or says which of the
 * two it does not fit in. Each increment only happens while the whole request
 * still fits, in one statement, so two requests racing for the last of it
 * cannot both get it; and both increments happen or neither does. Always the
 * day before the month, here and below, so two requests never wait for each
 * other.
 */
export async function reserveAiUse(
  want: AiReservation,
  limits: { tokensPerDay: number; ceilingMicros: number }
): Promise<'reserved' | 'daily' | 'ceiling'> {
  const tokens = want.inputTokens + want.outputTokens
  if (tokens > limits.tokensPerDay) return 'daily'
  if (want.costMicros > limits.ceilingMicros) return 'ceiling'
  const { organizationId, day, month } = want
  try {
    await db.$transaction(async (tx) => {
      await tx.platformAiUsage.createMany({
        data: [{ organizationId, day, lastUsedAt: new Date() }],
        skipDuplicates: true,
      })
      const taken = await tx.$executeRaw`
        UPDATE "public"."platform_ai_usage"
        SET "requests" = "requests" + 1,
            "inputTokens" = "inputTokens" + ${want.inputTokens}::bigint,
            "outputTokens" = "outputTokens" + ${want.outputTokens}::bigint,
            "costMicros" = "costMicros" + ${want.costMicros}::bigint,
            "lastUsedAt" = (now() AT TIME ZONE 'UTC')
        WHERE "organizationId" = ${organizationId} AND "day" = ${day}
          AND "inputTokens" + "outputTokens" + ${tokens}::bigint <= ${limits.tokensPerDay}::bigint`
      if (taken !== 1) throw new Refused('daily')

      await tx.platformAiMonth.createMany({ data: [{ month }], skipDuplicates: true })
      const afforded = await tx.$executeRaw`
        UPDATE "public"."platform_ai_month"
        SET "costMicros" = "costMicros" + ${want.costMicros}::bigint
        WHERE "month" = ${month}
          AND "costMicros" + ${want.costMicros}::bigint <= ${limits.ceilingMicros}::bigint`
      if (afforded !== 1) throw new Refused('ceiling')
    })
    return 'reserved'
  } catch (error) {
    if (error instanceof Refused) return error.why
    throw error
  }
}

async function correct(
  { organizationId, day, month }: AiReservation,
  by: AiUse & { requests: number }
): Promise<void> {
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`
      UPDATE "public"."platform_ai_usage"
      SET "requests" = GREATEST("requests" + ${by.requests}::int, 0),
          "inputTokens" = GREATEST("inputTokens" + ${by.inputTokens}::bigint, 0),
          "outputTokens" = GREATEST("outputTokens" + ${by.outputTokens}::bigint, 0),
          "costMicros" = GREATEST("costMicros" + ${by.costMicros}::bigint, 0)
      WHERE "organizationId" = ${organizationId} AND "day" = ${day}`
    await tx.$executeRaw`
      UPDATE "public"."platform_ai_month"
      SET "costMicros" = GREATEST("costMicros" + ${by.costMicros}::bigint, 0)
      WHERE "month" = ${month}`
  })
}

/** Replaces the estimate with what the request really used. */
export async function settleAiUse(reserved: AiReservation, used: AiUse): Promise<void> {
  await correct(reserved, {
    requests: 0,
    inputTokens: used.inputTokens - reserved.inputTokens,
    outputTokens: used.outputTokens - reserved.outputTokens,
    costMicros: used.costMicros - reserved.costMicros,
  })
}

/** Takes a request that was refused, and so cost nothing, off the count. */
export async function giveBackAiUse(reserved: AiReservation): Promise<void> {
  await correct(reserved, {
    requests: -1,
    inputTokens: -reserved.inputTokens,
    outputTokens: -reserved.outputTokens,
    costMicros: -reserved.costMicros,
  })
}

/** What is used so far: the workshop's tokens that day, everybody's cost that month. */
export async function aiUseSoFar(
  organizationId: string,
  day: string,
  month: string
): Promise<{ tokens: number; costMicros: number }> {
  const [usage, spent] = await Promise.all([
    db.platformAiUsage.findUnique({
      where: { organizationId_day: { organizationId, day } },
      select: { inputTokens: true, outputTokens: true },
    }),
    db.platformAiMonth.findUnique({ where: { month }, select: { costMicros: true } }),
  ])
  return {
    tokens: usage ? Number(usage.inputTokens + usage.outputTokens) : 0,
    costMicros: spent ? Number(spent.costMicros) : 0,
  }
}
