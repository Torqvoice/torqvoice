import 'server-only'
import { createHash } from 'node:crypto'
import { Resolver } from 'node:dns/promises'
import { DOCUMENT_TYPES } from './buildUbl'
import { formatPeppolId, type PeppolId } from './identifiers'

/**
 * Whether a business can receive e-invoices, asked the way the Peppol
 * network itself asks: the SML in DNS names the business's SMP, and the SMP
 * says which documents it takes (Peppol SML 1.3.0 and SMP 1.4.0,
 * docs.peppol.eu/edelivery). Digdir: "The only valid way to lookup an
 * organization is the PEPPOL way of lookup via the SML"; the old ELMA open
 * data and the Peppol Directory are not used.
 *
 * Needs no access point and no account: SML and SMP are open by protocol.
 */

/** The production SML zone since 1 Mar 2026 (the EC's edelivery.tech.ec.europa.eu before). */
export const SML_ZONE = 'participant.sml.prod.tech.peppol.org'
/** The test network's zone, where an access point's sandbox registers its participants. */
export const SML_TEST_ZONE = 'participant.sml.test.tech.peppol.org'
const SCHEME = 'iso6523-actorid-upis'

export interface PeppolReceiver {
  /** Found in the SML at all. */
  registered: boolean
  invoice: boolean
  creditNote: boolean
}

/** The lookup could not be answered right now (DNS or SMP down, slow, or odd). */
export class PeppolLookupUnavailable extends Error {
  constructor(reason: string) {
    super(reason)
    this.name = 'PeppolLookupUnavailable'
  }
}

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

function base32(bytes: Uint8Array): string {
  let bits = 0
  let value = 0
  let out = ''
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31]
  return out
}

/**
 * The DNS name of a participant: base32 of the SHA-256 of the lowercased
 * identifier, no padding (SML 1.3.0 § 3.1.1; Policy for use of Identifiers 4.4.0).
 */
export function smlName(id: PeppolId, zone = SML_ZONE): string {
  const digest = createHash('sha256').update(formatPeppolId(id).toLowerCase()).digest()
  return `${base32(digest)}.${SCHEME}.${zone}`
}

/** The SMP's address from a U-NAPTR record's regexp, "!^.*$!https://smp.example/!". */
export function smpFromNaptr(regexp: string): string | null {
  const delimiter = regexp[0]
  const parts = regexp.split(delimiter)
  const url = parts[2]?.replace(/\/+$/, '')
  if (!url || !/^https:\/\/[^\s/]+/.test(url)) return null
  return url
}

export interface LookupOptions {
  /** The SML zone: production unless the access point is a sandbox on the test network. */
  zone?: string
  timeoutMs?: number
  fetchImpl?: typeof fetch
  resolveNaptr?: (name: string) => Promise<{ service: string; regexp: string }[]>
}

export async function lookupReceiver(
  id: PeppolId,
  opts: LookupOptions = {}
): Promise<PeppolReceiver> {
  // About 3 s in all: DNS gets 1.5 s (two tries of 750 ms, for a lost UDP
  // packet), the SMP 1.5 s for both document types at once, body included.
  const timeoutMs = opts.timeoutMs ?? 1500
  const fetchImpl = opts.fetchImpl ?? fetch
  const resolve =
    opts.resolveNaptr ??
    ((name: string) =>
      new Resolver({ timeout: Math.round(timeoutMs / 2), tries: 2 }).resolveNaptr(name))

  let records: { service: string; regexp: string }[]
  try {
    records = await resolve(smlName(id, opts.zone ?? SML_ZONE))
  } catch (error) {
    const code = (error as { code?: string }).code
    if (code === 'ENOTFOUND' || code === 'ENODATA') {
      return { registered: false, invoice: false, creditNote: false }
    }
    throw new PeppolLookupUnavailable(`SML: ${code ?? String(error)}`)
  }
  const record = records.find((r) => r.service === 'Meta:SMP')
  const smp = record ? smpFromNaptr(record.regexp) : null
  if (!smp) return { registered: false, invoice: false, creditNote: false }

  const participant = encodeURIComponent(`${SCHEME}::${formatPeppolId(id)}`)
  const takes = async (documentType: string): Promise<boolean> => {
    const url = `${smp}/${participant}/services/${encodeURIComponent(`busdox-docid-qns::${documentType}`)}`
    // One deadline for the request and the body: a stall while the answer is
    // read is as much "cannot answer now" as one before it starts.
    const signal = AbortSignal.timeout(timeoutMs)
    let body: string
    try {
      const response = await fetchImpl(url, { signal, redirect: 'follow' })
      if (response.status === 404) return false
      if (!response.ok) throw new PeppolLookupUnavailable(`SMP: HTTP ${response.status}`)
      body = await response.text()
    } catch (error) {
      if (error instanceof PeppolLookupUnavailable) throw error
      throw new PeppolLookupUnavailable(`SMP: ${(error as Error).message}`)
    }
    // A signed ServiceMetadata, or a redirect to one; anything else is not an answer.
    return /ServiceMetadata|Redirect/i.test(body)
  }
  const [invoice, creditNote] = await Promise.all([
    takes(DOCUMENT_TYPES.invoice),
    takes(DOCUMENT_TYPES.creditNote),
  ])
  return { registered: true, invoice, creditNote }
}
