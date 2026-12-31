/**
 * A vehicle for this quote only, as the person on the phone meets it: the
 * last line of the vehicle list, the boxes it opens, and the conversion that
 * asks which saved vehicle the work order is for.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// biome-ignore lint/suspicious/noEmptyBlockStatements: a stub that measures nothing
const noop = () => {}
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe = noop
    unobserve = noop
    disconnect = noop
  }
)
Element.prototype.scrollIntoView = noop

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  toastError: vi.fn(),
  createQuote: vi.fn(),
  updateQuote: vi.fn(),
  searchVehicles: vi.fn(),
  searchCustomers: vi.fn(),
  findSavedVehicle: vi.fn(),
  convert: vi.fn(),
  targets: vi.fn(),
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: mocks.push }),
  usePathname: () => '/quotes/q-1',
}))
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), info: vi.fn(), error: mocks.toastError },
}))
vi.mock('@/features/quotes/Actions/quoteActions', () => ({
  createQuote: mocks.createQuote,
  updateQuote: mocks.updateQuote,
  deleteQuote: vi.fn(),
  updateQuoteStatus: vi.fn(),
  convertQuoteToServiceRecord: vi.fn(),
  addQuoteToServiceRecord: vi.fn(),
  getWorkOrdersForQuoteConversion: mocks.targets,
  getQuoteConversionConflicts: vi.fn(async () => ({ success: true, data: [] })),
}))
vi.mock('@/features/vehicles/Actions/vehicleActions', () => ({
  searchVehicles: mocks.searchVehicles,
}))
vi.mock('@/features/customers/Actions/customerActions', () => ({
  searchCustomers: mocks.searchCustomers,
}))
vi.mock('@/features/quotes/Actions/findSavedVehicle', () => ({
  findSavedVehicle: mocks.findSavedVehicle,
}))
vi.mock('@/features/quotes/Actions/convertTypedQuote', () => ({
  convertQuoteWithTypedVehicle: mocks.convert,
}))
const handleGated = vi.hoisted(() => vi.fn())
vi.mock('@/components/upgrade-gate', () => ({ handleGated }))

import { ConfirmProvider } from '@/components/confirm-dialog'
import { PlateLookupProvider } from '@/components/plate-lookup-context'
import { ServiceTypeProvider } from '@/components/service-type-context'
import { ConvertTypedQuoteDialog } from '@/features/quotes/Components/ConvertTypedQuoteDialog'
import { NewQuoteDialog } from '@/features/quotes/Components/NewQuoteDialog'
import { VehicleCombobox } from '@/features/quotes/Components/VehicleCombobox'

const golf = {
  id: 'v-golf',
  year: 2018,
  make: 'Volkswagen',
  model: 'Golf',
  licensePlate: 'ZZ18 GLF',
  customerId: 'c-1',
  customer: { id: 'c-1', name: 'ZZ Jane Example' },
}
const jane = { id: 'c-1', name: 'ZZ Jane Example', company: null }
const focus = { year: 2017, make: 'Ford', model: 'Focus', licensePlate: 'ZZ17 FCS', vin: null }

beforeEach(() => {
  vi.clearAllMocks()
  mocks.createQuote.mockResolvedValue({ success: true, data: { id: 'q-1' } })
  mocks.searchVehicles.mockResolvedValue({ success: true, data: [] })
  mocks.searchCustomers.mockResolvedValue({ success: true, data: [jane] })
  mocks.findSavedVehicle.mockResolvedValue({ success: true, data: null })
  mocks.targets.mockResolvedValue({ success: true, data: [] })
  mocks.convert.mockResolvedValue({
    success: true,
    data: { id: 'job-1', vehicleId: 'v-new', referenceKept: null },
  })
  handleGated.mockReturnValue(false)
})

const app = (ui: ReactNode, { marine = false, canCreate = true } = {}) =>
  render(
    <ServiceTypeProvider serviceType={marine ? 'marine' : 'automotive'}>
      <PlateLookupProvider value={{ available: false, canCreate, registryName: null }}>
        {ui}
      </PlateLookupProvider>
    </ServiceTypeProvider>,
    { wrapper: ConfirmProvider }
  )

const openNewQuote = async (
  props: Partial<Parameters<typeof NewQuoteDialog>[0]> = {},
  how = {}
) => {
  app(<NewQuoteDialog open onOpenChange={vi.fn()} {...props} />, how)
  fireEvent.change(screen.getByLabelText('Title *'), { target: { value: 'Front brakes' } })
}

/** The vehicle box, opened, with what is typed into its search. */
const searchVehicle = async (typed: string, placeholder = 'Select vehicle...') => {
  const boxes = await screen.findAllByRole('combobox')
  fireEvent.click(boxes[boxes.length - 1])
  const input = await screen.findByPlaceholderText(placeholder)
  if (typed) fireEvent.change(input, { target: { value: typed } })
}

describe('a new quote', () => {
  it('offers a vehicle for this quote only, with what was searched for when there is a search', async () => {
    await openNewQuote()
    await searchVehicle('')
    expect(screen.getByRole('button', { name: 'Vehicle for this quote only' })).toBeInTheDocument()
    fireEvent.change(screen.getByPlaceholderText('Select vehicle...'), {
      target: { value: '2017 Ford Focus' },
    })
    expect(
      screen.getByRole('button', { name: 'Use “2017 Ford Focus” on this quote only' })
    ).toBeInTheDocument()
  })

  it('opens the boxes on what was typed and creates the quote with it, and no saved vehicle', async () => {
    await openNewQuote()
    await searchVehicle('2017 Ford Focus')
    fireEvent.click(screen.getByRole('button', { name: /on this quote only/ }))
    expect(screen.getByLabelText('Year')).toHaveValue('2017')
    expect(screen.getByLabelText('Make')).toHaveValue('Ford')
    expect(screen.getByLabelText('Model')).toHaveValue('Focus')
    expect(screen.getByText(/not added to your vehicles/)).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Plate'), { target: { value: 'zz17 fcs' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create Quote' }))
    await waitFor(() => expect(mocks.createQuote).toHaveBeenCalled())
    const sent = mocks.createQuote.mock.calls[0][0]
    expect(sent.typedVehicle).toEqual(focus)
    expect(sent).not.toHaveProperty('vehicleId')
  })

  it('asks for a make or a model before it creates the quote', async () => {
    await openNewQuote()
    await searchVehicle('')
    fireEvent.click(screen.getByRole('button', { name: 'Vehicle for this quote only' }))
    fireEvent.click(screen.getByRole('button', { name: 'Create Quote' }))
    expect(await screen.findByText('Enter a make or a model.')).toBeInTheDocument()
    expect(screen.getByLabelText('Make')).toHaveAttribute('aria-invalid', 'true')
    expect(mocks.createQuote).not.toHaveBeenCalled()
  })

  it('says a year that cannot be one under its box', async () => {
    await openNewQuote()
    await searchVehicle('Ford Focus')
    fireEvent.click(screen.getByRole('button', { name: /on this quote only/ }))
    fireEvent.change(screen.getByLabelText('Year'), { target: { value: '1850' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create Quote' }))
    expect(await screen.findByText('Must be at least 1900.')).toBeInTheDocument()
    expect(mocks.createQuote).not.toHaveBeenCalled()
  })

  it('goes back to the saved vehicle that was picked, and keeps what was typed', async () => {
    mocks.searchVehicles.mockResolvedValue({ success: true, data: [golf] })
    await openNewQuote({ defaultVehicle: golf, defaultCustomer: jane })
    await searchVehicle('Ford Focus')
    fireEvent.click(screen.getByRole('button', { name: /on this quote only/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Choose a saved vehicle' }))
    expect(await screen.findByText('2018 Volkswagen Golf (ZZ18 GLF)')).toBeInTheDocument()
    await searchVehicle('')
    fireEvent.click(screen.getByRole('button', { name: 'Vehicle for this quote only' }))
    expect(screen.getByLabelText('Make')).toHaveValue('Ford')
  })

  it('keeps the typed vehicle when the customer’s only vehicle could be picked', async () => {
    mocks.searchVehicles.mockResolvedValue({ success: true, data: [golf] })
    await openNewQuote()
    await searchVehicle('2017 Ford Focus')
    fireEvent.click(screen.getByRole('button', { name: /on this quote only/ }))
    // Now the customer: the one with exactly one vehicle.
    fireEvent.click(screen.getByRole('combobox'))
    fireEvent.click(await screen.findByText('ZZ Jane Example'))
    fireEvent.click(screen.getByRole('button', { name: 'Create Quote' }))
    await waitFor(() => expect(mocks.createQuote).toHaveBeenCalled())
    expect(mocks.createQuote.mock.calls[0][0]).toMatchObject({
      customerId: 'c-1',
      typedVehicle: { make: 'Ford', model: 'Focus' },
    })
  })

  it('speaks of vessels, registrations and HINs to a workshop that fixes boats', async () => {
    await openNewQuote({}, { marine: true })
    await searchVehicle('', 'Select vessel...')
    fireEvent.click(screen.getByRole('button', { name: 'Vessel for this quote only' }))
    expect(screen.getByLabelText('Registration')).toBeInTheDocument()
    expect(screen.getByLabelText('HIN')).toBeInTheDocument()
    expect(screen.getByText(/not added to your vessels/)).toBeInTheDocument()
    expect(screen.queryByText(/vehicle/i)).not.toBeInTheDocument()
  })
})

describe('the vehicle box with a stand-in', () => {
  it('shows it and never picks the customer’s only vehicle over it', async () => {
    mocks.searchVehicles.mockResolvedValue({ success: true, data: [golf] })
    const onChange = vi.fn()
    render(
      <VehicleCombobox
        value=""
        customerId="c-1"
        standIn="2017 Ford Focus (ZZ17 FCS)"
        onChange={onChange}
      />
    )
    await waitFor(() => expect(mocks.searchVehicles).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByRole('combobox')).toHaveTextContent('2017 Ford Focus (ZZ17 FCS)')
  })

  it('picks none by itself after a vehicle was typed', async () => {
    mocks.searchVehicles.mockResolvedValue({ success: true, data: [golf] })
    const onChange = vi.fn()
    render(<VehicleCombobox value="" customerId="c-1" autoPick={false} onChange={onChange} />)
    await waitFor(() => expect(mocks.searchVehicles).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(onChange).not.toHaveBeenCalled()
  })

  it('without one still picks it', async () => {
    mocks.searchVehicles.mockResolvedValue({ success: true, data: [golf] })
    const onChange = vi.fn()
    render(<VehicleCombobox value="" customerId="c-1" onChange={onChange} />)
    await waitFor(() => expect(onChange).toHaveBeenCalledWith('v-golf', expect.anything()))
  })
})

describe('converting a quote whose vehicle is only on it', () => {
  const openConvert = (
    over: Partial<Parameters<typeof ConvertTypedQuoteDialog>[0]> = {},
    how: { marine?: boolean; canCreate?: boolean } = {}
  ) =>
    app(
      <ConvertTypedQuoteDialog
        open
        onOpenChange={vi.fn()}
        quoteId="q-1"
        vehicle={focus}
        customer={jane}
        currencyCode="GBP"
        distanceUnit="mi"
        {...over}
      />,
      how
    )
  const match = {
    id: 'v-focus',
    year: 2017,
    make: 'Ford',
    model: 'Focus',
    licensePlate: 'ZZ17 FCS',
    customer: { id: 'c-1', name: 'ZZ Jane Example' },
    matchedBy: 'plate',
    jobs: 3,
  }

  it('saves it for the customer by default, and opens the work order', async () => {
    openConvert()
    const save = await screen.findByRole('radio', { name: /Save 2017 Ford Focus ZZ17 FCS/ })
    expect(save).toBeChecked()
    expect(screen.getByText('Added to your vehicles, for ZZ Jane Example')).toBeInTheDocument()
    expect(screen.getByText('This vehicle has no open work orders.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Save vehicle and convert' }))
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/vehicles/v-new/service/job-1'))
    expect(mocks.convert).toHaveBeenCalledWith({ quoteId: 'q-1', vehicle: { kind: 'save' } })
  })

  it('asks for what is missing first', async () => {
    openConvert({ vehicle: { ...focus, year: null, model: null }, customer: null })
    expect(await screen.findByText('Added to your vehicles, without an owner')).toBeInTheDocument()
    expect(screen.queryByLabelText('Make')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Save vehicle and convert' }))
    expect(await screen.findAllByText('Fill this in.')).toHaveLength(2)
    expect(mocks.convert).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Year'), { target: { value: '2017' } })
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'Focus' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save vehicle and convert' }))
    await waitFor(() => expect(mocks.convert).toHaveBeenCalled())
    expect(mocks.convert.mock.calls[0][0].vehicle).toEqual({
      kind: 'save',
      year: '2017',
      model: 'Focus',
    })
  })

  it('preselects the vehicle the workshop already has, and can still save a new one', async () => {
    mocks.findSavedVehicle.mockResolvedValue({ success: true, data: match })
    openConvert()
    expect(await screen.findByText('You already have a vehicle with this plate.')).toBeVisible()
    expect(screen.getByRole('radio', { name: /Use 2017 Ford Focus ZZ17 FCS/ })).toBeChecked()
    expect(screen.getByText('Saved vehicle, ZZ Jane Example. 3 earlier jobs')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Convert' }))
    await waitFor(() =>
      expect(mocks.convert).toHaveBeenCalledWith({
        quoteId: 'q-1',
        vehicle: { kind: 'saved', vehicleId: 'v-focus' },
      })
    )
  })

  it('offers that vehicle’s open work orders', async () => {
    mocks.findSavedVehicle.mockResolvedValue({ success: true, data: match })
    mocks.targets.mockResolvedValue({
      success: true,
      data: [{ id: 'job-7', title: 'Diagnosis', invoiceNumber: '1007' }],
    })
    openConvert()
    await screen.findByText('You already have a vehicle with this plate.')
    await waitFor(() =>
      expect(screen.getByRole('radio', { name: 'Add to an existing work order' })).toBeEnabled()
    )
    fireEvent.click(screen.getByRole('radio', { name: 'Add to an existing work order' }))
    const add = await screen.findByRole('button', { name: 'Add to work order' })
    await waitFor(() => expect(add).toBeEnabled())
    fireEvent.click(add)
    await waitFor(() =>
      expect(mocks.convert).toHaveBeenCalledWith({
        quoteId: 'q-1',
        vehicle: { kind: 'saved', vehicleId: 'v-focus' },
        workOrder: { id: 'job-7', resolutions: {} },
      })
    )
    // A vehicle saved now has none: choosing that puts the new job back.
    fireEvent.click(screen.getByRole('radio', { name: /Save as a new vehicle/ }))
    await waitFor(() =>
      expect(screen.getByRole('radio', { name: 'Add to an existing work order' })).toBeDisabled()
    )
  })

  const bob = { id: 'c-2', name: 'ZZ Bob Other' }

  it('offers somebody else’s vehicle with their name, but does not choose it', async () => {
    mocks.findSavedVehicle.mockResolvedValue({ success: true, data: { ...match, customer: bob } })
    openConvert()
    expect(await screen.findByRole('radio', { name: /Save as a new vehicle/ })).toBeChecked()
    expect(screen.getByText('Saved vehicle, ZZ Bob Other. 3 earlier jobs')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('radio', { name: /Use 2017 Ford Focus/ }))
    expect(screen.getByRole('alert')).toHaveTextContent(
      'This vehicle belongs to ZZ Bob Other, so its work order would be for ZZ Bob Other, not ZZ Jane Example.'
    )
    expect(screen.getByRole('button', { name: 'Convert' })).toBeDisabled()
    expect(mocks.targets).not.toHaveBeenCalled()
  })

  it('says the same of one picked by hand', async () => {
    mocks.searchVehicles.mockResolvedValue({
      success: true,
      data: [{ ...golf, customerId: 'c-2', customer: bob }],
    })
    openConvert()
    fireEvent.click(await screen.findByRole('radio', { name: 'Use a vehicle you already have' }))
    fireEvent.click(screen.getByRole('combobox'))
    fireEvent.click(await screen.findByText('2018 Volkswagen Golf'))
    expect(await screen.findByRole('alert')).toHaveTextContent('belongs to ZZ Bob Other')
    expect(screen.getByRole('button', { name: 'Convert' })).toBeDisabled()
  })

  it('says who the job is for when the vehicle has no owner', async () => {
    mocks.findSavedVehicle.mockResolvedValue({ success: true, data: { ...match, customer: null } })
    openConvert()
    expect(await screen.findByRole('radio', { name: /Use 2017 Ford Focus/ })).toBeChecked()
    expect(screen.getByText('The work order will be for ZZ Jane Example')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Convert' })).toBeEnabled()
  })

  it('chooses anybody’s match for a quote with no customer', async () => {
    mocks.findSavedVehicle.mockResolvedValue({ success: true, data: { ...match, customer: bob } })
    openConvert({ customer: null })
    expect(await screen.findByRole('radio', { name: /Use 2017 Ford Focus/ })).toBeChecked()
  })

  it('waits for a vehicle when another one is to be used', async () => {
    mocks.searchVehicles.mockResolvedValue({ success: true, data: [golf] })
    openConvert()
    fireEvent.click(await screen.findByRole('radio', { name: 'Use a vehicle you already have' }))
    expect(screen.getByRole('button', { name: 'Convert' })).toBeDisabled()
    fireEvent.click(screen.getByRole('combobox'))
    fireEvent.click(await screen.findByText('2018 Volkswagen Golf'))
    const convert = screen.getByRole('button', { name: 'Convert' })
    await waitFor(() => expect(convert).toBeEnabled())
    fireEvent.click(convert)
    await waitFor(() =>
      expect(mocks.convert.mock.calls[0][0].vehicle).toEqual({
        kind: 'saved',
        vehicleId: 'v-golf',
      })
    )
  })

  it('offers no new vehicle to someone who may not add one', async () => {
    openConvert({}, { canCreate: false })
    expect(await screen.findByText(/You don't have permission to add vehicles/)).toBeInTheDocument()
    expect(screen.queryByRole('radio', { name: /Save/ })).not.toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /Use a vehicle you already have/ })).toBeChecked()
  })

  it('shows the upgrade offer rather than an error when the plan says no', async () => {
    handleGated.mockReturnValue(true)
    mocks.convert.mockResolvedValue({ success: false, error: 'no', gated: { feature: 'x' } })
    openConvert()
    fireEvent.click(await screen.findByRole('button', { name: 'Save vehicle and convert' }))
    await waitFor(() => expect(handleGated).toHaveBeenCalled())
    expect(mocks.toastError).not.toHaveBeenCalled()
    expect(mocks.push).not.toHaveBeenCalled()
  })

  it('does not convert when the edits cannot be saved', async () => {
    openConvert({ saveFirst: async () => false })
    const button = await screen.findByRole('button', { name: 'Save vehicle and convert' })
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
    await waitFor(() => expect(button).toBeEnabled())
    expect(mocks.convert).not.toHaveBeenCalled()
  })

  it('cannot be clicked twice', async () => {
    mocks.convert.mockImplementation(() => new Promise(noop))
    openConvert()
    const button = await screen.findByRole('button', { name: 'Save vehicle and convert' })
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
    fireEvent.click(button)
    await waitFor(() => expect(button).toBeDisabled())
    expect(mocks.convert).toHaveBeenCalledTimes(1)
  })

  it('speaks of vessels to a workshop that fixes boats', async () => {
    mocks.findSavedVehicle.mockResolvedValue({ success: true, data: match })
    openConvert({}, { marine: true })
    expect(
      await screen.findByText('You already have a vessel with this registration.')
    ).toBeVisible()
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).queryByText(/vehicle|plate/i)).not.toBeInTheDocument()
  })
})
