import 'server-only'
import { type LookupAddress, lookup as dnsLookup } from 'node:dns'
import { type IncomingMessage, request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { isIP } from 'node:net'
import type { Readable } from 'node:stream'
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib'
import { isPrivateAddress } from '@/features/webhooks/Lib/ssrf'

/**
 * Requests to an address a workshop typed.
 *
 * `checkWebhookUrl` says up front whether an address may be used, with a
 * reason to show. These hold the connection itself to the same rule: the
 * name is resolved once, by the connection, and a private answer is refused.
 */

/** Raised when the connection would go to an address the server must not reach. */
export class PrivateAddressError extends Error {
  code = 'EPRIVATEADDRESS'
}

type Resolve = (
  hostname: string,
  options: { all: true; family?: number },
  callback: (err: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void
) => void

type LookupCallback = (
  err: NodeJS.ErrnoException | null,
  address: string | LookupAddress[],
  family?: number
) => void

/** The same opt-out as checkWebhookUrl, for testing against a local server. */
function privateAllowed() {
  return process.env.WEBHOOKS_ALLOW_PRIVATE_TARGETS === 'true'
}

/**
 * A `lookup` for http(s).request that resolves as usual and refuses to hand
 * the connection a private, loopback or link-local address.
 */
export function guardedLookup(resolve: Resolve = dnsLookup as unknown as Resolve) {
  return (
    hostname: string,
    options: { all?: boolean; family?: number },
    callback: LookupCallback
  ): void => {
    resolve(hostname, { all: true, family: options.family }, (err, addresses) => {
      if (err) return callback(err, [])
      if (addresses.length === 0) return callback(new Error(`No address for ${hostname}`), [])
      if (!privateAllowed() && addresses.some((a) => isPrivateAddress(a.address))) {
        return callback(new PrivateAddressError('resolves_private'), [])
      }
      if (options.all) return callback(null, addresses)
      return callback(null, addresses[0].address, addresses[0].family)
    })
  }
}

function decoded(res: IncomingMessage): Readable {
  const encoding = res.headers['content-encoding']?.trim().toLowerCase()
  const decoder =
    encoding === 'gzip' || encoding === 'x-gzip'
      ? createGunzip()
      : encoding === 'br'
        ? createBrotliDecompress()
        : encoding === 'deflate'
          ? createInflate()
          : null
  if (!decoder) return res
  res.on('error', (error) => decoder.destroy(error))
  return res.pipe(decoder)
}

/** The body, decompressed, up to `maxBytes`. The rest is not downloaded. */
async function readUpTo(res: IncomingMessage, maxBytes: number): Promise<Buffer<ArrayBuffer>> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of decoded(res)) {
    chunks.push(chunk as Buffer)
    total += (chunk as Buffer).byteLength
    if (total >= maxBytes) break
  }
  res.destroy()
  return Buffer.concat(chunks).subarray(0, maxBytes)
}

/**
 * `fetch` for such an address: one request, redirects handed back rather than
 * followed, and the body cut off at `maxBytes`. The signal covers reading the
 * body too, so a server that answers and then trickles is still given up on.
 */
export async function guardedFetch(
  target: string,
  init: {
    method?: 'GET' | 'POST'
    headers?: Record<string, string>
    body?: string
    signal: AbortSignal
    maxBytes: number
  }
): Promise<Response> {
  const url = new URL(target)
  // A literal address is connected to without a lookup, so it is checked here.
  const literal = url.hostname.replace(/^\[|\]$/g, '')
  if (isIP(literal) && !privateAllowed() && isPrivateAddress(literal)) {
    throw new PrivateAddressError('private_ip')
  }

  try {
    const res = await new Promise<IncomingMessage>((resolve, reject) => {
      const request = url.protocol === 'https:' ? httpsRequest : httpRequest
      const req = request(
        url,
        {
          method: init.method ?? 'GET',
          signal: init.signal,
          lookup: guardedLookup() as never,
          // No pooled socket: every request resolves, and is checked, itself.
          agent: false,
          headers: {
            ...init.headers,
            ...(init.body === undefined
              ? {}
              : { 'content-length': String(Buffer.byteLength(init.body)) }),
          },
        },
        resolve
      )
      req.on('error', reject)
      req.end(init.body)
    })

    const status = res.statusCode ?? 0
    const headers = new Headers()
    for (let i = 0; i < res.rawHeaders.length; i += 2) {
      headers.append(res.rawHeaders[i], res.rawHeaders[i + 1])
    }
    const bodyless = status === 204 || status === 205 || (status >= 300 && status < 400)
    if (bodyless) res.destroy()
    return new Response(bodyless ? null : await readUpTo(res, init.maxBytes), { status, headers })
  } catch (error) {
    if (init.signal.aborted) throw init.signal.reason
    throw error
  }
}
