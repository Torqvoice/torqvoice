import 'server-only'
import { type IncomingMessage, request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { checkWebhookUrl } from '@/features/webhooks/Lib/ssrf'
import { guardedLookup, PrivateAddressError } from '@/lib/guarded-fetch.server'
import { MAX_FEED_BYTES } from '../Schema/calendarSchema'

/**
 * Fetch a holiday calendar from a link the workshop pasted.
 *
 * The link is the workshop's, and the server fetches it, so every hop is
 * checked the way webhook targets are: no private, loopback or metadata
 * address, redirects followed by hand and checked again, a time limit, and
 * a cap on how much is read.
 *
 * The connection resolves the name through `guardedLookup`, which refuses a
 * private address itself. Checking a name first and letting the connection
 * resolve it again is not enough: the name can answer with a public address
 * for the check and a private one a moment later for the connection.
 */

const TIMEOUT_MS = 15_000
const MAX_REDIRECTS = 5

export class FeedFetchError extends Error {}

function get(url: URL, signal: AbortSignal): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const request = url.protocol === 'https:' ? httpsRequest : httpRequest
    const req = request(
      url,
      {
        method: 'GET',
        signal,
        lookup: guardedLookup() as never,
        headers: { accept: 'text/calendar, text/plain;q=0.9, */*;q=0.5' },
      },
      resolve
    )
    req.on('error', reject)
    req.end()
  })
}

async function readCapped(res: IncomingMessage, maxBytes: number): Promise<string> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of res) {
    const buffer = chunk as Buffer
    total += buffer.byteLength
    if (total > maxBytes) {
      res.destroy()
      throw new FeedFetchError('The calendar is too large to read')
    }
    chunks.push(buffer)
  }
  return Buffer.concat(chunks).toString('utf-8')
}

export async function fetchIcs(url: string): Promise<string> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    let current = url
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const check = await checkWebhookUrl(current)
      if (!check.ok) throw new FeedFetchError(`That link cannot be used: ${check.reason}`)
      const res = await get(new URL(current), controller.signal)
      const status = res.statusCode ?? 0
      if (status >= 300 && status < 400) {
        const location = res.headers.location
        // Dropped, not drained: a body nobody reads must not keep downloading.
        res.destroy()
        if (!location) throw new FeedFetchError('The calendar link redirects nowhere')
        current = new URL(location, current).toString()
        continue
      }
      if (status < 200 || status >= 300) {
        res.destroy()
        throw new FeedFetchError(`The calendar link answered ${status}`)
      }
      const text = await readCapped(res, MAX_FEED_BYTES)
      if (!/BEGIN:VCALENDAR/i.test(text.slice(0, 2000))) {
        throw new FeedFetchError('The link is not a calendar (.ics) file')
      }
      return text
    }
    throw new FeedFetchError('The calendar link redirects too many times')
  } catch (error) {
    if (error instanceof FeedFetchError) throw error
    if (error instanceof PrivateAddressError) {
      throw new FeedFetchError('That link cannot be used: resolves_private')
    }
    throw new FeedFetchError(
      controller.signal.aborted
        ? 'The calendar link did not answer in time'
        : 'Could not fetch the calendar'
    )
  } finally {
    clearTimeout(timer)
  }
}
