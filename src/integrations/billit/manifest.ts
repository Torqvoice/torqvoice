import type { ConnectorManifest } from '@/features/integrations/Lib/types'

/**
 * Billit: a Peppol access point that takes the UBL Torqvoice builds as it is
 * (POST /v1/peppol/sendxml) and delivers it to the buyer's access point. The
 * buyer lookup is Torqvoice's own (src/features/einvoice/Lib/peppolLookup.ts),
 * so Billit only carries the document.
 *
 * Each workshop connects its own Billit company, which Billit verifies before
 * it may send (docs.billit.be, "Verification of a non-Belgian company"), and
 * pays Billit for what it sends.
 */
export const manifest: ConnectorManifest = {
  id: 'billit',
  name: 'Billit',
  // Not a ledger: listed with the accounting connectors, but without their
  // push and pull controls, which mean nothing for an access point.
  category: 'other',
  also: ['accounting'],
  countries: 'global',
  logo: '/images/integrations/billit.svg',
  docs: '/docs/integrations/billit',
  auth: {
    type: 'api-key',
    fields: [
      { key: 'apiKey', label: 'apiKey', type: 'password', required: true, help: 'apiKeyHelp' },
      { key: 'partyId', label: 'partyId', type: 'text', required: true, help: 'partyIdHelp' },
    ],
  },
  capabilities: ['einvoice.send'],
  settings: [
    {
      key: 'environment',
      type: 'select',
      label: 'environment',
      help: 'environmentHelp',
      default: 'production',
      options: [
        { value: 'production', label: 'environmentProduction' },
        { value: 'sandbox', label: 'environmentSandbox' },
      ],
    },
    {
      key: 'attachPdf',
      type: 'boolean',
      label: 'attachPdf',
      help: 'attachPdfHelp',
      default: true,
    },
  ],
  schedules: [{ job: 'einvoice.status', everyMinutes: 5 }],
  plan: 'eInvoicing',
}
