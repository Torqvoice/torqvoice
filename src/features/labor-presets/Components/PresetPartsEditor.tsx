'use client'

import { DEFAULT_CURRENCY_CODE } from '@/lib/currencies'
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Package, Plus, Search, Trash2 } from 'lucide-react'
import { InventorySearchDialog, type InventoryPartOption } from './InventorySearchDialog'
import {
  PartNameSuggestions,
  type PartSuggestion,
} from '@/features/inventory/Components/PartNameSuggestions'
import { resolvePartPrice } from '@/features/inventory/Lib/partPricing'

export interface PresetPartItem {
  name: string
  partNumber: string
  quantity: number
  /** Unit of measure snapshotted from the picked inventory part. */
  unit: string | null
  category?: string | null
  unitPrice: number
  inventoryPartId: string
}

interface PresetPartsEditorProps {
  parts: PresetPartItem[]
  onPartsChange: (parts: PresetPartItem[]) => void
  inventoryParts?: InventoryPartOption[]
  currencyCode?: string
}

export function PresetPartsEditor({
  parts,
  onPartsChange,
  inventoryParts,
  currencyCode = DEFAULT_CURRENCY_CODE,
}: PresetPartsEditorProps) {
  const t = useTranslations('laborPresets')
  const [pickerOpen, setPickerOpen] = useState(false)
  const labelClass = 'text-xs text-muted-foreground sm:sr-only'

  const updatePart = (index: number, field: keyof PresetPartItem, value: string | number) => {
    const updated = [...parts]
    updated[index] = { ...updated[index], [field]: value }
    onPartsChange(updated)
  }

  const addPart = () => {
    onPartsChange([
      ...parts,
      { name: '', partNumber: '', quantity: 1, unit: null, unitPrice: 0, inventoryPartId: '' },
    ])
  }

  const removePart = (index: number) => {
    onPartsChange(parts.filter((_, i) => i !== index))
  }

  // Same inline typeahead as the work order and quote editors: typing a name
  // that exists in stock surfaces the match, and picking it links the row so
  // applying the preset later books the part out of inventory.
  const applySuggestion = (index: number, picked: PartSuggestion) => {
    const { unitPrice } = resolvePartPrice(picked)
    onPartsChange(
      parts.map((row, j) =>
        j === index
          ? {
              ...row,
              name: picked.name,
              partNumber: picked.partNumber ?? '',
              unit: picked.unit ?? null,
              category: picked.category ?? null,
              unitPrice,
              inventoryPartId: picked.id,
            }
          : row
      )
    )
  }

  const handleInventorySelect = (ip: InventoryPartOption) => {
    const price = ip.sellPrice > 0 ? ip.sellPrice : ip.unitCost
    onPartsChange([
      ...parts,
      {
        name: ip.name,
        partNumber: ip.partNumber || '',
        quantity: 1,
        unit: ip.unit ?? null,
        category: ip.category ?? null,
        unitPrice: price,
        inventoryPartId: ip.id,
      },
    ])
  }

  return (
    <div className="space-y-2">
      <Label className="flex items-center gap-1.5 pt-2">
        <Package className="h-3.5 w-3.5" />
        {t('form.partsTitle')}
      </Label>

      {parts.length > 0 && (
        <>
          <div className="hidden gap-2 text-xs font-medium text-muted-foreground sm:grid sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_5rem_6.5rem_2.25rem]">
            <span>{t('form.partName')}</span>
            <span>{t('form.partNumber')}</span>
            <span>{t('form.partQty')}</span>
            <span>{t('form.partPrice')}</span>
            <span />
          </div>

          {parts.map((part, i) => (
            <div
              key={i}
              className="grid grid-cols-2 items-end gap-2 rounded-lg border p-3 sm:rounded-none sm:border-0 sm:p-0 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_5rem_6.5rem_2.25rem]"
            >
              <div className="relative col-span-2 sm:col-span-1">
                <Input
                  aria-label={t('form.partName')}
                  placeholder={t('form.partName')}
                  value={part.name}
                  onChange={(e) => updatePart(i, 'name', e.target.value)}
                />
                <PartNameSuggestions
                  query={part.name}
                  parts={inventoryParts ?? []}
                  disabled={!!part.inventoryPartId}
                  currencyCode={currencyCode}
                  onSelect={(picked) => applySuggestion(i, picked)}
                />
              </div>
              <Input
                aria-label={t('form.partNumber')}
                placeholder={t('form.partNumber')}
                value={part.partNumber}
                onChange={(e) => updatePart(i, 'partNumber', e.target.value)}
                className="order-1 sm:order-none"
              />
              <div className="order-3 min-w-0 space-y-1 sm:order-none sm:space-y-0">
                <Label htmlFor={`preset-part-qty-${i}`} className={labelClass}>
                  {t('form.partQty')}
                </Label>
                <div className="relative">
                  <Input
                    id={`preset-part-qty-${i}`}
                    type="number"
                    min="0"
                    step="any"
                    value={part.quantity}
                    onChange={(e) => updatePart(i, 'quantity', e.target.value)}
                    className={part.unit ? 'pr-9' : undefined}
                  />
                  {part.unit && (
                    <span className="pointer-events-none absolute right-2 top-1/2 max-w-8 -translate-y-1/2 truncate text-xs text-muted-foreground">
                      {part.unit}
                    </span>
                  )}
                </div>
              </div>
              <div className="order-4 min-w-0 space-y-1 sm:order-none sm:space-y-0">
                <Label htmlFor={`preset-part-price-${i}`} className={labelClass}>
                  {t('form.partPrice')}
                </Label>
                <Input
                  id={`preset-part-price-${i}`}
                  type="number"
                  min="0"
                  step="0.01"
                  value={part.unitPrice}
                  onChange={(e) => updatePart(i, 'unitPrice', e.target.value)}
                />
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="order-2 h-9 w-9 justify-self-end text-muted-foreground hover:text-destructive sm:order-none"
                onClick={() => removePart(i)}
                aria-label={t('actions.delete')}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          ))}
        </>
      )}

      {/* Under the list, where the next part goes, and in words. */}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" className="h-9" onClick={addPart}>
          <Plus className="mr-1 h-3.5 w-3.5" />
          {t('form.addPart')}
        </Button>
        {inventoryParts && inventoryParts.length > 0 && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-9"
            onClick={() => setPickerOpen(true)}
          >
            <Search className="mr-1 h-3.5 w-3.5" />
            {t('form.importFromInventory')}
          </Button>
        )}
      </div>

      {inventoryParts && (
        <InventorySearchDialog
          open={pickerOpen}
          onOpenChange={setPickerOpen}
          inventoryParts={inventoryParts}
          onSelect={handleInventorySelect}
        />
      )}
    </div>
  )
}
