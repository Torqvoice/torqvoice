import { MAKES } from '@/features/fault-codes/Lib/makes'
import { plateFromSearch } from '@/features/vehicles/Lib/plate'
import { searchYear } from '@/features/vehicles/Lib/searchYear'
import { VEHICLE_YEAR_MIN, vehicleYearMax } from '@/features/vehicles/Lib/vehicleYear'
import { vehicleName } from '@/lib/vehicle-name'

/**
 * A vehicle typed on one quote, for a price somebody rang about. It is not in
 * the vehicle list: the quote's own columns hold it, and a quote has either a
 * saved vehicle or one of these, never both. Everything that shows a quote's
 * vehicle reads it through here, so a typed one shows everywhere the same way.
 */
export interface TypedVehicle {
  year: number | null
  make: string | null
  model: string | null
  licensePlate: string | null
  vin: string | null
}

/** The columns it is stored in, for a query that selects its fields one by one. */
export const TYPED_VEHICLE_SELECT = {
  typedVehicleYear: true,
  typedVehicleMake: true,
  typedVehicleModel: true,
  typedVehiclePlate: true,
  typedVehicleVin: true,
} as const

export interface TypedVehicleColumns {
  typedVehicleYear: number | null
  typedVehicleMake: string | null
  typedVehicleModel: string | null
  typedVehiclePlate: string | null
  typedVehicleVin: string | null
}

/** The columns holding it, or every one emptied when there is none. */
export function typedVehicleColumns(vehicle: TypedVehicle | null): TypedVehicleColumns {
  return {
    typedVehicleYear: vehicle?.year ?? null,
    typedVehicleMake: vehicle?.make ?? null,
    typedVehicleModel: vehicle?.model ?? null,
    typedVehiclePlate: vehicle?.licensePlate ?? null,
    typedVehicleVin: vehicle?.vin ?? null,
  }
}

type QuoteWithVehicle = Partial<TypedVehicleColumns> & {
  vehicleId?: string | null
  vehicle?: unknown
}

/** What one word of a search matches on a typed vehicle, as it would on a saved one. */
export function typedVehicleMatch(word: string) {
  const has = { contains: word, mode: 'insensitive' as const }
  const year = searchYear(word)
  return [
    { typedVehicleMake: has },
    { typedVehicleModel: has },
    { typedVehiclePlate: has },
    { typedVehicleVin: has },
    ...(year !== null ? [{ typedVehicleYear: year }] : []),
  ]
}

/** A quote names a saved vehicle or a typed one; an input naming both says neither. */
export function assertOneVehicle(input: {
  vehicleId?: string | null
  typedVehicle?: TypedVehicle | null
}): void {
  if (input.vehicleId && input.typedVehicle) {
    throw new Error('Choose a saved vehicle or a vehicle for this quote only, not both')
  }
}

/** The vehicle typed on the quote, or null for a quote with a saved one or none. */
export function typedVehicleOf(quote: QuoteWithVehicle): TypedVehicle | null {
  if (quote.vehicleId || quote.vehicle) return null
  if (!quote.typedVehicleMake && !quote.typedVehicleModel) return null
  return {
    year: quote.typedVehicleYear ?? null,
    make: quote.typedVehicleMake ?? null,
    model: quote.typedVehicleModel ?? null,
    licensePlate: quote.typedVehiclePlate ?? null,
    vin: quote.typedVehicleVin ?? null,
  }
}

/** "2017 Ford Focus (ZZ17 FCS)": what a quote-only vehicle is called in one line. */
export function typedVehicleLabel(vehicle: TypedVehicle): string {
  return `${vehicleName(vehicle)}${vehicle.licensePlate ? ` (${vehicle.licensePlate})` : ''}`
}

/** A typed vehicle where a saved one is read: see typedVehicleAsSaved. */
export interface TypedVehicleAsSaved {
  make: string
  model: string
  year: number
  vin: string | null
  licensePlate: string | null
  hsn: string | null
  tsn: string | null
  fleetNumber: string | null
}

/**
 * The typed vehicle in the shape a saved one has where it is read for a
 * document, a message or the portal: the words that are missing are empty, an
 * unknown year is the 0 the rest of the app already leaves out of a name, and
 * what only a saved vehicle can have (type key, fleet number) is empty.
 */
export function typedVehicleAsSaved(quote: QuoteWithVehicle): TypedVehicleAsSaved | null {
  const typed = typedVehicleOf(quote)
  if (!typed) return null
  return {
    make: typed.make ?? '',
    model: typed.model ?? '',
    year: typed.year ?? 0,
    vin: typed.vin,
    licensePlate: typed.licensePlate,
    hsn: null,
    tsn: null,
    fleetNumber: null,
  }
}

/**
 * The inspection the quote was raised from, unless the quote has since been
 * given a typed vehicle: what the inspection says is about another one.
 */
export function quoteInspectionId(
  quote: QuoteWithVehicle & { inspectionId?: string | null }
): string | null {
  return typedVehicleOf(quote) ? null : (quote.inspectionId ?? null)
}

/** What is still needed before it can be saved as a vehicle. */
export function missingToSave(vehicle: TypedVehicle): ('year' | 'make' | 'model')[] {
  const missing: ('year' | 'make' | 'model')[] = []
  if (!vehicle.year) missing.push('year')
  if (!vehicle.make?.trim()) missing.push('make')
  if (!vehicle.model?.trim()) missing.push('model')
  return missing
}

const makeKey = (word: string) =>
  word
    .normalize('NFD')
    .replace(/[^A-Za-z0-9]/g, '')
    .toLowerCase()

/** Makes by their first word, so "Land Rover" is known from "Land". */
const KNOWN_MAKES = new Set(
  MAKES.flatMap((make) => [make.name, ...(make.aliases ?? [])]).map((name) =>
    makeKey(name.split(/[\s/]+/)[0])
  )
)
/** Makes of two words, which would otherwise be split across make and model. */
const TWO_WORD_MAKES = new Set(
  MAKES.filter((make) => /^\S+ \S+$/.test(make.name)).map((make) => makeKey(make.name))
)

/**
 * The vehicle in what somebody typed into the search: a year in front, then
 * the make, and the rest is the model. Something that reads as a plate is the
 * plate, unless it starts with a make ("Audi A4" has a digit in it too).
 */
export function vehicleFromSearch(search: string): TypedVehicle {
  const empty: TypedVehicle = {
    year: null,
    make: null,
    model: null,
    licensePlate: null,
    vin: null,
  }
  const words = search.trim().split(/\s+/).filter(Boolean)

  let year: number | null = null
  if (words.length > 0 && /^(19|20)\d{2}$/.test(words[0])) {
    const typed = Number(words[0])
    if (typed >= VEHICLE_YEAR_MIN && typed <= vehicleYearMax()) {
      year = typed
      words.shift()
    }
  }
  if (words.length === 0) return { ...empty, year }

  // Seventeen letters and digits are a VIN; nothing else anybody types is.
  if (words.length === 1 && /^[A-HJ-NPR-Z0-9]{17}$/i.test(words[0])) {
    return { ...empty, year, vin: words[0].toUpperCase() }
  }
  if (year === null && !KNOWN_MAKES.has(makeKey(words[0]))) {
    const plate = plateFromSearch(words.join(' '))
    if (plate) return { ...empty, licensePlate: plate }
  }

  const makeWords =
    words.length > 1 && TWO_WORD_MAKES.has(makeKey(`${words[0]}${words[1]}`)) ? 2 : 1
  return {
    ...empty,
    year,
    make: words.slice(0, makeWords).join(' '),
    model: words.slice(makeWords).join(' ') || null,
  }
}
