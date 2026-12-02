/**
 * Whether a buyer can receive, asked the way the Peppol network asks: SML in
 * DNS, then the buyer's SMP. Tested against the specification's own example
 * and with the network replaced, so a slow or failing lookup is seen to say
 * "try again" rather than "cannot receive".
 */
import { describe, expect, it, vi } from 'vitest'
import {
  lookupReceiver,
  PeppolLookupUnavailable,
  smlName,
  smpFromNaptr,
} from '@/features/einvoice/Lib/peppolLookup'

const BUYER = { scheme: '0192', value: '910142542' }
const naptr =
  (url = 'https://smp.example.no/') =>
  async () => [{ service: 'Meta:SMP', regexp: `!^.*$!${url}!` }]

describe('the SML name of a participant', () => {
  it('matches the example in Peppol SML 1.3.0 (base32 of SHA-256, no padding)', () => {
    expect(smlName({ scheme: '0010', value: '5798000000001' }, 'zone')).toBe(
      'XUKHFQABQZIKI3YKVR2FHR4SNFA3PF5VPQ6K4TONV3LMVSY5ARVQ.iso6523-actorid-upis.zone'
    )
  })

  it('lives in the production zone that took over on 1 March 2026', () => {
    expect(smlName(BUYER)).toMatch(
      /\.iso6523-actorid-upis\.participant\.sml\.prod\.tech\.peppol\.org$/
    )
  })

  it('takes only an https SMP address from the NAPTR record', () => {
    expect(smpFromNaptr('!^.*$!https://smp.elma-smp.no/!')).toBe('https://smp.elma-smp.no')
    expect(smpFromNaptr('!^.*$!http://10.0.0.1/!')).toBeNull()
  })
})

describe('asking whether a buyer receives', () => {
  it('says yes for invoices and credit notes when the SMP has both', async () => {
    const fetchImpl = vi.fn(async () => new Response('<SignedServiceMetadata/>', { status: 200 }))
    const answer = await lookupReceiver(BUYER, { resolveNaptr: naptr(), fetchImpl })
    expect(answer).toEqual({ registered: true, invoice: true, creditNote: true })
    const urls = fetchImpl.mock.calls.map((call) => String((call as unknown[])[0]))
    expect(urls[0]).toContain(
      'https://smp.example.no/iso6523-actorid-upis%3A%3A0192%3A910142542/services/'
    )
    expect(decodeURIComponent(urls[0])).toContain(
      'Invoice-2::Invoice##urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0::2.1'
    )
  })

  it('says no when the buyer is not in the SML at all', async () => {
    const resolveNaptr = async () => {
      throw Object.assign(new Error('nope'), { code: 'ENOTFOUND' })
    }
    expect(await lookupReceiver(BUYER, { resolveNaptr, fetchImpl: vi.fn() })).toEqual({
      registered: false,
      invoice: false,
      creditNote: false,
    })
  })

  it('says no for a document type the SMP answers 404 to', async () => {
    const fetchImpl = vi.fn(async (url: string) =>
      decodeURIComponent(url).includes('CreditNote')
        ? new Response('', { status: 404 })
        : new Response('<SignedServiceMetadata/>', { status: 200 })
    )
    const answer = await lookupReceiver(BUYER, {
      resolveNaptr: naptr(),
      fetchImpl: fetchImpl as never,
    })
    expect(answer).toEqual({ registered: true, invoice: true, creditNote: false })
  })

  it('is "unavailable", not "cannot receive", when DNS or the SMP fails', async () => {
    const dnsDown = async () => {
      throw Object.assign(new Error('timeout'), { code: 'ETIMEOUT' })
    }
    await expect(lookupReceiver(BUYER, { resolveNaptr: dnsDown })).rejects.toBeInstanceOf(
      PeppolLookupUnavailable
    )
    const smpDown = vi.fn(async () => new Response('', { status: 503 }))
    await expect(
      lookupReceiver(BUYER, { resolveNaptr: naptr(), fetchImpl: smpDown })
    ).rejects.toBeInstanceOf(PeppolLookupUnavailable)
  })

  it('is "unavailable" when the answer stalls while it is being read', async () => {
    const stalled = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => {
        throw Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })
      },
    }))
    await expect(
      lookupReceiver(BUYER, { resolveNaptr: naptr(), fetchImpl: stalled as never })
    ).rejects.toBeInstanceOf(PeppolLookupUnavailable)
  })
})
