import { refreshDeliveries } from '@/features/einvoice/Lib/delivery.server'
import {
  type ConnectorContext,
  ConnectorHttpError,
  type ConnectorServer,
  type EInvoiceDeliveryStatus,
  type EInvoiceSendRequest,
  EInvoiceSendRefused,
} from '@/features/integrations/Lib/types'
import { type ReasonCode, reasonCode } from '@/features/einvoice/Lib/status'
import { manifest } from './manifest'

/**
 * Billit's API, as its documentation states it (docs.billit.be, read 2 Dec 2026):
 *
 * - Hosts: api.billit.be, and api.sandbox.billit.be for the sandbox. Sandbox
 *   and production are separate accounts with separate party ids.
 * - Headers: `ApiKey` (the secret), `PartyID` (the company acting),
 *   `Idempotent-Key` (documented as making a retry safe; in the sandbox a
 *   second send with the same key was delivered again, so it is no guard).
 * - POST /v1/peppol/sendxml with `{"XML": "<Invoice …>"}`: Billit validates
 *   the document against the Peppol rules and sends it; 200 returns the
 *   InboxItemID; 400 is a refusal with `Code` and `Description`, and nothing
 *   is sent.
 * - GET /v1/orders/{id}: `CurrentDocumentDeliveryDetails.DocumentDeliveryStatus`
 *   is Pending, Delivered or Error.
 *
 * Seen in the sandbox on 2 Dec 2026 (Torqvoice to Torqvoice over the Peppol
 * test network): a 200 answers with the bare InboxItemID ("1170916"); the
 * receiver's GET /v1/peppol/inbox lists the document about 30 s later. That
 * id is not an order (GET /v1/orders/{id} is 404: sendxml makes none), and
 * no status endpoint for a sent document was found. So a document Billit
 * accepted stays "sending" (shown as sent and accepted for delivery), a
 * status that cannot be read is "unknown", never a failure, and the order
 * lookup below only helps if Billit names the right endpoint.
 */

const HOSTS = {
  production: 'https://api.billit.be',
  sandbox: 'https://api.sandbox.billit.be',
} as const

function baseUrl(ctx: ConnectorContext): string {
  return ctx.connection.settings.environment === 'sandbox' ? HOSTS.sandbox : HOSTS.production
}

function headers(
  ctx: ConnectorContext,
  extra: Record<string, string> = {}
): Record<string, string> {
  return {
    Accept: 'application/json',
    ApiKey: String(ctx.credentials.apiKey ?? ''),
    PartyID: String(ctx.credentials.partyId ?? ''),
    ...extra,
  }
}

/**
 * Codes Billit sends without a description that Torqvoice can say better
 * itself: stored as Torqvoice's own reason code and worded on screen.
 */
const CODE_REASONS: Record<string, ReasonCode> = {
  ApiKeyNotValid: 'accessPointKey',
  InvalidAccessToken: 'accessPointAuth',
  AccessTokenExpired: 'accessPointAuth',
  AccessTokenRevoked: 'accessPointAuth',
}

/** Billit's refusal in its own words: `Description`s, or the `Code`s when there are none. */
export function refusalText(body: string): string {
  try {
    const parsed = JSON.parse(body) as unknown
    const list = Array.isArray(parsed)
      ? parsed
      : Array.isArray((parsed as { errors?: unknown }).errors)
        ? (parsed as { errors: unknown[] }).errors
        : [parsed]
    const lines = list
      .map((e) => {
        const item = e as { Description?: string; Code?: string; Message?: string }
        if (item.Description || item.Message) return item.Description || item.Message || ''
        if (!item.Code) return ''
        return CODE_REASONS[item.Code] ? reasonCode(CODE_REASONS[item.Code]) : item.Code
      })
      .filter(Boolean)
    if (lines.length > 0) return lines.join('; ')
  } catch {
    // Not JSON: the body as it came.
  }
  return body.trim().slice(0, 500) || 'Billit refused the document.'
}

/** The InboxItemID from the answer to a send, in whichever shape it comes. */
export function messageIdFrom(body: string): string | null {
  const text = body.trim()
  if (/^\d+$/.test(text)) return text
  try {
    const parsed = JSON.parse(text) as unknown
    if (typeof parsed === 'number' || typeof parsed === 'string') return String(parsed)
    const find = (value: unknown): string | null => {
      if (!value || typeof value !== 'object') return null
      for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
        if (
          /^(InboxItemID|InboxItemId|OrderID|Id|ID)$/.test(key) &&
          (typeof v === 'number' || typeof v === 'string')
        ) {
          return String(v)
        }
      }
      for (const v of Object.values(value as Record<string, unknown>)) {
        const inner = Array.isArray(v) ? v[0] : v
        const found = find(inner)
        if (found) return found
      }
      return null
    }
    return find(Array.isArray(parsed) ? parsed[0] : parsed)
  } catch {
    return null
  }
}

/** An order's delivery as Billit reports it, mapped to ours. */
export function deliveryFrom(order: unknown): EInvoiceDeliveryStatus {
  const details = (order as { CurrentDocumentDeliveryDetails?: Record<string, unknown> } | null)
    ?.CurrentDocumentDeliveryDetails
  const status = String(details?.DocumentDeliveryStatus ?? '')
  if (status === 'Delivered' || details?.IsDocumentDelivered === true) {
    const at = details?.DocumentDeliveryDate ? new Date(String(details.DocumentDeliveryDate)) : null
    return { status: 'delivered', at: at && !Number.isNaN(at.getTime()) ? at : null }
  }
  if (status === 'Error') {
    const detail = [
      details?.DocumentRefusedInfo,
      details?.DocumentRefusedReasonTC,
      details?.DocumentDeliveryInfo,
    ]
      .filter((v) => typeof v === 'string' && v.trim())
      .join(' · ')
    return { status: 'failed', detail: detail || null }
  }
  if (status === 'Pending') return { status: 'sending' }
  return { status: 'unknown' }
}

async function sendEInvoice(
  ctx: ConnectorContext,
  request: EInvoiceSendRequest
): Promise<{ messageId: string | null }> {
  const response = await ctx.http.fetch(`${baseUrl(ctx)}/v1/peppol/sendxml`, {
    method: 'POST',
    headers: headers(ctx, {
      'Content-Type': 'application/json',
      'Idempotent-Key': request.idempotencyKey,
    }),
    body: JSON.stringify({ XML: request.xml }),
  })
  const body = await response.text()
  if (response.status >= 400 && response.status < 500) {
    const reason = refusalText(body)
    await ctx.log('warn', `Billit refused ${request.kind} ${request.number}: ${reason}`)
    throw new EInvoiceSendRefused(reason)
  }
  if (!response.ok) throw new ConnectorHttpError(response.status, body, '/v1/peppol/sendxml')
  const messageId = messageIdFrom(body)
  await ctx.log(
    'info',
    `Sent ${request.kind === 'creditNote' ? 'credit note' : 'invoice'} ${request.number} to ${request.receiver}`,
    { messageId }
  )
  return { messageId }
}

async function eInvoiceStatus(
  ctx: ConnectorContext,
  messageId: string
): Promise<EInvoiceDeliveryStatus> {
  const response = await ctx.http.fetch(
    `${baseUrl(ctx)}/v1/orders/${encodeURIComponent(messageId)}`,
    {
      headers: headers(ctx),
    }
  )
  if (!response.ok) return { status: 'unknown' }
  try {
    return deliveryFrom(await response.json())
  } catch {
    return { status: 'unknown' }
  }
}

export const connector: ConnectorServer = {
  manifest,
  /**
   * A send is never repeated by the HTTP client. Billit delivers a second
   * copy of a document sent again, Idempotent-Key or not (sandbox, 2 Dec
   * 2026), so a 5xx or an answer that never came may already have reached
   * the buyer: it is left to einvoice.server.ts, which records it as
   * uncertain and sends it again only on the workshop's word. A 429 on a
   * send is not repeated either: it comes back as a refusal, and nothing
   * went out. Reads are safe to repeat.
   */
  shouldRetry(_status, _body, method) {
    return method.toUpperCase() === 'GET'
  },
  async test(ctx) {
    if (!ctx.credentials.apiKey || !ctx.credentials.partyId) {
      return { ok: false, message: 'Enter the API key and the party id from Billit.' }
    }
    // The documented list of the company's orders: proves the key and the party together.
    const response = await ctx.http.fetch(`${baseUrl(ctx)}/v1/orders?$top=1`, {
      headers: headers(ctx),
    })
    if (response.ok) return { ok: true }
    const body = await response.text()
    // The connection check speaks like the other connectors' checks do.
    const reason = refusalText(body)
    const said = reason.startsWith('code:') ? 'the API key or party ID was not accepted' : reason
    return { ok: false, message: `Billit answered ${response.status}: ${said}` }
  },
  sendEInvoice,
  eInvoiceStatus,
  jobs: {
    'einvoice.status': async (ctx) => {
      const changed = await refreshDeliveries(ctx, eInvoiceStatus)
      return { summary: changed > 0 ? `${changed} e-invoice status updated` : undefined }
    },
  },
}
