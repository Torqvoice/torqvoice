/**
 * What the quote page saves about its vehicle: a typed one, a saved one, or
 * neither, and what happens when the boxes are half filled in.
 */
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const toastError = vi.fn()
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => '/quotes/quote-1',
}))
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), info: vi.fn(), error: (m: string) => toastError(m) },
}))
vi.mock('@/components/glass-modal', () => ({ useGlassModal: () => ({ open: vi.fn() }) }))
vi.mock('@/components/confirm-dialog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/confirm-dialog')>()),
  useConfirm: () => vi.fn(async () => true),
}))
const updateQuote = vi.fn()
vi.mock('@/features/quotes/Actions/quoteActions', () => ({
  updateQuote: (input: unknown) => updateQuote(input),
  deleteQuote: vi.fn(),
  convertQuoteToServiceRecord: vi.fn(),
  addQuoteToServiceRecord: vi.fn(),
  createQuote: vi.fn(),
  getQuoteConversionConflicts: vi.fn(async () => ({ success: true, data: [] })),
  getWorkOrdersForQuoteConversion: vi.fn(async () => ({ success: true, data: [] })),
  updateQuoteStatus: vi.fn(),
}))
vi.mock('@/features/quotes/Actions/quoteResponseActions', () => ({
  acknowledgeQuoteResponse: vi.fn(),
}))

import { useQuoteFormState } from '@/features/quotes/Components/useQuoteFormState'

const typedColumns = {
  typedVehicleYear: 2017,
  typedVehicleMake: 'Ford',
  typedVehicleModel: 'Focus',
  typedVehiclePlate: 'ZZ17 FCS',
  typedVehicleVin: null,
}
const focus = { year: 2017, make: 'Ford', model: 'Focus', licensePlate: 'ZZ17 FCS', vin: null }
const golf = {
  id: 'v-golf',
  make: 'Volkswagen',
  model: 'Golf',
  year: 2018,
  licensePlate: null,
  mileage: 0,
  vin: null,
}

function quotePage(over: Record<string, unknown> = {}) {
  const hook = renderHook(() =>
    useQuoteFormState({
      quote: {
        id: 'quote-1',
        status: 'draft',
        customer: null,
        vehicle: null,
        partItems: [],
        laborItems: [],
        taxRate: 0,
        taxInclusive: false,
        discountType: 'none',
        discountValue: 0,
        description: '',
        notes: '',
        validUntil: null,
        ...over,
      } as never,
      currencyCode: 'GBP',
      defaultTaxRate: 0,
      taxEnabled: true,
      defaultLaborRate: 0,
      t: (key: string) => key,
    })
  )
  const form = document.createElement('form')
  form.innerHTML = '<input name="title" value="ZZ Brakes" />'
  form.requestSubmit = () => {
    void hook.result.current.handleSubmit({
      preventDefault: () => undefined,
      currentTarget: form,
    } as unknown as React.FormEvent<HTMLFormElement>)
  }
  document.body.appendChild(form)
  ;(hook.result.current.formRef as { current: HTMLFormElement | null }).current = form
  const save = async () => {
    let saved = false
    await act(async () => {
      saved = await hook.result.current.saveNow()
    })
    return saved
  }
  return { hook, save, typed: () => hook.result.current.typed }
}

const sent = () => updateQuote.mock.calls.at(-1)?.[0]

beforeEach(() => {
  toastError.mockClear()
  updateQuote.mockReset().mockResolvedValue({ success: true, data: {} })
})
afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
})

describe('the quote page', () => {
  it('opens on the typed vehicle and saves it as it is', async () => {
    const { save, typed } = quotePage(typedColumns)
    expect(typed().vehicle).toEqual(focus)
    expect(typed().editing).toBe(false)
    expect(await save()).toBe(true)
    expect(sent()).toMatchObject({ vehicleId: '', typedVehicle: focus })
  })

  it('puts what was searched for in place of the saved vehicle, and gives it back', async () => {
    const { hook, save, typed } = quotePage({ vehicle: golf })
    act(() => typed().start('2017 Ford Focus'))
    expect(typed().editing).toBe(true)
    expect(hook.result.current.hasUnsavedChanges).toBe(true)
    await save()
    expect(sent()).toMatchObject({
      vehicleId: '',
      typedVehicle: { year: 2017, make: 'Ford', model: 'Focus' },
    })
    act(() => typed().chooseSaved())
    await save()
    expect(sent()).toMatchObject({ vehicleId: 'v-golf', typedVehicle: null })
  })

  it('is not an unsaved change until something is in the boxes', () => {
    const { hook, typed } = quotePage()
    act(() => typed().start(''))
    expect(hook.result.current.hasUnsavedChanges).toBe(false)
    act(() => typed().change({ ...typed().draft!, make: 'Ford' }))
    expect(hook.result.current.hasUnsavedChanges).toBe(true)
  })

  it('saves the rest of the quote around half-filled boxes, and says what they need', async () => {
    const { hook, save, typed } = quotePage(typedColumns)
    act(() => typed().change({ ...typed().draft!, make: '', model: '' }))
    expect(await save()).toBe(false)
    // Everything but the vehicle went, and the stored one stays.
    expect(updateQuote).toHaveBeenCalledTimes(1)
    expect(sent()).not.toHaveProperty('vehicleId')
    expect(sent()).not.toHaveProperty('typedVehicle')
    expect(toastError).toHaveBeenCalledWith('Enter a make or a model.')
    expect(typed().editing).toBe(true)
    expect(typed().errors.make).toBe('Enter a make or a model.')
    expect(hook.result.current.hasUnsavedChanges).toBe(true)
  })

  it('keeps the saved vehicle while empty boxes are open, whatever else is saved', async () => {
    const { save, typed } = quotePage({ vehicle: golf })
    act(() => typed().start(''))
    expect(await save()).toBe(true)
    expect(sent()).not.toHaveProperty('vehicleId')
    expect(sent()).not.toHaveProperty('typedVehicle')
  })

  it('keeps the typed vehicle while the list is looked through, whatever else is saved', async () => {
    const { hook, save, typed } = quotePage(typedColumns)
    act(() => typed().edit())
    act(() => typed().chooseSaved())
    act(() => hook.result.current.setDescription('ZZ changed'))
    expect(await save()).toBe(true)
    expect(sent().description).toBe('ZZ changed')
    expect(sent()).not.toHaveProperty('vehicleId')
    expect(sent()).not.toHaveProperty('typedVehicle')
  })

  it('an autosave of half-filled boxes keeps the stored vehicle without a word', async () => {
    vi.useFakeTimers()
    const { typed } = quotePage({ vehicle: golf })
    act(() => typed().start(''))
    act(() => typed().change({ ...typed().draft!, licensePlate: 'ZZ1' }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5500)
    })
    vi.useRealTimers()
    expect(updateQuote).toHaveBeenCalledTimes(1)
    expect(sent()).not.toHaveProperty('vehicleId')
    expect(toastError).not.toHaveBeenCalled()
  })

  it('goes to the list without saving anything, or letting one be picked by itself', () => {
    const { hook, typed } = quotePage(typedColumns)
    act(() => typed().edit())
    act(() => typed().chooseSaved())
    expect(hook.result.current.hasUnsavedChanges).toBe(false)
    expect(typed().hadTyped).toBe(true)
    // And what was typed is there again.
    act(() => typed().start(''))
    expect(typed().vehicle).toEqual(focus)
  })

  it('cleared, saves neither', async () => {
    const { save, typed } = quotePage(typedColumns)
    act(() => typed().clear())
    await save()
    expect(sent()).toMatchObject({ vehicleId: '', typedVehicle: null })
  })

  it('a quote with a saved vehicle says it has no typed one', async () => {
    const { save } = quotePage({ vehicle: golf })
    await save()
    expect(sent()).toMatchObject({ vehicleId: 'v-golf', typedVehicle: null })
  })
})
