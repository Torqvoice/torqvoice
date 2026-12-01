'use client'

import { useMemo, useRef, useState } from 'react'
import { typedVehicleSchema } from '../Schema/typedVehicleSchema'
import {
  type TypedVehicle,
  type TypedVehicleColumns,
  typedVehicleOf,
  vehicleFromSearch,
} from '../Lib/typedVehicle'
import {
  draftOf,
  isEmptyDraft,
  type TypedVehicleDraft,
  type TypedVehicleErrors,
} from './TypedVehicleFields'

/**
 * The quote page's vehicle for this quote only: its boxes, whether they are
 * open, and the way back to a saved vehicle. A quote has one or the other, so
 * starting one takes the saved vehicle off, and going back puts it on again.
 */
export function useTypedVehicleState<V>({
  quote,
  vehicleId,
  setVehicleId,
  selectedVehicle,
  setSelectedVehicle,
  markDirty,
}: {
  quote: Partial<TypedVehicleColumns> & { vehicle: unknown }
  vehicleId: string
  setVehicleId: (id: string) => void
  selectedVehicle: V | null
  setSelectedVehicle: (vehicle: V | null) => void
  markDirty: () => void
}) {
  const [draft, setDraft] = useState<TypedVehicleDraft | null>(() => {
    const typed = typedVehicleOf(quote)
    return typed ? draftOf(typed) : null
  })
  const [editing, setEditing] = useState(false)
  const [errors, setErrors] = useState<TypedVehicleErrors>({})
  // What was there before, for changing one's mind in either direction.
  const lastSaved = useRef<{ id: string; vehicle: V | null } | null>(null)
  const lastDraft = useRef<TypedVehicleDraft | null>(null)
  // Once there was a typed one, a saved one is only ever picked by hand.
  const [hadTyped, setHadTyped] = useState(() => typedVehicleOf(quote) !== null)

  /** What the boxes say, when that is a vehicle the quote can have. */
  const vehicle = useMemo((): TypedVehicle | null => {
    if (!draft) return null
    const parsed = typedVehicleSchema.safeParse(draft)
    return parsed.success ? parsed.data : null
  }, [draft])

  /** Opens the boxes on what was searched for, in place of any saved vehicle. */
  const start = (search: string) => {
    const searched = search.trim()
    const next =
      draft && !searched
        ? draft
        : !searched && lastDraft.current
          ? lastDraft.current
          : draftOf(vehicleFromSearch(searched))
    if (vehicleId) lastSaved.current = { id: vehicleId, vehicle: selectedVehicle }
    setVehicleId('')
    setSelectedVehicle(null)
    setDraft(next)
    setErrors({})
    setEditing(true)
    setHadTyped(true)
    // Boxes opened with nothing in them are not a change to save yet.
    if (typedVehicleSchema.safeParse(next).success) markDirty()
  }

  const change = (next: TypedVehicleDraft) => {
    setDraft(next)
    setErrors({})
    markDirty()
  }

  const done = () => {
    setErrors({})
    setEditing(false)
  }

  /** Takes it off the quote; the caller says what happens next. */
  const clear = () => {
    lastDraft.current = null
    lastSaved.current = null
    setDraft(null)
    setErrors({})
    setEditing(false)
  }

  /** Back to the list, with the vehicle that was picked before, if one was. */
  const chooseSaved = () => {
    const had = draft && !isEmptyDraft(draft) ? draft : null
    const back = lastSaved.current
    clear()
    lastDraft.current = had
    if (back) {
      setVehicleId(back.id)
      setSelectedVehicle(back.vehicle)
    }
    // With none to go back to, nothing is saved until one is picked: the typed
    // vehicle stays on the quote for whoever only looked.
    if (back) markDirty()
  }

  const showErrors = (found: TypedVehicleErrors) => {
    setErrors(found)
    setEditing(true)
  }

  return {
    draft,
    vehicle,
    editing,
    errors,
    hadTyped,
    start,
    change,
    edit: () => setEditing(true),
    done,
    clear,
    chooseSaved,
    showErrors,
  }
}
