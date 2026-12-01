/**
 * The dashboard keeps My Jobs mounted while its list comes and goes: a job is
 * assigned from another screen, or the last one is finished, and the next
 * refresh hands the same card a different list. Two hooks sat below the
 * return for an empty list, so the change crashed the whole dashboard.
 */
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { MyActiveJob } from '@/features/vehicles/Actions/getMyActiveJobs'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }))
vi.mock('@/features/time-tracking/Components/TimeClockProvider', () => ({
  useTimeClock: () => ({ open: null, busy: false, start: vi.fn(), stop: vi.fn() }),
}))
vi.mock('@/components/barcode-scanner-dialog', () => ({ BarcodeScannerDialog: () => null }))
vi.mock('@/features/inventory/Components/InventoryPartForm', () => ({
  InventoryPartForm: () => null,
}))
vi.mock('@/features/vehicles/Components/FindingForm', () => ({ FindingForm: () => null }))
vi.mock('@/features/status-reports/Components/CreateStatusReportDialog', () => ({
  CreateStatusReportDialog: () => null,
}))
vi.mock('@/features/status-reports/Components/SendStatusReportDialog', () => ({
  SendStatusReportDialog: () => null,
}))
vi.mock('@/features/vehicles/Actions/addServiceAttachment', () => ({
  addServiceAttachment: vi.fn(),
}))
vi.mock('@/features/vehicles/Actions/addPartToServiceRecord', () => ({
  addPartToServiceRecord: vi.fn(),
}))
vi.mock('@/features/inventory/Actions/lookupPartByBarcode', () => ({
  lookupPartByBarcode: vi.fn(),
}))

import { MyActiveJobs } from '@/features/vehicles/Components/MyActiveJobs'

const JOB: MyActiveJob = {
  id: 'job-1',
  title: 'Replace front pads',
  status: 'in-progress',
  vehicleId: 'vehicle-1',
  vehicle: { make: 'Volvo', model: 'V70', year: 2012, licensePlate: 'AB 12345' },
  customer: null,
  imageCount: 0,
  videoCount: 0,
  partCount: 0,
}

const EMPTY_TEXT = 'No work orders are assigned to you right now.'

function card(jobs: MyActiveJob[], showEmpty: boolean) {
  return (
    <MyActiveJobs
      jobs={jobs}
      smsEnabled={false}
      emailEnabled={false}
      telegramEnabled={false}
      showEmpty={showEmpty}
    />
  )
}

function expectJob() {
  expect(screen.getAllByText(JOB.title).length).toBeGreaterThan(0)
  expect(screen.queryByText(EMPTY_TEXT)).not.toBeInTheDocument()
}

function expectNoJobs(container: HTMLElement, showEmpty: boolean) {
  expect(screen.queryByText(JOB.title)).not.toBeInTheDocument()
  if (showEmpty) expect(screen.getByText(EMPTY_TEXT)).toBeInTheDocument()
  else expect(container).toBeEmptyDOMElement()
}

describe.each([
  { name: 'on the dashboard (nothing shown when empty)', showEmpty: false },
  { name: 'on a technician’s own page (a card when empty)', showEmpty: true },
])('My Jobs $name', ({ showEmpty }) => {
  it('shows a job assigned while it was empty', () => {
    const { container, rerender } = render(card([], showEmpty))
    expectNoJobs(container, showEmpty)

    rerender(card([JOB], showEmpty))
    expectJob()
  })

  it('empties when the last job is finished', () => {
    const { container, rerender } = render(card([JOB], showEmpty))
    expectJob()

    rerender(card([], showEmpty))
    expectNoJobs(container, showEmpty)
  })
})
