import { db, type TxClient } from '@/lib/db'
import { zonedParts } from '@/lib/timezone'

/**
 * The number a new job (work order, counter sale, recurring invoice) gets, in
 * the format the workshop chose under Settings, Invoice, Numbering.
 *
 * A number is the format with today's year (and month) written in, followed by
 * a running number: `{year}-` gives 2026-1043. The running number carries on
 * across years, so 2026-1050 is followed by 2027-1051. "Next invoice number"
 * in the same settings moves it forward once and is then cleared.
 *
 * The running number continues from the highest one already issued in this
 * format, whatever its year. It used to continue from the newest job alone,
 * which handed out numbers already in use when that job had none (an online
 * booking) or was numbered in another format (an import, a format changed and
 * changed back). When nothing in the current format exists yet, as right after
 * the format changes, it continues from the newest numbered job, as before.
 *
 * Running numbers are whole numbers of any length, read and counted as
 * BigInt: a cap on either side would let a long number be issued that could
 * not be read back, and then be issued again.
 */

export const JOB_NUMBER_SETTING_KEYS = [
  'workshop.invoicePrefix',
  'workshop.invoiceStartNumber',
] as const

/** What the format is when the workshop has never set one. */
export const DEFAULT_JOB_NUMBER_FORMAT = '{year}-'

/** Where the running number starts when there is nothing to continue from. */
export const FIRST_RUNNING_NUMBER = BigInt(1001)

/** The format with the year and month of `now` on the workshop's own calendar. */
export function jobNumberPrefix(format: string, now: Date, timeZone: string): string {
  const today = zonedParts(now, timeZone)
  return format
    .replace(/\{year\}/g, String(today.year))
    .replace(/\{month\}/g, String(today.month).padStart(2, '0'))
}

/**
 * A PostgreSQL regular expression matching any number written in this format,
 * whatever its year or month, with the running number as its one group.
 */
export function jobNumberPattern(format: string): string {
  const body = format
    .split(/(\{year\}|\{month\})/)
    .map((part) => {
      if (part === '{year}') return '[0-9]{4}'
      if (part === '{month}') return '[0-9]{2}'
      return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    })
    .join('')
  return `^${body}([0-9]+)$`
}

/** The highest running number among this workshop's numbers in `format`. */
async function highestInFormat(
  organizationId: string,
  format: string,
  client: TxClient | typeof db
): Promise<bigint | null> {
  const pattern = jobNumberPattern(format)
  // NUMERIC has no length limit, and the answer comes back as text so no
  // driver turns it into a float on the way.
  const rows = await client.$queryRaw<{ highest: string | null }[]>`
    SELECT MAX(CAST(substring("invoiceNumber", ${pattern}::text) AS NUMERIC))::text AS highest
    FROM "public"."service_records"
    WHERE "organizationId" = ${organizationId} AND "invoiceNumber" ~ ${pattern}::text
  `
  const highest = rows[0]?.highest
  return highest ? BigInt(highest) : null
}

/** The running number of the newest job that has a number at all. */
async function newestRunningNumber(
  organizationId: string,
  client: TxClient | typeof db
): Promise<bigint | null> {
  const newest = await client.serviceRecord.findFirst({
    where: { organizationId, invoiceNumber: { not: null } },
    orderBy: { createdAt: 'desc' },
    select: { invoiceNumber: true },
  })
  const digits = newest?.invoiceNumber?.match(/(\d+)$/)
  return digits ? BigInt(digits[1]) : null
}

/** "Next invoice number" as a running number, or null when it is empty or not a number. */
function nextNumberSetting(value: string | undefined): bigint | null {
  const digits = value?.match(/^\s*(\d+)/)
  if (!digits) return null
  const number = BigInt(digits[1])
  return number > BigInt(0) ? number : null
}

/**
 * The running number the sequence stands at: a new job gets a higher one. The
 * highest in the workshop's format, or the newest job's when the format has
 * not been used yet. Null when nothing has a number.
 */
export async function lastRunningNumber(
  organizationId: string,
  format: string = DEFAULT_JOB_NUMBER_FORMAT,
  client: TxClient | typeof db = db
): Promise<bigint | null> {
  return (
    (await highestInFormat(organizationId, format, client)) ??
    (await newestRunningNumber(organizationId, client))
  )
}

interface NumberingInput {
  organizationId: string
  /** The workshop's numbering settings, keys in JOB_NUMBER_SETTING_KEYS. */
  settings: Record<string, string | undefined>
  timeZone: string
  now?: Date
}

/**
 * Where the workshop's numbering stands: the prefix for today and the next
 * running number. For a caller that numbers many jobs at once, such as an
 * import, which counts up from `first` itself.
 *
 * `usesNextNumberSetting` says the first number is "Next invoice number".
 * The caller clears it with `clearNextNumberSetting` after writing the job,
 * in the same transaction: cleared before, a failed write would lose it.
 */
export async function jobNumberSequence(
  input: NumberingInput,
  client: TxClient | typeof db = db
): Promise<{ prefix: string; first: bigint; usesNextNumberSetting: boolean }> {
  const { organizationId, settings, timeZone } = input
  const format = settings['workshop.invoicePrefix'] ?? DEFAULT_JOB_NUMBER_FORMAT
  const startNumber = nextNumberSetting(settings['workshop.invoiceStartNumber'])

  const highest = await lastRunningNumber(organizationId, format, client)
  // "Next invoice number" can move the sequence forward, never back onto
  // numbers already issued. 1001 is only where a workshop with nothing to
  // continue from starts: as a floor it sent a sequence started at 94 to
  // 1001 on its second job.
  let first: bigint
  if (highest === null) first = startNumber ?? FIRST_RUNNING_NUMBER
  else if (startNumber !== null && startNumber > highest) first = startNumber
  else first = highest + BigInt(1)

  return {
    prefix: jobNumberPrefix(format, input.now ?? new Date(), timeZone),
    first,
    usesNextNumberSetting: startNumber !== null && first === startNumber,
  }
}

/** "Next invoice number" is used once; after that the sequence carries on by itself. */
export async function clearNextNumberSetting(organizationId: string, writer?: TxClient) {
  await (writer ?? db).appSetting.updateMany({
    where: { organizationId, key: 'workshop.invoiceStartNumber' },
    data: { value: '' },
  })
}

/** One job's number, and whether it used up "Next invoice number". */
export interface JobNumber {
  invoiceNumber: string
  /**
   * Clear the setting with `clearNextNumberSetting` once the job is written,
   * in the transaction that writes it, so a failed write keeps it for the retry.
   */
  usesNextNumberSetting: boolean
}

/**
 * What the next job number is right now. Two callers asking together are told
 * the same one: a job about to be written takes its number with `takeJobNumber`.
 */
export async function nextJobNumber(
  input: NumberingInput,
  client: TxClient | typeof db = db
): Promise<JobNumber> {
  const sequence = await jobNumberSequence(input, client)
  return {
    invoiceNumber: `${sequence.prefix}${sequence.first}`,
    usesNextNumberSetting: sequence.usesNextNumberSetting,
  }
}

/**
 * The next job number, for the job this transaction is about to write.
 *
 * Taken under a lock per workshop, held until the transaction ends, so two
 * jobs opened at the same moment never get the same number: the second reads
 * the highest once the first is written. Every other new job in the workshop
 * waits meanwhile, so read what the job needs before calling this, and from
 * here on read through `tx`: those waiting hold connections of their own, and
 * a read on the pool could wait for one of them. Call it before the
 * transaction touches rows another new job may touch (stock, a vehicle), or
 * the two can wait for each other.
 */
export async function takeJobNumber(tx: TxClient, input: NumberingInput): Promise<JobNumber> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('job_number'), hashtext(${input.organizationId}))`
  return nextJobNumber(input, tx)
}
