import type { PaymentProvider, CheckoutRequest, CheckoutResult, VerifyResult } from './types'

const VIPPS_API_URL = 'https://api.vipps.no'
const VIPPS_TEST_API_URL = 'https://apitest.vipps.no'

export interface VippsConfig {
  clientId: string
  clientSecret: string
  subscriptionKey: string
  merchantSerialNumber: string
  useTestMode: boolean
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * The config a connection's credentials and settings amount to, or null when
 * any of the four values Vipps insists on is missing.
 */
export function vippsConfigFrom(
  credentials: Record<string, unknown>,
  settings: Record<string, unknown>
): VippsConfig | null {
  const clientId = text(credentials.clientId)
  const clientSecret = text(credentials.clientSecret)
  const subscriptionKey = text(credentials.subscriptionKey)
  const merchantSerialNumber = text(credentials.merchantSerialNumber)
  if (!clientId || !clientSecret || !subscriptionKey || !merchantSerialNumber) return null
  return {
    clientId,
    clientSecret,
    subscriptionKey,
    merchantSerialNumber,
    useTestMode: settings.testMode === true,
  }
}

export class VippsProvider implements PaymentProvider {
  private config: VippsConfig
  private baseUrl: string

  constructor(config: VippsConfig) {
    this.config = config
    this.baseUrl = config.useTestMode ? VIPPS_TEST_API_URL : VIPPS_API_URL
  }

  async getAccessToken(): Promise<string> {
    const res = await fetch(`${this.baseUrl}/accesstoken/get`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret,
        'Ocp-Apim-Subscription-Key': this.config.subscriptionKey,
        'Merchant-Serial-Number': this.config.merchantSerialNumber,
      },
    })

    if (!res.ok) {
      throw new Error(`Vipps auth failed: ${res.status}`)
    }

    const data = await res.json()
    return data.access_token
  }

  async createCheckout(req: CheckoutRequest): Promise<CheckoutResult> {
    const accessToken = await this.getAccessToken()
    const reference = `inv-${req.serviceRecordId}-${Date.now()}`

    const res = await fetch(`${this.baseUrl}/epayment/v1/payments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
        'Ocp-Apim-Subscription-Key': this.config.subscriptionKey,
        'Merchant-Serial-Number': this.config.merchantSerialNumber,
        'Idempotency-Key': reference,
      },
      body: JSON.stringify({
        amount: {
          currency: req.currency,
          value: Math.round(req.amount * 100),
        },
        paymentMethod: { type: 'WALLET' },
        reference,
        paymentDescription: `Invoice ${req.invoiceNumber}`,
        userFlow: 'WEB_REDIRECT',
        returnUrl: `${req.successUrl}?reference=${reference}`,
        metadata: {
          serviceRecordId: req.serviceRecordId,
          orgId: req.orgId,
        },
      }),
    })

    if (!res.ok) {
      const errorText = await res.text()
      throw new Error(`Vipps payment creation failed: ${res.status} ${errorText}`)
    }

    const data = await res.json()

    return {
      redirectUrl: data.redirectUrl,
      externalId: reference,
    }
  }

  /**
   * Whether the customer has paid, collecting the money when they have.
   *
   * Vipps only reserves the amount when the customer approves. The workshop
   * gets it once it is captured, and a reservation nobody captures is let go
   * after 14 to 180 days. So an approved payment is captured here, and only
   * what was captured counts as paid.
   *
   * A capture that fails throws, so that the notification is answered with an
   * error and Vipps sends it again, rather than the payment being forgotten.
   */
  async verifyPayment(externalId: string): Promise<VerifyResult | null> {
    let accessToken: string
    let data: VippsPayment
    try {
      accessToken = await this.getAccessToken()

      const res = await fetch(`${this.baseUrl}/epayment/v1/payments/${externalId}`, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Ocp-Apim-Subscription-Key': this.config.subscriptionKey,
          'Merchant-Serial-Number': this.config.merchantSerialNumber,
        },
      })

      if (!res.ok) return null

      data = await res.json()
    } catch {
      return null
    }

    let captured = data.aggregate?.capturedAmount?.value ?? 0
    if (data.state === 'AUTHORIZED') {
      const cancelled = data.aggregate?.cancelledAmount?.value ?? 0
      const reserved = (data.aggregate?.authorizedAmount ?? data.amount)?.value ?? 0
      const left = reserved - captured - cancelled
      if (left > 0) captured = await this.capture(externalId, left, data, accessToken)
    }

    return {
      paid: captured > 0,
      amount: captured / 100,
      ...vippsAttribution(data),
    }
  }

  /** Collects a reserved amount and answers with all that is captured, in hundredths. */
  private async capture(
    reference: string,
    value: number,
    payment: VippsPayment,
    accessToken: string
  ): Promise<number> {
    const res = await fetch(`${this.baseUrl}/epayment/v1/payments/${reference}/capture`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
        'Ocp-Apim-Subscription-Key': this.config.subscriptionKey,
        'Merchant-Serial-Number': this.config.merchantSerialNumber,
        // The customer coming back and the notification arrive together: the
        // same key makes Vipps treat both as one capture.
        'Idempotency-Key': `${reference}-capture`,
      },
      body: JSON.stringify({
        modificationAmount: { currency: payment.amount?.currency, value },
      }),
    })
    if (!res.ok) {
      throw new Error(`Vipps capture failed: ${res.status} ${await res.text()}`)
    }
    const captured = ((await res.json()) as VippsPayment).aggregate?.capturedAmount?.value ?? 0
    if (captured <= 0) throw new Error(`Vipps captured nothing of payment ${reference}`)
    return captured
  }
}

interface VippsAmount {
  currency?: string
  value?: number
}

/** The parts of a Vipps payment read here. */
interface VippsPayment {
  state?: string
  amount?: VippsAmount
  /** What has happened to the money so far. */
  aggregate?: {
    authorizedAmount?: VippsAmount
    capturedAmount?: VippsAmount
    cancelledAmount?: VippsAmount
  }
  metadata?: { serviceRecordId?: unknown; orgId?: unknown }
  reference?: unknown
}

function textOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

/**
 * Who a payment was created for. Vipps passes the metadata from
 * createCheckout through untouched, and the reference we minted carries the
 * record id as well, which covers a payment made before metadata was sent.
 */
function vippsAttribution(data: {
  metadata?: { serviceRecordId?: unknown; orgId?: unknown }
  reference?: unknown
}): { serviceRecordId: string | null; organizationId: string | null } {
  const reference = textOrNull(data.reference)
  const fromReference = reference?.match(/^inv-(.+)-\d+$/)?.[1] ?? null
  return {
    serviceRecordId: textOrNull(data.metadata?.serviceRecordId) ?? fromReference,
    organizationId: textOrNull(data.metadata?.orgId),
  }
}
