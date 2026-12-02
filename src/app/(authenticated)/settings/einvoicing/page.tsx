import { redirect } from 'next/navigation'
import { getSettings } from '@/features/settings/Actions/settingsActions'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'
import { findEInvoiceConnection } from '@/features/einvoice/Lib/einvoice.server'
import { getManifest } from '@/integrations/registry'
import { getLayoutData } from '@/lib/get-layout-data'
import { settingsPageTitle } from '@/lib/page-title'
import { EInvoiceSettings } from './einvoice-settings'

export function generateMetadata() {
  return settingsPageTitle('einvoicing')
}

export default async function EInvoicingSettingsPage() {
  const data = await getLayoutData()
  if (data.status === 'unauthenticated') redirect('/auth/sign-in')
  if (data.status === 'no-organization') redirect('/onboarding')

  const [result, connection] = await Promise.all([
    getSettings([
      SETTING_KEYS.EINVOICE_ENABLED,
      SETTING_KEYS.WORKSHOP_COUNTRY_CODE,
      SETTING_KEYS.HOLIDAY_COUNTRY,
      SETTING_KEYS.INVOICE_ORG_NUMBER,
      SETTING_KEYS.EINVOICE_VAT_NUMBER,
      SETTING_KEYS.EINVOICE_FORETAKSREGISTERET,
      SETTING_KEYS.EINVOICE_UNTAXED_CATEGORY,
      SETTING_KEYS.EINVOICE_CREDIT_NOTE_PREFIX,
      SETTING_KEYS.INVOICE_BANK_ACCOUNT,
      SETTING_KEYS.TAX_ENABLED,
      SETTING_KEYS.TAX_MODE,
      SETTING_KEYS.CURRENCY_CODE,
    ]),
    findEInvoiceConnection(data.organizationId),
  ])
  const settings = result.success && result.data ? result.data : {}
  const manifest = connection ? getManifest(connection.connectorId) : null

  return (
    <EInvoiceSettings
      settings={settings}
      accessPoint={
        connection && manifest
          ? { id: connection.connectorId, name: manifest.name, logo: manifest.logo }
          : null
      }
    />
  )
}
