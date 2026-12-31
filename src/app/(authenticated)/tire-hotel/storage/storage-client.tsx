'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'
import { AppCard } from '@/components/app-card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from '@/components/ui/context-menu'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useConfirm } from '@/components/confirm-dialog'
import { CapacityBar } from '@/features/tire-hotel/Components/CapacityBar'
import {
  LocationFormDialog,
  type EditableLocation,
} from '@/features/tire-hotel/Components/LocationFormDialog'
import {
  createWarehouse,
  deleteLocation,
  deleteWarehouse,
  updateWarehouse,
} from '@/features/tire-hotel/Actions/storageActions'
import { OCCUPANCY_TOKENS } from '@/features/tire-hotel/Lib/tireConstants'
import { cn } from '@/lib/utils'
import { Building2, Loader2, MoreVertical, Pencil, Plus, Trash2, Warehouse } from 'lucide-react'
import { DocsLink } from '@/components/docs-link'

type LocationRow = EditableLocation & {
  used: number
  free: number
  band: keyof typeof OCCUPANCY_TOKENS
}

type WarehouseRow = {
  id: string
  name: string
  address: string | null
  isDefault: boolean
  summary: {
    capacity: number
    used: number
    free: number
    locationCount: number
    occupiedLocationCount: number
    band: keyof typeof OCCUPANCY_TOKENS
  }
  locations: LocationRow[]
}

/**
 * The shelf overview. A workshop sets its geography up here once, then reads
 * this page whenever it needs to know whether another set will fit. The unit
 * throughout is individual tires, because that is what actually occupies a
 * shelf, since a set can be two tires or five.
 */
export function StorageClient({
  warehouses,
  defaultCapacity,
  canEditSettings,
}: {
  warehouses: WarehouseRow[]
  defaultCapacity: number
  canEditSettings: boolean
}) {
  const router = useRouter()
  const t = useTranslations('tireHotel')
  const tc = useTranslations('common.a11y')
  const confirm = useConfirm()

  const [showWarehouse, setShowWarehouse] = useState(false)
  // The location being edited; null while a new one is added.
  const [editedWarehouse, setEditedWarehouse] = useState<WarehouseRow | null>(null)
  const [warehouseName, setWarehouseName] = useState('')
  const [warehouseAddress, setWarehouseAddress] = useState('')
  const [savingWarehouse, setSavingWarehouse] = useState(false)

  const [locationDialog, setLocationDialog] = useState<{
    warehouseId: string
    warehouseName: string
    location?: EditableLocation
  } | null>(null)

  const totals = warehouses.reduce(
    (acc, w) => ({
      capacity: acc.capacity + w.summary.capacity,
      used: acc.used + w.summary.used,
      free: acc.free + w.summary.free,
      locations: acc.locations + w.summary.locationCount,
    }),
    { capacity: 0, used: 0, free: 0, locations: 0 }
  )

  const openWarehouse = (warehouse: WarehouseRow | null) => {
    setEditedWarehouse(warehouse)
    setWarehouseName(warehouse?.name ?? '')
    setWarehouseAddress(warehouse?.address ?? '')
    setShowWarehouse(true)
  }

  const handleSaveWarehouse = async () => {
    if (!warehouseName.trim()) return
    setSavingWarehouse(true)
    const fields = { name: warehouseName.trim(), address: warehouseAddress.trim() }
    const result = editedWarehouse
      ? await updateWarehouse({ id: editedWarehouse.id, ...fields })
      : await createWarehouse(fields)
    setSavingWarehouse(false)
    if (!result.success) {
      toast.error(result.error ?? t('storage.saveFailed'))
      return
    }
    toast.success(t(editedWarehouse ? 'storage.warehouseUpdated' : 'storage.warehouseCreated'))
    setShowWarehouse(false)
    router.refresh()
  }

  const handleDeleteLocation = async (location: LocationRow) => {
    if (location.used > 0) {
      toast.error(t('storage.stillHoldsTires', { count: location.used }))
      return
    }
    const ok = await confirm({
      title: t('storage.deleteLocationTitle', { code: location.code }),
      description: t('storage.deleteLocationBody'),
      confirmLabel: t('common.delete'),
      icon: Trash2,
      destructive: true,
    })
    if (!ok) return
    const result = await deleteLocation(location.id)
    if (!result.success) {
      toast.error(result.error ?? t('storage.deleteFailed'))
      return
    }
    toast.success(t('storage.locationDeleted', { code: location.code }))
    router.refresh()
  }

  const handleDeleteWarehouse = async (warehouse: WarehouseRow) => {
    if (warehouse.summary.used > 0) {
      toast.error(t('storage.stillHoldsTires', { count: warehouse.summary.used }))
      return
    }
    const ok = await confirm({
      title: t('storage.deleteWarehouseTitle', { name: warehouse.name }),
      description: t('storage.deleteWarehouseBody'),
      confirmLabel: t('common.delete'),
      icon: Trash2,
      destructive: true,
    })
    if (!ok) return
    const result = await deleteWarehouse(warehouse.id)
    if (!result.success) {
      toast.error(result.error ?? t('storage.deleteFailed'))
      return
    }
    toast.success(t('storage.warehouseDeleted', { name: warehouse.name }))
    router.refresh()
  }

  const editLocation = (warehouse: WarehouseRow, location: LocationRow) =>
    setLocationDialog({ warehouseId: warehouse.id, warehouseName: warehouse.name, location })

  const warehouseActions = (warehouse: WarehouseRow) => (
    <div className="flex items-center gap-1">
      <Button
        size="sm"
        className="h-9"
        variant="outline"
        onClick={() =>
          setLocationDialog({
            warehouseId: warehouse.id,
            warehouseName: warehouse.name,
          })
        }
      >
        <Plus className="mr-1 h-3.5 w-3.5" />
        {t('storage.addShelves')}
      </Button>
      <Button
        size="sm"
        variant="outline"
        className="h-9"
        onClick={() => openWarehouse(warehouse)}
        aria-label={`${t('storage.editWarehouse')}: ${warehouse.name}`}
      >
        <Pencil className="mr-1 h-3.5 w-3.5" />
        {t('common.edit')}
      </Button>
      <Button
        size="icon"
        variant="ghost"
        className="h-9 w-9"
        onClick={() => handleDeleteWarehouse(warehouse)}
        aria-label={t('storage.deleteWarehouse')}
      >
        <Trash2 className="h-3.5 w-3.5" />
      </Button>
    </div>
  )

  return (
    <div className="space-y-6">
      {/* Whole-operation totals: the one number an owner checks before saying
          yes to another storage customer. */}
      {warehouses.length > 0 && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <SummaryStat label={t('storage.totalCapacity')} value={totals.capacity} />
          <SummaryStat label={t('storage.totalStored')} value={totals.used} />
          <SummaryStat label={t('storage.totalFree')} value={totals.free} accent />
          <SummaryStat label={t('storage.totalLocations')} value={totals.locations} />
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1 basis-56">
          <h2 className="text-lg font-semibold">{t('storage.title')}</h2>
          <p className="text-sm text-muted-foreground">{t('storage.description')}</p>
        </div>
        <Button size="sm" className="h-9" onClick={() => openWarehouse(null)}>
          <Plus className="mr-1 h-4 w-4" />
          {t('storage.addWarehouse')}
        </Button>
      </div>

      {warehouses.length === 0 ? (
        <div className="rounded-lg border border-dashed p-10 text-center">
          <Warehouse className="mx-auto h-10 w-10 text-muted-foreground" />
          <p className="mt-3 font-medium">{t('storage.emptyTitle')}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t('storage.emptyBody')}</p>
          <Button className="mt-4" onClick={() => openWarehouse(null)}>
            <Plus className="mr-1 h-4 w-4" />
            {t('storage.addWarehouse')}
          </Button>
          {/* Somebody setting up racking for the first time is exactly who
              needs the manual, and this is the only screen they are on. */}
          <div className="mt-4 flex justify-center">
            <DocsLink href="/docs/features/tire-hotel" variant="hint" />
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {warehouses.map((warehouse) => (
            <AppCard
              key={warehouse.id}
              icon={Building2}
              title={
                <span className="flex min-w-0 items-center gap-2">
                  <span className="truncate">{warehouse.name}</span>
                  {warehouse.isDefault && (
                    <Badge variant="secondary" className="text-[10px]">
                      {t('storage.default')}
                    </Badge>
                  )}
                </span>
              }
              description={warehouse.address ?? undefined}
              // Beside the name there is no room for these on a phone; they go
              // under it there.
              action={<div className="hidden sm:block">{warehouseActions(warehouse)}</div>}
              contentClassName="space-y-4"
            >
              <div className="sm:hidden">{warehouseActions(warehouse)}</div>
              <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                <CapacityBar
                  used={warehouse.summary.used}
                  capacity={warehouse.summary.capacity}
                  free={warehouse.summary.free}
                />
                <p className="text-xs text-muted-foreground tabular-nums">
                  {t('storage.locationSummary', {
                    occupied: warehouse.summary.occupiedLocationCount,
                    total: warehouse.summary.locationCount,
                  })}
                </p>
              </div>

              {warehouse.locations.length === 0 ? (
                <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                  {t('storage.noLocations')}
                </div>
              ) : (
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                  {warehouse.locations.map((location) => (
                    <ContextMenu key={location.id} modal={false}>
                      <ContextMenuTrigger asChild>
                        <div
                          className={cn(
                            'rounded-lg border bg-card p-3 ring-1 ring-inset transition-colors',
                            OCCUPANCY_TOKENS[location.band].ring
                          )}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <span className="min-w-0 self-center break-words font-mono text-sm font-medium">
                              {location.code}
                            </span>
                            <span className="-my-1 -mr-1.5 flex shrink-0 items-center gap-1">
                              <span
                                className={cn(
                                  'text-xs font-medium tabular-nums',
                                  OCCUPANCY_TOKENS[location.band].text
                                )}
                              >
                                {t('capacity.freeShort', { count: location.free })}
                              </span>
                              {/* The same actions as the right click, which a
                                  touch screen does not have and nothing on
                                  this page mentions. */}
                              <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-9 w-9"
                                    aria-label={`${tc('more')}: ${location.code}`}
                                  >
                                    <MoreVertical className="h-4 w-4" />
                                  </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end">
                                  <DropdownMenuItem
                                    onClick={() => editLocation(warehouse, location)}
                                  >
                                    <Pencil className="mr-2 h-4 w-4" />
                                    {t('storage.editLocation')}
                                  </DropdownMenuItem>
                                  <DropdownMenuItem
                                    variant="destructive"
                                    onClick={() => handleDeleteLocation(location)}
                                  >
                                    <Trash2 className="mr-2 h-4 w-4" />
                                    {t('common.delete')}
                                  </DropdownMenuItem>
                                </DropdownMenuContent>
                              </DropdownMenu>
                            </span>
                          </div>
                          <CapacityBar
                            used={location.used}
                            capacity={location.capacity}
                            free={location.free}
                            showLabel={false}
                            size="sm"
                            className="mt-2"
                          />
                          <p className="mt-1.5 text-xs text-muted-foreground tabular-nums">
                            {t('capacity.used', {
                              used: location.used,
                              capacity: location.capacity,
                            })}
                          </p>
                        </div>
                      </ContextMenuTrigger>
                      <ContextMenuContent className="min-w-48">
                        <ContextMenuItem onClick={() => editLocation(warehouse, location)}>
                          <Pencil className="mr-2 h-4 w-4" />
                          {t('storage.editLocation')}
                        </ContextMenuItem>
                        <ContextMenuItem
                          variant="destructive"
                          onClick={() => handleDeleteLocation(location)}
                        >
                          <Trash2 className="mr-2 h-4 w-4" />
                          {t('common.delete')}
                        </ContextMenuItem>
                      </ContextMenuContent>
                    </ContextMenu>
                  ))}
                </div>
              )}
            </AppCard>
          ))}
        </div>
      )}

      <Dialog open={showWarehouse} onOpenChange={setShowWarehouse}>
        <DialogContent className="sm:max-w-md" aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>
              {t(editedWarehouse ? 'storage.editWarehouse' : 'storage.addWarehouse')}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="warehouseName">{t('storage.warehouseName')}</Label>
              <Input
                id="warehouseName"
                value={warehouseName}
                onChange={(e) => setWarehouseName(e.target.value)}
                placeholder={t('storage.warehouseNamePlaceholder')}
                autoFocus
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="warehouseAddress">{t('storage.warehouseAddress')}</Label>
              <Input
                id="warehouseAddress"
                value={warehouseAddress}
                onChange={(e) => setWarehouseAddress(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowWarehouse(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              data-save-shortcut
              onClick={handleSaveWarehouse}
              disabled={savingWarehouse || !warehouseName.trim()}
            >
              {savingWarehouse && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {t(editedWarehouse ? 'common.save' : 'common.create')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {locationDialog && (
        <LocationFormDialog
          open
          onOpenChange={(open) => !open && setLocationDialog(null)}
          warehouseId={locationDialog.warehouseId}
          warehouseName={locationDialog.warehouseName}
          location={locationDialog.location}
          defaultCapacity={defaultCapacity}
          canEditSettings={canEditSettings}
        />
      )}
    </div>
  )
}

function SummaryStat({ label, value, accent }: { label: string; value: number; accent?: boolean }) {
  return (
    <div className="rounded-lg border bg-card p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p
        className={cn(
          'mt-0.5 text-2xl font-semibold tabular-nums',
          accent && 'text-emerald-600 dark:text-emerald-500'
        )}
      >
        {value}
      </p>
    </div>
  )
}
