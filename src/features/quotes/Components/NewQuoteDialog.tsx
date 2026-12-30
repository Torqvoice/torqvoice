'use client'

import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DocsLink } from '@/components/docs-link'
import { Loader2 } from 'lucide-react'
import { createQuote } from '../Actions/quoteActions'
import { vehicleFromSearch } from '../Lib/typedVehicle'
import {
  draftOf,
  type TypedVehicleDraft,
  type TypedVehicleErrors,
  TypedVehicleFields,
  UseOnThisQuoteOnly,
  useTypedVehicleCheck,
  useTypedVehicleText,
} from './TypedVehicleFields'
import { VehicleCombobox } from './VehicleCombobox'
import { CustomerComboboxWithAdd } from './CustomerComboboxWithAdd'

interface VehicleOption {
  id: string
  make: string
  model: string
  year: number
  licensePlate: string | null
  customerId: string | null
  customer: { id: string; name: string } | null
}

interface CustomerOption {
  id: string
  name: string
  company: string | null
}

export function NewQuoteDialog({
  open,
  onOpenChange,
  defaultVehicle = null,
  defaultCustomer = null,
  defaultValidUntil,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Preselects the vehicle (and its label) when opening, e.g. from a vehicle page */
  defaultVehicle?: VehicleOption | null
  defaultCustomer?: CustomerOption | null
  /** YYYY-MM-DD the quote expires on, e.g. the calendar day it was created from.
   *  Left unset, the quote falls back to the workshop's default validity period. */
  defaultValidUntil?: string
}) {
  const router = useRouter()
  const t = useTranslations('quotes')
  const [title, setTitle] = useState('')
  const text = useTypedVehicleText()
  const checkTyped = useTypedVehicleCheck()
  // The saved vehicle picked. Kept while one is typed instead, so going back
  // to the list finds it again; what is typed is kept the same way.
  const [vehicle, setVehicle] = useState<VehicleOption | null>(defaultVehicle)
  const vehicleId = vehicle?.id ?? ''
  const [typed, setTyped] = useState<TypedVehicleDraft | null>(null)
  const [lastTyped, setLastTyped] = useState<TypedVehicleDraft | null>(null)
  const [typedErrors, setTypedErrors] = useState<TypedVehicleErrors>({})
  const [customerId, setCustomerId] = useState(defaultCustomer?.id ?? '')
  const [creating, setCreating] = useState(false)

  // Re-seed on every open so a previous session's selections don't leak in
  useEffect(() => {
    if (open) {
      setTitle('')
      setVehicle(defaultVehicle)
      setTyped(null)
      setLastTyped(null)
      setTypedErrors({})
      setCustomerId(defaultCustomer?.id ?? '')
    }
  }, [open, defaultVehicle?.id, defaultCustomer?.id])

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!title.trim()) return
    const checked = typed ? checkTyped(typed) : null
    if (checked?.errors) {
      setTypedErrors(checked.errors)
      return
    }
    setCreating(true)

    const result = await createQuote({
      title: title.trim(),
      ...(checked ? { typedVehicle: checked.vehicle } : { vehicleId: vehicleId || undefined }),
      customerId: customerId || undefined,
      // Midday keeps the quote on the day that was picked no matter which side
      // of UTC the workshop sits on
      validUntil: defaultValidUntil ? `${defaultValidUntil}T12:00:00` : undefined,
      status: 'draft',
      subtotal: 0,
      taxRate: 0,
      taxAmount: 0,
      discountValue: 0,
      discountAmount: 0,
      totalAmount: 0,
    })

    if (result.success && result.data) {
      toast.success(t('form.created'))
      onOpenChange(false)
      router.push(`/quotes/${result.data.id}`)
    } else {
      toast.error(result.error || t('form.failedCreate'))
    }
    setCreating(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('form.newQuote')}</DialogTitle>
          <DocsLink href="/docs/features/quotes" variant="hint" className="self-start" />
        </DialogHeader>
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="new-quote-title">{t('details.titleLabel')}</Label>
            <Input
              id="new-quote-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t('details.titlePlaceholder')}
              required
              autoFocus
            />
          </div>

          <div className="space-y-2">
            <Label>{t('details.customer')}</Label>
            <CustomerComboboxWithAdd
              value={customerId}
              initialCustomer={customerId === defaultCustomer?.id ? defaultCustomer : null}
              placeholder={t('details.selectCustomer')}
              noneLabel={t('details.none')}
              onChange={(id) => {
                setCustomerId(id)
                // A vehicle belonging to another customer no longer fits. One
                // that is nobody's yet stays: the work order is the customer's.
                if (id && vehicle?.customerId && vehicle.customerId !== id) setVehicle(null)
              }}
            />
          </div>

          {typed ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                <Label>{text('vehicle')}</Label>
                <button
                  type="button"
                  className="text-xs font-medium underline underline-offset-4 hover:text-muted-foreground"
                  onClick={() => {
                    setLastTyped(typed)
                    setTyped(null)
                  }}
                >
                  {text('chooseSaved')}
                </button>
              </div>
              <div className="space-y-3 rounded-lg border p-3">
                <TypedVehicleFields
                  draft={typed}
                  onChange={(draft) => {
                    setTyped(draft)
                    setTypedErrors({})
                  }}
                  errors={typedErrors}
                  autoFocus
                />
                <p className="text-xs text-muted-foreground">{text('hint')}</p>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <Label>{text('vehicle')}</Label>
              <VehicleCombobox
                value={vehicleId}
                customerId={customerId || undefined}
                initialVehicle={vehicle}
                placeholder={text('selectVehicle')}
                noneLabel={t('details.none')}
                emptyLabel={text('noVehicles')}
                // Going back from a typed vehicle is to choose one, not to have
                // the only one take its place.
                autoPick={!lastTyped}
                onChange={(_id, picked) => {
                  setVehicle(picked)
                  if (picked?.customerId) setCustomerId(picked.customerId)
                }}
                footer={(close, search) => (
                  <UseOnThisQuoteOnly
                    search={search}
                    onClick={() => {
                      close()
                      setTypedErrors({})
                      setTyped(
                        search.trim() || !lastTyped ? draftOf(vehicleFromSearch(search)) : lastTyped
                      )
                    }}
                  />
                )}
              />
            </div>
          )}

          <div className="flex justify-end gap-3 pt-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t('form.cancel')}
            </Button>
            <Button data-save-shortcut type="submit" disabled={creating || !title.trim()}>
              {creating && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {t('form.createQuote')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
