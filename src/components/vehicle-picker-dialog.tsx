'use client'

import { useGuardedPush } from '@/hooks/use-guarded-push'
import { useState, useEffect, useRef, type KeyboardEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { Loader2, Plus, Car, Search, ArrowLeft, UserPlus, ShoppingCart, Ship } from 'lucide-react'
import { searchVehicles } from '@/features/vehicles/Actions/vehicleActions'
import { newCustomerFromSearch } from '@/features/customers/Lib/newCustomerFromSearch'
import { AddFromSearch } from '@/components/add-from-search'
import { VehicleForm } from '@/features/vehicles/Components/VehicleForm'
import { plateFromSearch } from '@/features/vehicles/Lib/plate'
import { usePlateLookupAccess } from '@/components/plate-lookup-context'
import { createDraftCounterSale } from '@/features/vehicles/Actions/createDraftServiceRecord'
import { CustomerCombobox } from '@/features/quotes/Components/CustomerCombobox'
import { createCustomer } from '@/features/customers/Actions/customerActions'
import { toast } from 'sonner'
import { useTranslations } from 'next-intl'
import { handleGated } from '@/components/upgrade-gate'
import { useFieldErrorText } from '@/components/field-errors'
import { useServiceType } from '@/components/service-type-context'
import { vehicleName } from '@/lib/vehicle-name'

interface Vehicle {
  id: string
  make: string
  model: string
  year: number
  licensePlate: string | null
  /** Null unless the workshop uses the fleet / unit number. */
  fleetNumber?: string | null
  customer: { id: string; name: string } | null
}

interface CustomerOption {
  id: string
  name: string
  company: string | null
}

// Enough recent vehicles to pick from at a glance; anything else is a search away.
const PAGE_SIZE = 30

interface VehiclePickerDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title?: string
  redirectQuery?: Record<string, string>
}

export function VehiclePickerDialog({
  open,
  onOpenChange,
  title,
  redirectQuery,
}: VehiclePickerDialogProps) {
  const go = useGuardedPush()
  const t = useTranslations('workOrders.vehiclePicker')
  const tBooking = useTranslations('calendar.appointment')
  const tc = useTranslations('common.buttons')
  const fieldErrorText = useFieldErrorText()
  const isMarine = useServiceType() === 'marine'
  // Every caller's own title speaks of vehicles, so a marine workshop gets the
  // picker's vessel title whatever was passed.
  const displayTitle = isMarine ? t('titleMarine') : title || t('title')

  const [vehicleSearch, setVehicleSearch] = useState('')
  const [pickerStep, setPickerStep] = useState<'select' | 'sale'>('select')
  const { canCreate: canAddVehicle } = usePlateLookupAccess()
  // A vehicle not on file is added in the same form as everywhere else, and
  // its work order opens as soon as it is saved. `null` is closed; the string
  // is the plate the search was for, to start the new vehicle from.
  const [newVehicle, setNewVehicle] = useState<string | null>(null)
  // Kept as the whole customer, not just its id: the combobox remounts when the
  // step changes and needs the customer to show who the record will be saved to.
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerOption | null>(null)
  const selectedCustomerId = selectedCustomer?.id ?? ''
  const [showNewCustomer, setShowNewCustomer] = useState(false)
  const [newCustomerName, setNewCustomerName] = useState('')
  const [newCustomerPhone, setNewCustomerPhone] = useState('')
  const [creating, setCreating] = useState(false)

  // The list is searched on the server: a workshop can have tens of thousands
  // of vehicles, and sending them all to the browser made the picker take
  // seconds to open and to show each typed letter.
  const [filteredVehicles, setFilteredVehicles] = useState<Vehicle[]>([])
  const [vehiclesLoading, setVehiclesLoading] = useState(false)
  const requestRef = useRef(0)

  useEffect(() => {
    if (!open || pickerStep !== 'select') return
    const query = vehicleSearch.trim()
    const request = ++requestRef.current
    setVehiclesLoading(true)
    const timer = setTimeout(
      async () => {
        try {
          const result = await searchVehicles(query || undefined, PAGE_SIZE)
          if (request !== requestRef.current) return
          setFilteredVehicles(result.success && result.data ? result.data : [])
          setActiveIndex(0)
        } catch {
          if (request === requestRef.current) setFilteredVehicles([])
        } finally {
          if (request === requestRef.current) setVehiclesLoading(false)
        }
      },
      query ? 300 : 0
    )
    return () => clearTimeout(timer)
  }, [open, pickerStep, vehicleSearch])

  // The arrow keys walk the list from the search box and Enter picks the highlighted row,
  // so the common case is type, Enter, done, without reaching for the mouse.
  const [activeIndex, setActiveIndex] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>('[data-active="true"]')
      ?.scrollIntoView?.({ block: 'nearest' })
  }, [activeIndex])

  const handleSearchKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (filteredVehicles.length === 0) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIndex((i) => Math.min(i + 1, filteredVehicles.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIndex((i) => Math.max(i - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const active = filteredVehicles[activeIndex]
      if (active) handleSelect(active.id)
    }
  }

  const resetState = () => {
    setPickerStep('select')
    setVehicleSearch('')
    setActiveIndex(0)
    setNewVehicle(null)
    setSelectedCustomer(null)
    setShowNewCustomer(false)
    setNewCustomerName('')
    setNewCustomerPhone('')
    setCreating(false)
  }

  const handleCreateSale = async () => {
    if (showNewCustomer && !newCustomerName.trim()) {
      toast.error(t('customerNameRequired'))
      return
    }
    if (!showNewCustomer && !selectedCustomerId) return

    setCreating(true)
    try {
      let customerId = selectedCustomerId

      if (showNewCustomer && newCustomerName.trim()) {
        const customerResult = await createCustomer({
          name: newCustomerName.trim(),
          phone: newCustomerPhone.trim() || undefined,
        })
        if (!customerResult.success || !customerResult.data) {
          if (!handleGated(customerResult)) {
            // A phone number that is not one, said in the person's words.
            const refused = customerResult.fieldErrors?.[0]
            toast.error(
              refused ? fieldErrorText(refused) : customerResult.error || t('failedCreateCustomer')
            )
          }
          setCreating(false)
          return
        }
        customerId = customerResult.data.id
      }

      const result = await createDraftCounterSale(customerId)
      if (!result.success || !result.data) {
        toast.error(result.error || t('somethingWentWrong'))
        setCreating(false)
        return
      }

      onOpenChange(false)
      resetState()
      go(`/sales/${result.data.id}`)
    } catch {
      toast.error(t('somethingWentWrong'))
      setCreating(false)
    }
  }

  const handleSelect = (vehicleId: string) => {
    onOpenChange(false)
    resetState()
    const qs = redirectQuery ? '?' + new URLSearchParams(redirectQuery).toString() : ''
    go(`/vehicles/${vehicleId}/service/new${qs}`)
  }

  const handleOpenChange = (nextOpen: boolean) => {
    onOpenChange(nextOpen)
    if (!nextOpen) resetState()
  }

  return (
    <>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent className="max-w-md" aria-describedby={undefined}>
          {pickerStep === 'select' ? (
            <>
              <DialogHeader>
                <DialogTitle>{displayTitle}</DialogTitle>
                {/* The search box is pinned above the list, so it never moves under the cursor */}
                <div className="relative mt-1">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    placeholder={isMarine ? t('searchPlaceholderMarine') : t('searchPlaceholder')}
                    value={vehicleSearch}
                    onChange={(e) => setVehicleSearch(e.target.value)}
                    onKeyDown={handleSearchKeyDown}
                    className="pl-9"
                    autoFocus
                  />
                  {/* A search in flight runs a thin bar under the box; the old rows stay in place */}
                  {vehiclesLoading && filteredVehicles.length > 0 && (
                    <span className="search-progress" aria-hidden="true" />
                  )}
                </div>
              </DialogHeader>
              {/* One fixed height whatever the list holds, so the dialog never resizes or
                re-centres while results, a spinner and the empty message take turns */}
              <DialogBody ref={listRef} className="h-80 p-2">
                {vehiclesLoading && filteredVehicles.length === 0 ? (
                  <div className="flex h-full items-center justify-center">
                    <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
                  </div>
                ) : filteredVehicles.length === 0 ? (
                  <div className="flex h-full items-center justify-center px-6 text-center">
                    <p className="text-sm text-muted-foreground">
                      {!vehicleSearch.trim()
                        ? isMarine
                          ? t('emptyMarine')
                          : t('empty')
                        : isMarine
                          ? t('emptySearchMarine')
                          : t('emptySearch')}
                    </p>
                  </div>
                ) : (
                  <div
                    className={cn(
                      'space-y-0.5 transition-opacity',
                      vehiclesLoading && 'opacity-60'
                    )}
                  >
                    {filteredVehicles.map((v, index) => (
                      <button
                        key={v.id}
                        type="button"
                        data-active={index === activeIndex}
                        className="flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-left transition-colors data-[active=true]:bg-muted"
                        onMouseMove={() => setActiveIndex(index)}
                        onClick={() => handleSelect(v.id)}
                      >
                        {isMarine ? (
                          <Ship className="h-4 w-4 shrink-0 text-muted-foreground" />
                        ) : (
                          <Car className="h-4 w-4 shrink-0 text-muted-foreground" />
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium">{vehicleName(v)}</p>
                          <p className="truncate text-xs text-muted-foreground">
                            {[v.licensePlate, v.fleetNumber, v.customer?.name]
                              .filter(Boolean)
                              .join(' · ') || (isMarine ? t('noPlateMarine') : t('noPlate'))}
                          </p>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </DialogBody>
              <DialogFooter className="flex-row">
                {canAddVehicle && (
                  <Button
                    variant="ghost"
                    className="flex-1"
                    onClick={() => setNewVehicle(plateFromSearch(vehicleSearch))}
                  >
                    <Plus className="h-4 w-4 mr-1" />
                    {isMarine ? t('addNewVehicleMarine') : t('addNewVehicle')}
                  </Button>
                )}
                <Button variant="ghost" className="flex-1" onClick={() => setPickerStep('sale')}>
                  <ShoppingCart className="h-4 w-4 mr-1" />
                  {t('partsSale')}
                </Button>
              </DialogFooter>
            </>
          ) : (
            <>
              <DialogHeader>
                <div className="flex items-center gap-2">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7 shrink-0"
                    onClick={() => setPickerStep('select')}
                  >
                    <ArrowLeft className="h-4 w-4" />
                  </Button>
                  <DialogTitle>{t('partsSale')}</DialogTitle>
                </div>
              </DialogHeader>
              <div className="space-y-4">
                <p className="text-sm text-muted-foreground">
                  {isMarine ? t('partsSaleDescriptionMarine') : t('partsSaleDescription')}
                </p>
                <div className="space-y-1.5">
                  <Label>{t('customer')}</Label>
                  {!showNewCustomer ? (
                    <>
                      <CustomerCombobox
                        value={selectedCustomerId}
                        placeholder={t('selectCustomer')}
                        // A sale has no car to say whose it is, so it always has a customer.
                        allowNone={false}
                        emptyLabel={tBooking('noCustomers')}
                        initialCustomer={selectedCustomer}
                        onChange={(_id, customer) => setSelectedCustomer(customer)}
                        footer={(close, search) =>
                          search.trim() ? (
                            <AddFromSearch
                              label={tBooking('newCustomerNamed', { name: search.trim() })}
                              onClick={() => {
                                close()
                                const typed = newCustomerFromSearch(search)
                                setSelectedCustomer(null)
                                setNewCustomerName(typed && 'name' in typed ? typed.name : '')
                                setNewCustomerPhone(typed && 'phone' in typed ? typed.phone : '')
                                setShowNewCustomer(true)
                              }}
                            />
                          ) : null
                        }
                      />
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-8 px-2 text-xs text-muted-foreground"
                        onClick={() => {
                          setShowNewCustomer(true)
                          setSelectedCustomer(null)
                        }}
                      >
                        <UserPlus className="h-3.5 w-3.5 mr-1" />
                        {t('createNewCustomer')}
                      </Button>
                    </>
                  ) : (
                    <div className="space-y-3 rounded-md border p-3">
                      <div className="flex items-center justify-between">
                        <p className="text-sm font-medium">{t('newCustomer')}</p>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 text-xs"
                          onClick={() => {
                            setShowNewCustomer(false)
                            setNewCustomerName('')
                            setNewCustomerPhone('')
                          }}
                        >
                          {tc('cancel')}
                        </Button>
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div className="space-y-1.5">
                          <Label htmlFor="sale-customer-name">{t('customerName')}</Label>
                          <Input
                            id="sale-customer-name"
                            placeholder={t('customerNamePlaceholder')}
                            value={newCustomerName}
                            onChange={(e) => setNewCustomerName(e.target.value)}
                          />
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor="sale-customer-phone">{t('phone')}</Label>
                          <Input
                            id="sale-customer-phone"
                            placeholder={t('phonePlaceholder')}
                            value={newCustomerPhone}
                            onChange={(e) => setNewCustomerPhone(e.target.value)}
                          />
                        </div>
                      </div>
                    </div>
                  )}
                </div>
                <Button
                  className="w-full"
                  disabled={
                    creating || (showNewCustomer ? !newCustomerName.trim() : !selectedCustomerId)
                  }
                  onClick={handleCreateSale}
                >
                  {creating ? (
                    <>
                      <Loader2 className="h-4 w-4 mr-1 animate-spin" />
                      {t('creating')}
                    </>
                  ) : (
                    t('createSale')
                  )}
                </Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
      {/* Beside the picker, not inside it: the same form the vehicles page
          opens, with the plate lookup and the full customer form in it. */}
      <VehicleForm
        open={newVehicle !== null}
        onOpenChange={(next) => {
          if (!next) setNewVehicle(null)
        }}
        initialPlate={newVehicle ?? ''}
        onCreated={(created) => handleSelect(created.id)}
      />
    </>
  )
}
