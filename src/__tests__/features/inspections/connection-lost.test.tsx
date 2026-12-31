/**
 * The wifi in a workshop drops while something is being sent. The dialog has
 * to let go of its button so it can be pressed again: some span until the page
 * was reloaded, and others took the page down with what had been typed.
 */
import { act, fireEvent, render as renderBare, screen } from '@testing-library/react'
import type { ReactElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))
vi.mock('@/features/inspections/Actions/inspectionActions', () => ({
  updateInspectionDetails: vi.fn(),
  getInspectionTechnicians: vi.fn(),
  createWorkOrderFromInspection: vi.fn(),
  getLinkableWorkOrders: vi.fn(),
  linkWorkOrderToInspection: vi.fn(),
}))
vi.mock('@/features/inspections/Actions/templateActions', () => ({
  createTemplate: vi.fn(),
  updateTemplate: vi.fn(),
}))
vi.mock('@/features/team/Components/AddPersonDialog', () => ({ AddPersonDialog: () => null }))
vi.mock('@/features/fault-codes/Actions/lookupFaultCodes', () => ({ lookupFaultCodes: vi.fn() }))
vi.mock('@/features/fault-codes/Actions/addFaultCodeFindings', () => ({
  addFaultCodeFindings: vi.fn(),
}))

import { toast } from 'sonner'
import { ConfirmProvider } from '@/components/confirm-dialog'
import {
  createWorkOrderFromInspection,
  getLinkableWorkOrders,
  updateInspectionDetails,
} from '@/features/inspections/Actions/inspectionActions'
import { updateTemplate } from '@/features/inspections/Actions/templateActions'
import { addFaultCodeFindings } from '@/features/fault-codes/Actions/addFaultCodeFindings'
import { lookupFaultCodes } from '@/features/fault-codes/Actions/lookupFaultCodes'
import { FaultCodeEntryDialog } from '@/features/fault-codes/Components/FaultCodeEntryDialog'
import { InspectionCertificateCard } from '@/features/inspections/Components/InspectionCertificateCard'
import { TemplateForm } from '@/features/inspections/Components/TemplateForm'
import { WorkOrderFromInspectionDialog } from '@/features/inspections/Components/WorkOrderFromInspectionDialog'

vi.stubGlobal(
  'ResizeObserver',
  class {
    observe = vi.fn()
    unobserve = vi.fn()
    disconnect = vi.fn()
  }
)
vi.setConfig({ testTimeout: 30000 })

// Leaving a form asks first through the shared confirm dialog, so every render
// sits inside its provider, as the app's layout does.
const render = (ui: ReactElement) => renderBare(ui, { wrapper: ConfirmProvider })

const lost = () => Promise.reject(new TypeError('Failed to fetch'))
const write = async (field: HTMLElement, value: string) => {
  fireEvent.change(field, { target: { value } })
  await act(async () => void fireEvent.blur(field))
}
const press = (name: string | RegExp) =>
  act(async () => void fireEvent.click(screen.getByRole('button', { name })))

beforeEach(() => vi.clearAllMocks())

describe('with no connection', () => {
  it('certificate details that could not be saved can be saved again', async () => {
    // Leaving the field sends it on its own; this is about the button after it.
    vi.mocked(updateInspectionDetails)
      .mockResolvedValueOnce({ success: false } as never)
      .mockImplementation(lost)
    render(
      <InspectionCertificateCard
        inspection={{
          id: 'insp',
          mileage: null,
          vehicleCategory: null,
          certificateNumber: null,
          technicianId: null,
          inspectorName: null,
          testLocation: null,
          nextTestDue: null,
          completedAt: null,
          createdAt: '2026-05-04T10:00:00Z',
        }}
        technicians={[]}
        workshopAddress=""
        mileageLabel="Odometer"
        isCompleted={false}
      />
    )
    await write(screen.getByLabelText('Report reference'), 'A-17')
    await press('Save details')
    expect(toast.error).toHaveBeenCalledWith('Could not save the certificate details')
    expect(screen.getByRole('button', { name: 'Save details' })).toBeEnabled()
  })

  it('a checklist that could not be saved is still there to save again', async () => {
    vi.mocked(updateTemplate).mockImplementation(lost)
    render(
      <TemplateForm
        open
        onOpenChange={() => undefined}
        template={{
          id: 'tpl',
          name: 'Tyres',
          description: null,
          isDefault: false,
          sections: [{ name: 'Wheels', sortOrder: 0, items: [{ name: 'Tread', sortOrder: 0 }] }],
        }}
      />
    )
    fireEvent.change(screen.getByDisplayValue('Tyres'), { target: { value: 'Tyres and rims' } })
    await press('Save changes')
    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(screen.getByDisplayValue('Tyres and rims')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeEnabled()
  })

  it('a work order that could not be made can be tried again', async () => {
    vi.mocked(getLinkableWorkOrders).mockResolvedValue({ success: true, data: [] } as never)
    vi.mocked(createWorkOrderFromInspection).mockImplementation(lost)
    render(
      <WorkOrderFromInspectionDialog
        open
        onOpenChange={() => undefined}
        inspectionId="insp"
        defects={[]}
        onDone={() => undefined}
      />
    )
    fireEvent.click(await screen.findByTestId('work-order-target-new'))
    await press('Create work order')
    expect(toast.error).toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Create work order' })).toBeEnabled()
  })

  it('fault codes that could not be added can be added again', async () => {
    vi.mocked(lookupFaultCodes).mockImplementation(lost)
    vi.mocked(addFaultCodeFindings).mockImplementation(lost)
    render(
      <FaultCodeEntryDialog
        open
        onOpenChange={() => undefined}
        serviceRecordId="job"
        vehicleId="veh"
      />
    )
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'P0420' } })
    // The meaning is asked for a moment after the last key.
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 400))))
    expect(screen.getByTestId('fault-code-row')).toHaveTextContent('Not available right now')
    await press(/^Add/)
    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: /^Add/ })).toBeEnabled()
  })
})
