import type { IncomingMessage } from 'node:http'
import { Server } from 'node:http'
import { BlockList, isIP } from 'node:net'

/**
 * Whose address a request came from, settled once, before anything reads it.
 *
 * `X-Real-IP` and `X-Forwarded-For` are only worth something when a proxy we
 * run wrote them. Whether one did can be told from the connection itself,
 * which no header can change: a proxy beside the app connects from a loopback
 * or private address, a visitor who reaches the published port directly
 * connects from their own. So the headers are believed only when the
 * connection comes from a trusted address, and `X-Real-IP` is then overwritten
 * with the answer. Everything downstream (rate-limit.ts, better-auth) reads
 * that one header and is reading our word, not the caller's.
 *
 * TRUSTED_PROXIES replaces the default list, for a proxy on another machine
 * (`TRUSTED_PROXIES=203.0.113.7`), or an install with none at all
 * (`TRUSTED_PROXIES=none`). `private` stands for the default ranges.
 */

const PRIVATE_RANGES: [string, number, 'ipv4' | 'ipv6'][] = [
  ['127.0.0.0', 8, 'ipv4'],
  ['10.0.0.0', 8, 'ipv4'],
  ['172.16.0.0', 12, 'ipv4'],
  ['192.168.0.0', 16, 'ipv4'],
  ['169.254.0.0', 16, 'ipv4'],
  ['100.64.0.0', 10, 'ipv4'],
  ['::1', 128, 'ipv6'],
  ['fc00::', 7, 'ipv6'],
  ['fe80::', 10, 'ipv6'],
]

/** Null when it is no address. An IPv4 address arriving on an IPv6 socket is given as IPv4. */
function cleanAddress(value: string | undefined): string | null {
  if (!value) return null
  const bare = value
    .trim()
    .replace(/^::ffff:(?=\d+\.)/i, '')
    .replace(/%.*$/, '')
  return isIP(bare) ? bare : null
}

export function parseTrustedProxies(setting: string | undefined): BlockList {
  const list = new BlockList()
  const entries = (setting?.trim() || 'private')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
  for (const entry of entries) {
    if (entry.toLowerCase() === 'none') continue
    if (entry.toLowerCase() === 'private') {
      for (const [network, prefix, family] of PRIVATE_RANGES)
        list.addSubnet(network, prefix, family)
      continue
    }
    const [network, prefix] = entry.split('/')
    const family = isIP(network) === 6 ? 'ipv6' : 'ipv4'
    try {
      if (prefix === undefined) list.addAddress(network, family)
      else list.addSubnet(network, Number(prefix), family)
    } catch {
      console.warn(`[client-address] TRUSTED_PROXIES: "${entry}" is not an address or a range`)
    }
  }
  return list
}

function first(header: string | string[] | undefined): string | undefined {
  return Array.isArray(header) ? header[0] : header
}

let warnedAboutProxy = false

/**
 * The visitor's address, or null when the connection has none.
 *
 * Behind a trusted proxy the last `X-Forwarded-For` entry wins over
 * `X-Real-IP`. Every proxy that sets the first adds what it saw at the end,
 * while some (Caddy) pass an `X-Real-IP` the visitor wrote straight through.
 */
export function resolveClientAddress(
  peerAddress: string | undefined,
  headers: { [name: string]: string | string[] | undefined },
  trusted: BlockList
): string | null {
  const peer = cleanAddress(peerAddress)
  if (!peer) return null

  const forwarded = headers['x-forwarded-for']
  const chain = (Array.isArray(forwarded) ? forwarded.join(',') : (forwarded ?? '')).split(',')
  const nearest = cleanAddress(chain[chain.length - 1])

  if (!trusted.check(peer, isIP(peer) === 6 ? 'ipv6' : 'ipv4')) {
    if (forwarded && !warnedAboutProxy) {
      warnedAboutProxy = true
      console.warn(
        `[client-address] ${peer} sent X-Forwarded-For but is not a trusted proxy, so the ` +
          'header is ignored. If that is your own reverse proxy, name it in TRUSTED_PROXIES, ' +
          'or all of its visitors share one rate limit.'
      )
    }
    return peer
  }
  return nearest ?? cleanAddress(first(headers['x-real-ip'])) ?? peer
}

const INSTALLED = Symbol.for('torqvoice.client-address')

/**
 * Overwrites `X-Real-IP` on every request before Next sees it.
 *
 * Next gives a route handler the headers and not the connection, so this is
 * the last place the two can be compared. It wraps the server's own request
 * event, as tracing libraries do, because the standalone server is Next's.
 */
export function installClientAddress() {
  const prototype = Server.prototype as unknown as {
    emit: (event: string, ...args: unknown[]) => boolean
    [INSTALLED]?: boolean
  }
  if (prototype[INSTALLED]) return
  prototype[INSTALLED] = true

  const trusted = parseTrustedProxies(process.env.TRUSTED_PROXIES)
  const emit = prototype.emit
  prototype.emit = function (event, ...args) {
    if (event === 'request' || event === 'upgrade') {
      const request = args[0] as IncomingMessage
      const address = resolveClientAddress(request.socket?.remoteAddress, request.headers, trusted)
      if (address) request.headers['x-real-ip'] = address
      else delete request.headers['x-real-ip']
    }
    return emit.call(this, event, ...args)
  }
}
