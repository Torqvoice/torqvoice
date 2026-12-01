'use client'

import { useCallback, useId } from 'react'
import { useTranslations } from 'next-intl'
import { AddFromSearch } from '@/components/add-from-search'
import { useFieldErrorText } from '@/components/field-errors'
import { useServiceType } from '@/components/service-type-context'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { fieldErrorsFromZod } from '@/lib/field-errors'
import { cn } from '@/lib/utils'
import type { TypedVehicle } from '../Lib/typedVehicle'
import { typedVehicleSchema } from '../Schema/typedVehicleSchema'

/** The typed vehicle as its boxes hold it. */
export interface TypedVehicleDraft {
  year: string
  make: string
  model: string
  licensePlate: string
  vin: string
}

export type TypedVehicleErrors = Partial<Record<keyof TypedVehicleDraft, string>>

export function draftOf(vehicle: TypedVehicle): TypedVehicleDraft {
  return {
    year: vehicle.year ? String(vehicle.year) : '',
    make: vehicle.make ?? '',
    model: vehicle.model ?? '',
    licensePlate: vehicle.licensePlate ?? '',
    vin: vehicle.vin ?? '',
  }
}

export function isEmptyDraft(draft: TypedVehicleDraft): boolean {
  return Object.values(draft).every((value) => !value.trim())
}

/**
 * The typed vehicle words, for cars or boats. A key with a marine twin is
 * looked up under it in a workshop that works on boats.
 */
export function useTypedVehicleText() {
  const t = useTranslations('quotes.typedVehicle')
  const marine = useServiceType() === 'marine'
  return useCallback(
    (key: string, values?: Record<string, string | number>) => {
      const own = `${key}Marine`
      return t(marine && t.has(own) ? own : key, values)
    },
    [t, marine]
  )
}

/** What the boxes say, checked by the schema the server checks it with. */
export function useTypedVehicleCheck() {
  const text = useTypedVehicleText()
  const errorText = useFieldErrorText()
  return useCallback(
    (
      draft: TypedVehicleDraft
    ): { vehicle: TypedVehicle; errors: null } | { vehicle: null; errors: TypedVehicleErrors } => {
      const parsed = typedVehicleSchema.safeParse(draft)
      if (parsed.success) return { vehicle: parsed.data, errors: null }
      const errors: TypedVehicleErrors = {}
      for (const error of fieldErrorsFromZod(parsed.error)) {
        const field = error.field as keyof TypedVehicleDraft
        // The one rule of its own: a name of some kind.
        errors[field] =
          field === 'make' && error.issue === 'invalid'
            ? text('needsMakeOrModel')
            : errorText(error)
      }
      return { vehicle: null, errors }
    },
    [text, errorText]
  )
}

/** The combobox's last line: go on with a vehicle that is only on this quote. */
export function UseOnThisQuoteOnly({ search, onClick }: { search: string; onClick: () => void }) {
  const text = useTypedVehicleText()
  const typed = search.trim()
  return (
    <AddFromSearch label={typed ? text('useNamed', { typed }) : text('use')} onClick={onClick} />
  )
}

const FIELDS: { name: keyof TypedVehicleDraft; className: string; maxLength: number }[] = [
  { name: 'year', className: '', maxLength: 4 },
  { name: 'make', className: '', maxLength: 200 },
  { name: 'model', className: 'col-span-2 @[15rem]:col-span-1', maxLength: 200 },
  { name: 'licensePlate', className: '', maxLength: 50 },
  { name: 'vin', className: '', maxLength: 50 },
]

/** The boxes for a vehicle that is only on this quote. */
export function TypedVehicleFields({
  draft,
  onChange,
  errors = {},
  autoFocus = false,
  compact = false,
}: {
  draft: TypedVehicleDraft
  onChange: (draft: TypedVehicleDraft) => void
  errors?: TypedVehicleErrors
  /** Puts the cursor in the first box still to fill. */
  autoFocus?: boolean
  /** Smaller labels, as the quote page's side column has them. */
  compact?: boolean
}) {
  const text = useTypedVehicleText()
  const id = useId()

  const field = ({ name, className, maxLength }: (typeof FIELDS)[number]) => {
    const inputId = `${id}-${name}`
    const error = errors[name]
    return (
      <div key={name} className={cn('min-w-0', compact ? 'space-y-1' : 'space-y-2', className)}>
        <Label htmlFor={inputId} className={compact ? 'text-xs' : undefined}>
          {text(name)}
        </Label>
        <Input
          id={inputId}
          value={draft[name]}
          maxLength={maxLength}
          inputMode={name === 'year' ? 'numeric' : undefined}
          placeholder={name === 'vin' ? text('optional') : undefined}
          autoFocus={autoFocus && name === (draft.make ? 'licensePlate' : 'make')}
          autoComplete="off"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${inputId}-error` : undefined}
          onChange={(e) => onChange({ ...draft, [name]: e.target.value })}
        />
        {error && (
          <p id={`${inputId}-error`} className="text-xs text-destructive">
            {error}
          </p>
        )}
      </div>
    )
  }

  return (
    <div className="@container space-y-3">
      <div className="grid grid-cols-[4.5rem_1fr] items-start gap-2 @[15rem]:grid-cols-[4.5rem_1fr_1fr] @sm:grid-cols-[5.25rem_1fr_1fr]">
        {FIELDS.slice(0, 3).map(field)}
      </div>
      <div className="grid grid-cols-1 items-start gap-2 @[15rem]:grid-cols-[1fr_1.5fr]">
        {FIELDS.slice(3).map(field)}
      </div>
    </div>
  )
}
