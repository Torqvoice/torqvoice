/**
 * A vehicle that is only on a quote: what is read out of a search, what the
 * server accepts, and how it is shown where a saved one would be.
 */
import { describe, expect, it } from 'vitest'
import { buildQuotePrintSpec } from '@/features/invoice-designer/Pdf/buildQuotePrint'
import {
  assertOneVehicle,
  missingToSave,
  quoteInspectionId,
  typedVehicleAsSaved,
  typedVehicleColumns,
  typedVehicleLabel,
  typedVehicleOf,
  vehicleFromSearch,
} from '@/features/quotes/Lib/typedVehicle'
import { typedVehicleSchema } from '@/features/quotes/Schema/typedVehicleSchema'

const nothing = { year: null, make: null, model: null, licensePlate: null, vin: null }
const focus = { year: 2017, make: 'Ford', model: 'Focus', licensePlate: 'ZZ17 FCS', vin: null }

describe('what was typed into the vehicle search', () => {
  it.each([
    ['2017 Ford Focus', { year: 2017, make: 'Ford', model: 'Focus' }],
    ['Ford Focus ST Line', { make: 'Ford', model: 'Focus ST Line' }],
    ['ford', { make: 'ford' }],
    ['1998', { year: 1998 }],
    ['2017 Land Rover Defender', { year: 2017, make: 'Land Rover', model: 'Defender' }],
    // A make in front says it is not a plate, digits or not.
    ['Audi A4', { make: 'Audi', model: 'A4' }],
    ['BMW 320d', { make: 'BMW', model: '320d' }],
    ['VW Golf 7', { make: 'VW', model: 'Golf 7' }],
    ['zz17 fcs', { licensePlate: 'ZZ17 FCS' }],
    ['EK 12345', { licensePlate: 'EK 12345' }],
    ['AB-123-C', { licensePlate: 'AB-123-C' }],
    ['wvwzzz1jz3w386752', { vin: 'WVWZZZ1JZ3W386752' }],
    ['  ', {}],
    // No such model year, so not a year.
    ['2099 Ford', { licensePlate: '2099 FORD' }],
  ])('reads %s', (search, expected) => {
    expect(vehicleFromSearch(search)).toEqual({ ...nothing, ...expected })
  })
})

describe('what the server accepts', () => {
  it('needs a make or a model, and nothing else', () => {
    expect(typedVehicleSchema.safeParse({ make: ' Ford ' }).data).toEqual({
      ...nothing,
      make: 'Ford',
    })
    expect(typedVehicleSchema.safeParse({ model: 'Focus' }).success).toBe(true)
    expect(typedVehicleSchema.safeParse({ licensePlate: 'ZZ17 FCS', make: ' ' }).success).toBe(
      false
    )
  })

  it('holds the year to the vehicle form’s rule, and lets it be empty', () => {
    expect(typedVehicleSchema.safeParse({ make: 'Ford', year: '' }).data?.year).toBeNull()
    expect(typedVehicleSchema.safeParse({ make: 'Ford', year: '2017' }).data?.year).toBe(2017)
    for (const year of ['1899', '2500', '17.5', 'old']) {
      expect(typedVehicleSchema.safeParse({ make: 'Ford', year }).success).toBe(false)
    }
  })

  it('stores the plate as every other plate is stored, and refuses text past the limits', () => {
    expect(
      typedVehicleSchema.safeParse({ make: 'Ford', licensePlate: ' zz17  fcs ' }).data?.licensePlate
    ).toBe('ZZ17 FCS')
    expect(typedVehicleSchema.safeParse({ make: 'F'.repeat(201) }).success).toBe(false)
    expect(typedVehicleSchema.safeParse({ make: 'Ford', vin: 'V'.repeat(51) }).success).toBe(false)
  })

  it('refuses a saved vehicle and a typed one together', () => {
    expect(() => assertOneVehicle({ vehicleId: 'v', typedVehicle: focus })).toThrow()
    expect(() => assertOneVehicle({ vehicleId: '', typedVehicle: focus })).not.toThrow()
    expect(() => assertOneVehicle({ vehicleId: 'v', typedVehicle: null })).not.toThrow()
  })
})

describe('the vehicle a quote shows', () => {
  const quote = { vehicleId: null, vehicle: null, ...typedVehicleColumns(focus) }

  it('is the typed one only while there is no saved one', () => {
    expect(typedVehicleOf(quote)).toEqual(focus)
    expect(typedVehicleOf({ ...quote, vehicleId: 'v-1' })).toBeNull()
    expect(typedVehicleOf({ ...quote, vehicle: { id: 'v-1' } })).toBeNull()
    expect(typedVehicleOf({ vehicle: null, ...typedVehicleColumns(null) })).toBeNull()
  })

  it('is named with whatever is known', () => {
    expect(typedVehicleLabel(focus)).toBe('2017 Ford Focus (ZZ17 FCS)')
    expect(typedVehicleLabel({ ...nothing, model: 'Focus' })).toBe('Focus')
  })

  it('has nothing to do with the inspection of another vehicle', () => {
    expect(quoteInspectionId({ ...quote, inspectionId: 'i-1' })).toBeNull()
    expect(quoteInspectionId({ vehicleId: 'v-1', inspectionId: 'i-1' })).toBe('i-1')
  })

  it('says what is missing before it can be saved', () => {
    expect(missingToSave(focus)).toEqual([])
    expect(missingToSave({ ...nothing, make: 'Ford' })).toEqual(['year', 'model'])
  })

  const sheet = (vehicle: ReturnType<typeof typedVehicleAsSaved>) =>
    JSON.stringify(
      buildQuotePrintSpec({
        data: {
          quoteNumber: 'QT-1002',
          title: 'Front brakes',
          description: null,
          validUntil: null,
          createdAt: new Date('2026-12-01T12:00:00Z'),
          subtotal: 0,
          taxRate: 0,
          taxAmount: 0,
          discountType: null,
          discountValue: 0,
          discountAmount: 0,
          totalAmount: 0,
          partItems: [],
          laborItems: [],
          customer: null,
          vehicle,
        },
        layoutConfig: undefined,
      } as never)
    )

  it('prints on the quote as a saved vehicle prints, and says nothing of being typed', () => {
    const typed = sheet(typedVehicleAsSaved(quote))
    expect(typed).toContain('2017 Ford Focus')
    expect(typed).toContain('Plate: ZZ17 FCS')
    expect(typed).not.toMatch(/quote only|not saved/i)
    const saved = sheet({
      make: 'Ford',
      model: 'Focus',
      year: 2017,
      vin: null,
      licensePlate: 'ZZ17 FCS',
      hsn: null,
      tsn: null,
      fleetNumber: null,
    })
    expect(typed).toBe(saved)
  })

  it('leaves an unknown year out of the printed name', () => {
    const printed = sheet(
      typedVehicleAsSaved({ vehicle: null, ...typedVehicleColumns({ ...nothing, make: 'Ford' }) })
    )
    expect(printed).toContain('"Ford"')
    expect(printed).not.toContain('0 Ford')
  })
})
