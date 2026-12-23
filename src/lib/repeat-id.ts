import crypto from 'node:crypto'
import { z } from 'zod'

const sentIdSchema = z.string().uuid()

/**
 * The id of something a phone may send twice because the first answer never
 * reached it: the same for the same thing sent to the same record, and nobody
 * else's. Null when the phone sent no id of its own.
 *
 * Shaped as a uuid, which is how any upload is named: the sweep of unused
 * files only ever considers those (lib/files/manager.ts).
 */
export function repeatId(recordId: string, sentId: unknown): string | null {
  const parsed = sentIdSchema.safeParse(sentId)
  if (!parsed.success) return null
  return crypto
    .createHash('sha256')
    .update(`${recordId}:${parsed.data.toLowerCase()}`)
    .digest('hex')
    .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/, '$1-$2-$3-$4-$5')
}
