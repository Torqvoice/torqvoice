import { workshopTaxOffer } from '@/features/settings/Lib/workshopTaxOffer'
import { resolveCurrencyCode } from '@/lib/currencies'
import { getQuote } from '@/features/quotes/Actions/quoteActions'
import { getDisplaySettings } from '@/features/settings/Actions/settingsActions'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'
import { readPartsPricingSettings } from '@/features/inventory/Lib/partPricing'
import { readShopFee, SHOP_FEE_SETTING_KEYS } from '@/features/settings/Lib/shopFee'
import {
  readWarrantyDefaults,
  WARRANTY_SETTING_KEYS,
  warrantyTextsOf,
} from '@/features/settings/Lib/warrantyDefaults'
import { getLaborPresetsList } from '@/features/labor-presets/Actions/laborPresetActions'
import { getInventoryPartsList } from '@/features/inventory/Actions/inventoryActions'
import { getAuthContext } from '@/lib/get-auth-context'
import { getQuoteLockState } from '@/lib/document-lock.server'
import { getFeatures } from '@/lib/features'
import { PageHeader } from '@/components/page-header'
import { readLineTaxSettings, TAX_APPLIES_SETTING_KEYS } from '@/features/settings/Lib/workshopTax'
import { QuotePageClient } from '@/features/quotes/Components/QuotePageClient'
import { quoteEquipmentView } from '@/features/equipment/Lib/equipment.server'
import { pageTitle } from '@/lib/page-title'

export function generateMetadata() {
  return pageTitle('quoteDetails')
}

export default async function QuoteDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const [result, settingsResult, presetsResult, inventoryResult, authContext] = await Promise.all([
    getQuote(id),
    getDisplaySettings([
      SETTING_KEYS.CURRENCY_CODE,
      SETTING_KEYS.DEFAULT_TAX_RATE,
      SETTING_KEYS.TAX_ENABLED,
      ...TAX_APPLIES_SETTING_KEYS,
      SETTING_KEYS.DEFAULT_LABOR_RATE,
      SETTING_KEYS.UNIT_SYSTEM,
      SETTING_KEYS.PARTS_DEFAULT_MARKUP_PERCENT,
      SETTING_KEYS.PARTS_MARKUP_APPLIES_TO_INVENTORY,
      SETTING_KEYS.PARTS_MARKUP_TIERS,
      SETTING_KEYS.PARTS_PURCHASE_TAX_PERCENT,
      ...WARRANTY_SETTING_KEYS,
      ...SHOP_FEE_SETTING_KEYS,
    ]),
    getLaborPresetsList(),
    getInventoryPartsList(),
    getAuthContext(),
  ])
  const inventoryParts = inventoryResult.success && inventoryResult.data ? inventoryResult.data : []

  const orgId = authContext?.organizationId
  const features = orgId ? await getFeatures(orgId) : null
  const lockState = orgId
    ? await getQuoteLockState(id, orgId)
    : { locked: false, reason: null, unlockedAt: null }

  if (!result.success || !result.data) {
    return (
      <div className="flex h-[calc(100svh-3.5rem)] flex-col overflow-hidden md:h-svh">
        <PageHeader />
        <div className="flex h-[50vh] items-center justify-center">
          <p className="text-muted-foreground">{result.error || 'Quote not found'}</p>
        </div>
      </div>
    )
  }

  const settings = settingsResult.success && settingsResult.data ? settingsResult.data : {}
  const currencyCode = resolveCurrencyCode(settings[SETTING_KEYS.CURRENCY_CODE])
  const taxEnabled = settings[SETTING_KEYS.TAX_ENABLED] !== 'false'
  const defaultTaxRate = taxEnabled ? Number(settings[SETTING_KEYS.DEFAULT_TAX_RATE]) || 0 : 0
  const defaultLaborRate = Number(settings[SETTING_KEYS.DEFAULT_LABOR_RATE]) || 0
  const laborPresets = presetsResult.success && presetsResult.data ? presetsResult.data : []
  const organizationId = authContext?.organizationId || ''

  // Separate attachments by category
  const allAttachments = result.data.attachments || []
  const imageAttachments = allAttachments.filter(
    (a: { category: string }) => a.category === 'image'
  )
  const documentAttachments = allAttachments.filter(
    (a: { category: string }) => a.category === 'document'
  )
  // The equipment it is for ("Work on"); null while equipment is off.
  const equipment = orgId
    ? await quoteEquipmentView(orgId, { id, vehicleId: result.data.vehicleId ?? null })
    : null
  return (
    <div className="flex h-[calc(100svh-3.5rem)] flex-col overflow-hidden md:h-svh">
      <PageHeader />
      <QuotePageClient
        quote={{ ...result.data, equipment }}
        organizationId={organizationId}
        lockState={lockState}
        canUnlock={authContext?.isAdmin ?? false}
        imageAttachments={imageAttachments}
        documentAttachments={documentAttachments}
        maxImages={features?.maxImagesPerService}
        maxDocuments={features?.maxDocumentsPerService}
        currencyCode={currencyCode}
        defaultTaxRate={defaultTaxRate}
        // A document that carries tax shows it even after the workshop stopped charging
        // it: the tax is still in the total, and hidden it could not be seen or removed.
        taxEnabled={taxEnabled || result.data.taxRate > 0}
        defaultLaborRate={defaultLaborRate}
        shopFee={readShopFee(settings)}
        lineTax={readLineTaxSettings(settings)}
        partsPricing={readPartsPricingSettings(settings, {
          defaultMarkupPercent: SETTING_KEYS.PARTS_DEFAULT_MARKUP_PERCENT,
          markupAppliesToInventory: SETTING_KEYS.PARTS_MARKUP_APPLIES_TO_INVENTORY,
          markupTiers: SETTING_KEYS.PARTS_MARKUP_TIERS,
          purchaseTaxPercent: SETTING_KEYS.PARTS_PURCHASE_TAX_PERCENT,
        })}
        taxOffer={orgId ? await workshopTaxOffer(orgId, 'quote', id) : null}
        warrantyTexts={warrantyTextsOf(readWarrantyDefaults(settings))}
        distanceUnit={settings[SETTING_KEYS.UNIT_SYSTEM] === 'metric' ? 'km' : 'mi'}
        laborPresets={laborPresets}
        inventoryParts={inventoryParts}
      />
    </div>
  )
}
