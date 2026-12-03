import type { AuthSpec, ConnectorManifest, SettingField } from '@/features/integrations/Lib/types'
import { tripletexOrigin } from './mapping'

/**
 * Tripletex: issued invoices, their customers and their payments go to the
 * books, and payments recorded in Tripletex come back.
 *
 * Tripletex takes an invoice under the number Torqvoice gave it, as long as
 * that number is a whole number, or numbers it itself when the workshop
 * says so. It works out the VAT from each line's VAT code and books each
 * line to the income account of its product, so the products and VAT codes
 * the bookkeeper chooses are settings. A Tripletex invoice cannot be edited,
 * only credited, so a changed or cancelled invoice gets a credit note. It is
 * never sent to the customer from Tripletex: Torqvoice delivers it.
 *
 * There are two ways in, and the install decides which one its workshops
 * get. With a Tripletex partner integration on the server (client id and
 * secret), a workshop connects with OAuth: PKCE is required, the client
 * authenticates with HTTP Basic, there are no scopes, and the consent names
 * the one company. Without one, a workshop pastes a token: an employee token
 * made for Torqvoice's consumer when the server holds that consumer token,
 * or, on a self-hosted install, the company's own API token, which Tripletex
 * allows for an integration serving that one company. `TRIPLETEX_API_URL`
 * points a development install at Tripletex's test environment.
 */

/** The server's Tripletex partner client, which makes OAuth the way in. */
export const CLIENT_ENV = {
  clientId: 'TRIPLETEX_INTEGRATION_CLIENT_ID',
  clientSecret: 'TRIPLETEX_INTEGRATION_CLIENT_SECRET',
} as const
/** Torqvoice's consumer token, which employee tokens are made for. */
export const CONSUMER_ENV = 'TRIPLETEX_CONSUMER_TOKEN'

export type ConnectMode = 'oauth' | 'token'

export function connectModeFor(env: Record<string, string | undefined>): ConnectMode {
  return env[CLIENT_ENV.clientId]?.trim() && env[CLIENT_ENV.clientSecret]?.trim()
    ? 'oauth'
    : 'token'
}

export function authFor(env: Record<string, string | undefined>): AuthSpec {
  const origin = tripletexOrigin(env.TRIPLETEX_API_URL)
  if (connectModeFor(env) === 'oauth') {
    return {
      type: 'oauth2',
      authorizeUrl: `${origin}/v2/oauth/authorize`,
      tokenUrl: `${origin}/v2/oauth/token`,
      scopes: [],
      pkce: true,
      tokenAuth: 'basic',
      platformEnv: CLIENT_ENV,
    }
  }
  return {
    type: 'api-key',
    fields: [
      {
        key: 'apiToken',
        label: 'apiToken',
        type: 'password',
        required: true,
        help: env[CONSUMER_ENV]?.trim() ? 'apiTokenHelpEmployee' : 'apiTokenHelpCompany',
      },
    ],
  }
}

/**
 * Which company the token writes to, for a token that reaches several: an
 * accountant's, with clients. OAuth names one company, so there it is not asked.
 */
const COMPANY_SETTING: SettingField = {
  key: 'companyId',
  type: 'remote-select',
  label: 'companyId',
  help: 'companyIdHelp',
  source: 'companies',
}

const MODE = connectModeFor(process.env)

export const manifest: ConnectorManifest = {
  id: 'tripletex',
  name: 'Tripletex',
  category: 'accounting',
  countries: ['NO'],
  logo: '/images/integrations/tripletex.svg',
  docs: '/docs/integrations/tripletex',
  // The cloud connects through Torqvoice's Tripletex partner app only, so
  // until Tripletex has approved it the card says Coming soon there.
  cloudRequiresEnv: [CLIENT_ENV.clientId, CLIENT_ENV.clientSecret],
  auth: authFor(process.env),
  capabilities: ['accounting.invoices', 'accounting.customers', 'accounting.payments'],
  settings: [
    ...(MODE === 'token' ? [COMPANY_SETTING] : []),

    /* ---------- invoices ---------- */
    { key: 'pushInvoices', type: 'boolean', label: 'pushInvoices', default: true },
    {
      key: 'pushOnComplete',
      type: 'boolean',
      label: 'pushOnComplete',
      help: 'pushOnCompleteHelp',
      default: false,
      showWhen: { key: 'pushInvoices', equals: true },
    },
    {
      key: 'startDate',
      type: 'date',
      label: 'startDate',
      help: 'startDateHelp',
      showWhen: { key: 'pushInvoices', equals: true },
    },
    {
      key: 'invoiceNumbers',
      type: 'select',
      label: 'invoiceNumbers',
      help: 'invoiceNumbersHelp',
      default: 'torqvoice',
      options: [
        { value: 'torqvoice', label: 'invoiceNumbersTorqvoice' },
        { value: 'tripletex', label: 'invoiceNumbersTripletex' },
      ],
      showWhen: { key: 'pushInvoices', equals: true },
    },
    {
      key: 'reference',
      type: 'select',
      label: 'reference',
      help: 'referenceHelp',
      default: 'vehicle',
      options: [
        { value: 'vehicle', label: 'referenceVehicle' },
        { value: 'title', label: 'referenceTitle' },
        { value: 'invoiceNumber', label: 'referenceInvoiceNumber' },
        {
          value: 'customerReference',
          label: 'referenceCustomerReference',
          requires: 'customerReference',
        },
        { value: 'none', label: 'referenceNone' },
      ],
      showWhen: { key: 'pushInvoices', equals: true },
    },
    {
      key: 'includeVehicle',
      type: 'boolean',
      label: 'includeVehicle',
      help: 'includeVehicleHelp',
      default: true,
      showWhen: { key: 'pushInvoices', equals: true },
    },
    {
      key: 'includeNotes',
      type: 'boolean',
      label: 'includeNotes',
      help: 'includeNotesHelp',
      default: true,
      showWhen: { key: 'pushInvoices', equals: true },
    },
    {
      key: 'includePartNumbers',
      type: 'boolean',
      label: 'includePartNumbers',
      help: 'includePartNumbersHelp',
      default: true,
      showWhen: { key: 'pushInvoices', equals: true },
    },

    /* ---------- income accounts, through products ---------- */
    {
      key: 'laborProduct',
      type: 'remote-select',
      label: 'laborProduct',
      help: 'laborProductHelp',
      source: 'products',
      showWhen: { key: 'pushInvoices', equals: true },
    },
    {
      key: 'partsProduct',
      type: 'remote-select',
      label: 'partsProduct',
      help: 'partsProductHelp',
      source: 'products',
      showWhen: { key: 'pushInvoices', equals: true },
    },
    {
      key: 'shopFeeProduct',
      type: 'remote-select',
      label: 'shopFeeProduct',
      help: 'shopFeeProductHelp',
      source: 'products',
      showWhen: { key: 'pushInvoices', equals: true },
    },

    /* ---------- VAT ---------- */
    {
      key: 'zeroVatType',
      type: 'remote-select',
      label: 'zeroVatType',
      help: 'zeroVatTypeHelp',
      source: 'zeroVatTypes',
      showWhen: { key: 'pushInvoices', equals: true },
    },

    /* ---------- department ---------- */
    {
      key: 'department',
      type: 'remote-select',
      label: 'department',
      help: 'departmentHelp',
      source: 'departments',
      showWhen: { key: 'pushInvoices', equals: true },
    },

    /* ---------- delivery ---------- */
    {
      key: 'attachPdf',
      type: 'boolean',
      label: 'attachPdf',
      help: 'attachPdfHelp',
      default: true,
      showWhen: { key: 'pushInvoices', equals: true },
    },
    {
      key: 'updateContacts',
      type: 'boolean',
      label: 'updateContacts',
      help: 'updateContactsHelp',
      default: true,
      showWhen: { key: 'pushInvoices', equals: true },
    },
    {
      key: 'creditOnDelete',
      type: 'boolean',
      label: 'creditOnDelete',
      help: 'creditOnDeleteHelp',
      default: true,
      showWhen: { key: 'pushInvoices', equals: true },
    },

    /* ---------- payments ---------- */
    { key: 'pushPayments', type: 'boolean', label: 'pushPayments', default: true },
    {
      key: 'paymentType',
      type: 'remote-select',
      label: 'paymentType',
      help: 'paymentTypeHelp',
      source: 'paymentTypes',
      showWhen: { key: 'pushPayments', equals: true },
    },
    {
      key: 'cashPaymentType',
      type: 'remote-select',
      label: 'cashPaymentType',
      help: 'methodPaymentTypeHelp',
      source: 'paymentTypes',
      showWhen: { key: 'pushPayments', equals: true },
    },
    {
      key: 'cardPaymentType',
      type: 'remote-select',
      label: 'cardPaymentType',
      help: 'methodPaymentTypeHelp',
      source: 'paymentTypes',
      showWhen: { key: 'pushPayments', equals: true },
    },
    {
      key: 'transferPaymentType',
      type: 'remote-select',
      label: 'transferPaymentType',
      help: 'methodPaymentTypeHelp',
      source: 'paymentTypes',
      showWhen: { key: 'pushPayments', equals: true },
    },
    {
      key: 'onlinePaymentType',
      type: 'remote-select',
      label: 'onlinePaymentType',
      help: 'onlinePaymentTypeHelp',
      source: 'paymentTypes',
      showWhen: { key: 'pushPayments', equals: true },
    },
    {
      key: 'manualPaidAsPayment',
      type: 'boolean',
      label: 'manualPaidAsPayment',
      help: 'manualPaidAsPaymentHelp',
      default: false,
      showWhen: { key: 'pushPayments', equals: true },
    },
    {
      key: 'pullPayments',
      type: 'boolean',
      label: 'pullPayments',
      help: 'pullPaymentsHelp',
      default: true,
    },
  ],
  subscriptions: [
    { event: 'service.create', job: 'accounting.invoice' },
    { event: 'service.update', job: 'accounting.invoice' },
    { event: 'service.status', job: 'accounting.invoice' },
    { event: 'service.delete', job: 'accounting.invoice' },
    { event: 'service.cancel', job: 'accounting.invoice' },
    { event: 'customer.update', job: 'accounting.customer' },
    { event: 'payment.create', job: 'accounting.payment' },
    { event: 'payment.delete', job: 'accounting.payment' },
  ],
  schedules: [{ job: 'accounting.pull', everyMinutes: 30 }],
}
