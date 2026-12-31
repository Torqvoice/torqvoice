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
import { searchCustomers } from '@/features/customers/Actions/customerActions'

interface CustomerOption {
  id: string
  name: string
  company: string | null
  /** The hourly rate agreed with them; null follows the workshop's. */
  laborRate?: number | null
}

const PAGE_SIZE = 50

interface CustomerComboboxProps {
  value: string
  onChange: (id: string, customer: CustomerOption | null) => void
  initialCustomer?: CustomerOption | null
  placeholder?: string
  /** What the search box says; the placeholder when left out */
  searchPlaceholder?: string
  noneLabel?: string
  /** Off where a customer is required, so "none" is not offered. */
  allowNone?: boolean
  /** What the list says when nothing matches */
  emptyLabel?: string
  /**
   * Shown under the list, e.g. a way to add a customer; `close` shuts the
   * list, and `search` is what was typed, for a form that starts from it
   */
  footer?: (close: () => void, search: string) => ReactNode
  /** Shown but not changeable here */
  disabled?: boolean
  /** The chosen customer's initials in a circle before the name, as an owner is shown */
  showAvatar?: boolean
  /** Starts with the list open, for a picker shown because it was asked for */
  defaultOpen?: boolean
}

export function CustomerCombobox({
  value,
  onChange,
  initialCustomer,
  placeholder = 'Select customer...',
  searchPlaceholder,
  noneLabel = 'None',
  allowNone = true,
  emptyLabel = 'No customers found.',
  footer,
  disabled = false,
  showAvatar = false,
  defaultOpen = false,
}: CustomerComboboxProps) {
  const [open, setOpen] = useState(defaultOpen)
  const [search, setSearch] = useState('')
  const [options, setOptions] = useState<CustomerOption[]>([])
  const [searching, setSearching] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [hasMore, setHasMore] = useState(true)
  const [selected, setSelected] = useState<CustomerOption | null>(initialCustomer ?? null)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  const loadingMoreRef = useRef(false)

  const loadOptions = useCallback(async (query?: string, offset = 0, append = false) => {
    if (offset === 0) setSearching(true)
    else {
      setLoadingMore(true)
      loadingMoreRef.current = true
    }

    const result = await searchCustomers(query || undefined, PAGE_SIZE, offset)

    if (result.success && result.data) {
      if (append) {
        setOptions((prev) => [...prev, ...result.data!])
      } else {
        setOptions(result.data)
      }
      setHasMore(result.data.length === PAGE_SIZE)
    }

    setSearching(false)
    setLoadingMore(false)
    loadingMoreRef.current = false
  }, [])

  // Prefetch on mount
  useEffect(() => {
    loadOptions()
  }, [loadOptions])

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

  // Keep selected label in sync
  useEffect(() => {
    if (initialCustomer) setSelected(initialCustomer)
  }, [initialCustomer])

  // Parent can clear the selection (e.g. the form was reset); drop the label too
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
    // modal: the content portals out of any dialog this sits in, and a
    // dialog's scroll lock swallows wheel events over everything outside
    // itself — which left the customer list unscrollable. Going modal gives
    // the popover its own lock with its own content whitelisted.
    <Popover open={open} onOpenChange={setOpen} modal>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          disabled={disabled}
          className="w-full justify-between font-normal"
        >
          <span className="flex min-w-0 items-center gap-2">
            {showAvatar && selected && (
              <span
                aria-hidden
                className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-[9.5px] font-semibold text-muted-foreground"
              >
                {initialsOf(selected.name)}
              </span>
            )}
            <span className="truncate">
              {selected
                ? `${selected.name}${selected.company ? ` (${selected.company})` : ''}`
                : placeholder}
            </span>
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
            <CommandEmpty>{emptyLabel}</CommandEmpty>
            <CommandGroup>
              {allowNone && (
                <CommandItem
                  onSelect={() => {
                    onChange('', null)
                    setSelected(null)
                    setOpen(false)
                  }}
                >
                  <Check className={cn('mr-2 h-4 w-4', !value ? 'opacity-100' : 'opacity-0')} />
                  {noneLabel}
                </CommandItem>
              )}
              {options.map((c) => (
                <CommandItem
                  key={c.id}
                  onSelect={() => {
                    onChange(c.id, c)
                    setSelected(c)
                    setOpen(false)
                  }}
                >
                  <Check
                    className={cn('mr-2 h-4 w-4', value === c.id ? 'opacity-100' : 'opacity-0')}
                  />
                  {c.name}
                  {c.company ? ` (${c.company})` : ''}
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

/** The first letters of the first two names, as the vehicle page shows an owner. */
function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('')
}
