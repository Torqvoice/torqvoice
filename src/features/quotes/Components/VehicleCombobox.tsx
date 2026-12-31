'use client'

import { useState, useEffect, useRef, useCallback, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Check, ChevronsUpDown, Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { searchVehicles } from '@/features/vehicles/Actions/vehicleActions'
import { vehicleName } from '@/lib/vehicle-name'

export interface VehicleOption {
  id: string
  make: string
  model: string
  year: number
  licensePlate: string | null
  /** Null unless the workshop uses the fleet / unit number. */
  fleetNumber?: string | null
  customerId: string | null
  customer: { id: string; name: string; laborRate?: number | null } | null
}

const PAGE_SIZE = 50

interface VehicleComboboxProps {
  value: string
  onChange: (id: string, vehicle: VehicleOption | null) => void
  initialVehicle?: VehicleOption | null
  placeholder?: string
  /** What the search box says; the placeholder when left out */
  searchPlaceholder?: string
  noneLabel?: string
  /** Off where a vehicle is required, so "none" is not offered */
  allowNone?: boolean
  /** What the list says when nothing matches */
  emptyLabel?: string
  /** What it says before anything is searched for; `emptyLabel` when left out */
  noneYetLabel?: string
  /** Ties the button to its `<Label htmlFor>` */
  id?: string
  /** When set, only this customer's vehicles are offered */
  customerId?: string
  /** A vehicle left out of the list, such as the one something moves away from */
  excludeId?: string
  /**
   * Shown under the list, e.g. a way to add a vehicle; `close` shuts the
   * list, and `search` is what was typed, for a form that starts from it
   */
  footer?: (close: () => void, search: string) => ReactNode
  /** Shown but not changeable here */
  disabled?: boolean
  /**
   * What stands in for a vehicle when there is none in the list to name, such
   * as one that is only on a quote. It counts as an answer: a customer's only
   * vehicle is not picked over it.
   */
  standIn?: string | null
  /** Off where a customer's only vehicle is not to be picked by itself. */
  autoPick?: boolean
}

function formatVehicle(v: VehicleOption) {
  return `${vehicleName(v)}${v.licensePlate ? ` (${v.licensePlate})` : ''}`
}

export function VehicleCombobox({
  value,
  onChange,
  initialVehicle,
  placeholder = 'Select vehicle...',
  searchPlaceholder,
  noneLabel = 'None',
  allowNone = true,
  emptyLabel = 'No vehicles found.',
  noneYetLabel = emptyLabel,
  id,
  customerId,
  excludeId,
  footer,
  disabled = false,
  standIn = null,
  autoPick = true,
}: VehicleComboboxProps) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [options, setOptions] = useState<VehicleOption[]>([])
  const [searching, setSearching] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [hasMore, setHasMore] = useState(true)
  const [selected, setSelected] = useState<VehicleOption | null>(initialVehicle ?? null)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  const loadingMoreRef = useRef(false)
  const valueRef = useRef(value)
  valueRef.current = value
  const autoPickRef = useRef(autoPick && !standIn)
  autoPickRef.current = autoPick && !standIn
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange

  const mapVehicle = (v: VehicleOption) => ({
    id: v.id,
    make: v.make,
    model: v.model,
    year: v.year,
    licensePlate: v.licensePlate,
    fleetNumber: v.fleetNumber ?? null,
    customerId: v.customerId,
    customer: v.customer,
  })

  const loadOptions = useCallback(
    async (query?: string, offset = 0, append = false) => {
      if (offset === 0) setSearching(true)
      else {
        setLoadingMore(true)
        loadingMoreRef.current = true
      }

      const result = await searchVehicles(
        query || undefined,
        PAGE_SIZE,
        offset,
        customerId || undefined
      )

      let mapped: VehicleOption[] = []
      if (result.success && result.data) {
        mapped = result.data.map(mapVehicle)
        if (append) {
          setOptions((prev) => [...prev, ...mapped])
        } else {
          setOptions(mapped)
        }
        setHasMore(result.data.length === PAGE_SIZE)
      }

      setSearching(false)
      setLoadingMore(false)
      loadingMoreRef.current = false
      return mapped
    },
    [customerId]
  )

  // Prefetch on mount and whenever the customer filter changes. When a
  // customer filter is active and they own exactly one vehicle, select it
  // automatically so the user doesn't have to.
  useEffect(() => {
    let cancelled = false
    loadOptions().then((opts) => {
      if (cancelled || !customerId) return
      if (opts.length === 1 && !valueRef.current && autoPickRef.current) {
        setSelected(opts[0])
        onChangeRef.current(opts[0].id, opts[0])
      }
    })
    return () => {
      cancelled = true
    }
  }, [loadOptions, customerId])

  // Debounced search — resets to page 0
  useEffect(() => {
    if (!open) return
    if (debounceRef.current) clearTimeout(debounceRef.current)
    if (!search) {
      loadOptions()
      return
    }
    debounceRef.current = setTimeout(() => {
      loadOptions(search)
    }, 300)
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current)
    }
  }, [search, open, loadOptions])

  useEffect(() => {
    if (initialVehicle) setSelected(initialVehicle)
  }, [initialVehicle])

  // Parent can clear the selection (e.g. customer changed); drop the label too
  useEffect(() => {
    if (!value) setSelected(null)
  }, [value])

  // Infinite scroll
  const handleScroll = useCallback(() => {
    const el = listRef.current
    if (!el || !hasMore || loadingMoreRef.current) return
    const { scrollTop, scrollHeight, clientHeight } = el
    if (scrollHeight - scrollTop - clientHeight < 50) {
      loadOptions(search || undefined, options.length, true)
    }
  }, [hasMore, search, options.length, loadOptions])

  return (
    // modal: the list portals out of any dialog this sits in, and the dialog's
    // scroll lock swallowed wheel events over it, so a list longer than the
    // popover could not be scrolled. As in CustomerCombobox.
    <Popover open={open} onOpenChange={setOpen} modal>
      <PopoverTrigger asChild>
        <Button
          id={id}
          variant="outline"
          role="combobox"
          disabled={disabled}
          className="w-full justify-between font-normal"
        >
          <span className="truncate">
            {selected ? formatVehicle(selected) : standIn || placeholder}
          </span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) min-w-64 p-0">
        <Command shouldFilter={false}>
          <CommandInput
            placeholder={searchPlaceholder ?? placeholder}
            value={search}
            onValueChange={setSearch}
          />
          <CommandList ref={listRef} onScroll={handleScroll}>
            {searching && options.length === 0 && (
              <div className="flex items-center justify-center py-6">
                <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
              </div>
            )}
            <CommandEmpty>{search.trim() ? emptyLabel : noneYetLabel}</CommandEmpty>
            <CommandGroup>
              {/* A search that found nothing says so, rather than offering "none". */}
              {allowNone && !(search.trim() && options.length === 0) && (
                <CommandItem
                  onSelect={() => {
                    onChange('', null)
                    setSelected(null)
                    setOpen(false)
                  }}
                >
                  <Check
                    className={cn('mr-2 h-4 w-4', !value && !standIn ? 'opacity-100' : 'opacity-0')}
                  />
                  {noneLabel}
                </CommandItem>
              )}
              {(excludeId ? options.filter((v) => v.id !== excludeId) : options).map((v) => (
                <CommandItem
                  key={v.id}
                  onSelect={() => {
                    onChange(v.id, v)
                    setSelected(v)
                    setOpen(false)
                  }}
                >
                  <Check
                    className={cn('mr-2 h-4 w-4', value === v.id ? 'opacity-100' : 'opacity-0')}
                  />
                  <div>
                    <p className="text-sm">
                      {vehicleName(v)}
                      {v.licensePlate && (
                        <span className="ml-1.5 text-muted-foreground">· {v.licensePlate}</span>
                      )}
                      {v.fleetNumber && (
                        <span className="ml-1.5 text-muted-foreground">· {v.fleetNumber}</span>
                      )}
                    </p>
                    {v.customer?.name && (
                      <p className="text-xs text-muted-foreground">{v.customer.name}</p>
                    )}
                  </div>
                </CommandItem>
              ))}
            </CommandGroup>
            {loadingMore && (
              <div className="flex items-center justify-center py-2">
                <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
              </div>
            )}
          </CommandList>
          {footer?.(() => setOpen(false), search)}
        </Command>
      </PopoverContent>
    </Popover>
  )
}
