import { stampServerRender } from '@/components/infinite-list/server-render'
import {
  initialCatalogMarkupPercent,
  parsePurchaseTaxPercent,
} from '@/features/inventory/Lib/partPricing'
import { measureSystemIn } from '@/features/inventory/Lib/units'
import { resolveCurrencyCode } from '@/lib/currencies'
import { resolveListSort } from '@/lib/list-sort-preference.server'
import { getInventoryRows } from '@/features/inventory/Actions/getInventoryRows'
import {
  getInventoryCategories,
  getInventoryTags,
  hasAnyReorderPoint,
} from '@/features/inventory/Actions/inventoryActions'
import { getDisplaySettings } from '@/features/settings/Actions/settingsActions'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'
import { InventoryClient } from '../inventory-client'
import { PageHeader } from '@/components/page-header'
import { ListPage } from '@/components/list-page'
import { scanAvailability } from '@/features/ai/Lib/scanAvailability.server'
import { getCachedMembership } from '@/lib/cached-session'
import { hasAllPermissions, PermissionAction, PermissionSubject } from '@/lib/permissions'
import { getAuthContext } from '@/lib/get-auth-context'
import { pageTitle } from '@/lib/page-title'

export function generateMetadata() {
  return pageTitle('inventory')
}

export default async function InventoryPage({
  searchParams,
}: {
  // An old ?page= link is simply ignored: the list loads more as it scrolls.
  searchParams: Promise<{
    search?: string
    category?: string
    tag?: string
    sortBy?: string
    sortOrder?: string
    lowStock?: string
  }>
}) {
  const params = await searchParams
  const sort = await resolveListSort('inventory', params, {
    sortBy: 'updatedAt',
    sortOrder: 'desc',
  })
  const [result, categoriesResult, tagsResult, settingsResult, reorderResult, authCtx] =
    await Promise.all([
      // The first batch; the rest load through the same action as the list scrolls.
      getInventoryRows({
        search: params.search,
        category: params.category,
        tag: params.tag,
        sortBy: sort.sortBy,
        sortOrder: sort.sortOrder,
        lowStock: params.lowStock === '1',
      }),
      getInventoryCategories(),
      getInventoryTags(),
      getDisplaySettings([
        SETTING_KEYS.CURRENCY_CODE,
        SETTING_KEYS.INVENTORY_MARKUP_MULTIPLIER,
        SETTING_KEYS.PARTS_DEFAULT_MARKUP_PERCENT,
        SETTING_KEYS.PARTS_PURCHASE_TAX_PERCENT,
        SETTING_KEYS.INVENTORY_DEFAULT_UNIT,
        SETTING_KEYS.UNIT_SYSTEM,
        SETTING_KEYS.MEASURE_SYSTEM,
        SETTING_KEYS.LOW_STOCK_DEFAULT_THRESHOLD,
      ]),
      hasAnyReorderPoint(),
      getAuthContext(),
    ])

  if (!result.success || !result.data) {
    return (
      <>
        <PageHeader />
        <div className="flex h-[50vh] items-center justify-center">
          <p className="text-muted-foreground">{result.error || 'Failed to load inventory'}</p>
        </div>
      </>
    )
  }

  const categories = categoriesResult.success && categoriesResult.data ? categoriesResult.data : []
  const tags = tagsResult.success && tagsResult.data ? tagsResult.data : []
  const settings = settingsResult.success && settingsResult.data ? settingsResult.data : {}
  const currencyCode = resolveCurrencyCode(settings[SETTING_KEYS.CURRENCY_CODE])
  const savedMarkupMultiplier = settings[SETTING_KEYS.INVENTORY_MARKUP_MULTIPLIER]
  const markupMultiplier = Number(savedMarkupMultiplier) || 1.0
  const applyMarkupPercent = initialCatalogMarkupPercent(
    savedMarkupMultiplier,
    settings[SETTING_KEYS.PARTS_DEFAULT_MARKUP_PERCENT]
  )

  // Receiving a delivery adds parts and changes the ones there are.
  const membership = authCtx && !authCtx.isAdmin ? await getCachedMembership(authCtx.userId) : null
  const mayReceive =
    authCtx !== null &&
    (authCtx.isAdmin ||
      hasAllPermissions(membership?.customRole?.permissions ?? [], [
        { action: PermissionAction.CREATE, subject: PermissionSubject.INVENTORY },
        { action: PermissionAction.UPDATE, subject: PermissionSubject.INVENTORY },
      ]))
  const invoiceScan =
    authCtx && mayReceive
      ? await scanAvailability(authCtx.organizationId, authCtx.userId, authCtx.role)
      : null

  return (
    <>
      <PageHeader />
      <ListPage>
        <InventoryClient
          data={stampServerRender(result.data)}
          listScope={authCtx?.organizationId ?? ''}
          search={params.search || ''}
          category={params.category || ''}
          categories={categories}
          tag={params.tag || ''}
          tags={tags}
          currencyCode={currencyCode}
          markupMultiplier={markupMultiplier}
          applyMarkupPercent={applyMarkupPercent}
          defaultUnit={settings[SETTING_KEYS.INVENTORY_DEFAULT_UNIT] || ''}
          unitSystem={measureSystemIn(settings)}
          sortBy={sort.sortBy || ''}
          sortOrder={sort.sortOrder}
          lowStockDefault={Number(settings[SETTING_KEYS.LOW_STOCK_DEFAULT_THRESHOLD]) || 0}
          lowStockOnly={params.lowStock === '1'}
          hasAnyReorderPoint={reorderResult.data ?? false}
          invoiceScan={invoiceScan}
          purchaseTaxPercent={parsePurchaseTaxPercent(
            settings[SETTING_KEYS.PARTS_PURCHASE_TAX_PERCENT]
          )}
        />
      </ListPage>
    </>
  )
}
