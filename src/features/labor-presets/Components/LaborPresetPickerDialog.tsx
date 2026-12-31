'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ChevronDown, ChevronRight, Search } from 'lucide-react'
import { presetTotals } from '@/features/labor-presets/Lib/presetTotals'

export interface LaborPresetOption {
  id: string
  name: string
  description: string | null
  items: {
    description: string
    hours: number
    rate: number
    pricingType?: string
    sortOrder: number
  }[]
  parts?: {
    name: string
    partNumber: string | null
    quantity: number
    unit: string | null
    category?: string | null
    unitPrice: number
    /** The linked stock item's cost; 0 or absent for a part with no stock link. */
    unitCost?: number
    /** Purchase tax already in that cost; null when it is not known. */
    costTaxPercent?: number | null
    inventoryPartId: string | null
    sortOrder: number
  }[]
}

interface LaborPresetPickerDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  laborPresets: LaborPresetOption[]
  onSelectPreset: (preset: LaborPresetOption) => void
}

export function LaborPresetPickerDialog({
  open,
  onOpenChange,
  laborPresets,
  onSelectPreset,
}: LaborPresetPickerDialogProps) {
  const t = useTranslations('laborPresets.picker')
  const [search, setSearch] = useState('')
  const [expandedId, setExpandedId] = useState<string | null>(null)

  const filtered = laborPresets.filter((p) => {
    if (!search) return true
    const q = search.toLowerCase()
    return (
      p.name.toLowerCase().includes(q) || (p.description && p.description.toLowerCase().includes(q))
    )
  })

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        onOpenChange(v)
        if (!v) {
          setSearch('')
          setExpandedId(null)
        }
      }}
    >
      <DialogContent className="sm:max-w-2xl" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
        </DialogHeader>
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder={t('search')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
          />
        </div>
        <div className="max-h-[60svh] overflow-y-auto space-y-1 sm:max-h-75">
          {filtered.map((preset) => {
            const { totalHours, totalUnits } = presetTotals(preset.items)
            const isExpanded = expandedId === preset.id
            const hasDetails = preset.items.length > 1 || (preset.parts && preset.parts.length > 0)

            return (
              <div
                key={preset.id}
                className="rounded-md border border-transparent hover:border-border"
              >
                <div
                  role="button"
                  tabIndex={0}
                  className="w-full text-left rounded-md px-2.5 py-2 hover:bg-accent transition-colors flex flex-col justify-between gap-x-4 gap-y-1 cursor-pointer sm:flex-row sm:items-center"
                  onClick={() => {
                    onSelectPreset(preset)
                    onOpenChange(false)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      onSelectPreset(preset)
                      onOpenChange(false)
                    }
                  }}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-sm sm:truncate">{preset.name}</span>
                    </div>
                    {preset.description && (
                      <p className="text-xs text-muted-foreground truncate">{preset.description}</p>
                    )}
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
                    {hasDetails && <span>{t('items', { count: preset.items.length })}</span>}
                    {totalHours > 0 && <span>{t('totalHours', { hours: totalHours })}</span>}
                    {totalUnits > 0 && <span>{t('totalUnits', { units: totalUnits })}</span>}
                    {preset.parts && preset.parts.length > 0 && (
                      <span>{t('totalParts', { count: preset.parts.length })}</span>
                    )}
                    {hasDetails && (
                      <button
                        type="button"
                        aria-label={preset.name}
                        aria-expanded={isExpanded}
                        className="flex items-center justify-center p-1 hover:text-foreground pointer-coarse:-my-2 pointer-coarse:size-9 max-sm:ml-auto"
                        onClick={(e) => {
                          e.stopPropagation()
                          setExpandedId(isExpanded ? null : preset.id)
                        }}
                      >
                        {isExpanded ? (
                          <ChevronDown className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5" />
                        )}
                      </button>
                    )}
                  </div>
                </div>
                {isExpanded && hasDetails && (
                  <div className="px-3 pb-2 space-y-0.5">
                    {preset.items.map((item, i) => (
                      <div
                        key={i}
                        className="flex items-center justify-between text-xs text-muted-foreground py-0.5 pl-2 border-l-2 border-muted"
                      >
                        <span className="truncate">{item.description}</span>
                        <span className="shrink-0 ml-2">
                          {item.pricingType === 'service'
                            ? `${item.hours} unit${item.hours !== 1 ? 's' : ''}`
                            : `${item.hours}h`}
                        </span>
                      </div>
                    ))}
                    {preset.parts && preset.parts.length > 0 && (
                      <>
                        {preset.parts.map((part, i) => (
                          <div
                            key={`part-${i}`}
                            className="flex items-center justify-between text-xs text-muted-foreground py-0.5 pl-2 border-l-2 border-blue-400/50"
                          >
                            <span className="truncate">
                              {part.name}
                              {part.partNumber ? ` (${part.partNumber})` : ''}
                            </span>
                            <span className="shrink-0 ml-2">
                              x{part.quantity}
                              {part.unit ? ` ${part.unit}` : ''}
                            </span>
                          </div>
                        ))}
                      </>
                    )}
                  </div>
                )}
              </div>
            )
          })}
          {filtered.length === 0 && (
            <p className="py-6 text-center text-sm text-muted-foreground">{t('noPackages')}</p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
