'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowDown, ArrowUp, Loader2, Plus, Trash2 } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'
import { ReadOnlyWrapper } from '@/app/(authenticated)/settings/read-only-guard'
import { useUnsavedSettings } from '@/app/(authenticated)/settings/unsaved-settings'
import { AppCard } from '@/components/app-card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { saveVehicleCategories } from '../Actions/saveVehicleCategories'
import { VEHICLE_CATEGORIES } from '../Lib/conditions'
import {
  cleanVehicleCategories,
  VEHICLE_CATEGORIES_LIMIT,
  VEHICLE_CATEGORY_MAX,
} from '../Lib/vehicleCategories'

interface Row {
  id: number
  name: string
}

let rowCounter = 0
const toRow = (name: string): Row => ({ id: ++rowCounter, name })

/**
 * The workshop's own vehicle categories, one line each in the order they are
 * offered on an inspection. With none of its own a workshop picks from the
 * EU's, which the empty card says.
 */
export function VehicleCategoryList({ categories }: { categories: string[] }) {
  const t = useTranslations('settings.vehicleCategories')
  const router = useRouter()
  const [rows, setRows] = useState<Row[]>(() => categories.map(toRow))
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(categories)

  const names = cleanVehicleCategories(rows.map((row) => row.name))
  const dirty = JSON.stringify(names) !== JSON.stringify(saved)
  const markSaved = useUnsavedSettings(names, saving)

  const move = (index: number, by: -1 | 1) =>
    setRows((prev) => {
      const next = [...prev]
      ;[next[index], next[index + by]] = [next[index + by], next[index]]
      return next
    })

  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!dirty || saving) return
    setSaving(true)
    // An action that cannot reach the server throws instead of answering.
    const result = await saveVehicleCategories(names).catch(() => null)
    setSaving(false)
    if (!result?.success) {
      toast.error(result?.error || t('saveFailed'))
      return
    }
    setSaved(names)
    setRows(names.map(toRow))
    markSaved()
    toast.success(t('saved'))
    router.refresh()
  }

  return (
    <ReadOnlyWrapper>
      <div id="inspection-categories" className="scroll-mt-20">
        <AppCard title={t('title')} description={t('description')}>
          <form onSubmit={save} className="space-y-3">
            {rows.length === 0 ? (
              <p className="text-muted-foreground text-sm">
                {t('usingEu', { codes: VEHICLE_CATEGORIES.join(', ') })}
              </p>
            ) : (
              <>
                <ul className="max-w-xl space-y-2">
                  {rows.map((row, index) => (
                    <li key={row.id} className="flex items-center gap-1">
                      <Input
                        value={row.name}
                        onChange={(e) =>
                          setRows((prev) =>
                            prev.map((r) => (r.id === row.id ? { ...r, name: e.target.value } : r))
                          )
                        }
                        maxLength={VEHICLE_CATEGORY_MAX}
                        placeholder={t('placeholder')}
                        aria-label={t('rowLabel', { number: index + 1 })}
                        // A line just added is the one about to be typed in.
                        autoFocus={row.name === ''}
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={t('moveUp')}
                        title={t('moveUp')}
                        disabled={index === 0}
                        onClick={() => move(index, -1)}
                      >
                        <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={t('moveDown')}
                        title={t('moveDown')}
                        disabled={index === rows.length - 1}
                        onClick={() => move(index, 1)}
                      >
                        <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="text-muted-foreground hover:text-destructive"
                        aria-label={t('remove')}
                        title={t('remove')}
                        onClick={() => setRows((prev) => prev.filter((r) => r.id !== row.id))}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    </li>
                  ))}
                </ul>
                <p className="text-muted-foreground text-xs">{t('usingOwn')}</p>
              </>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={rows.length >= VEHICLE_CATEGORIES_LIMIT}
                onClick={() => setRows((prev) => [...prev, toRow('')])}
              >
                <Plus className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                {t('add')}
              </Button>
              {dirty && (
                <Button type="submit" size="sm" disabled={saving}>
                  {saving && (
                    <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  )}
                  {t('save')}
                </Button>
              )}
            </div>
          </form>
        </AppCard>
      </div>
    </ReadOnlyWrapper>
  )
}
