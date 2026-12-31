/**
 * The customer picks which defects to have priced. A dangerous one was missing
 * from the list, though it is the one that has to be repaired first.
 */
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { QuoteRequestDialog } from '@/features/inspections/Components/QuoteRequestDialog'

const item = (name: string, condition: string) => ({
  id: name,
  name,
  section: 'Brakes',
  condition,
  notes: null,
})

it('offers every defect, the dangerous ones too, graded in the words of the report', () => {
  render(
    <QuoteRequestDialog
      open
      onOpenChange={vi.fn()}
      onSuccess={vi.fn()}
      inspectionId="insp"
      publicToken="tok"
      gradeLabel={(condition) => `As in the report: ${condition}`}
      items={[
        item('Brake hose', 'dangerous'),
        item('Discs', 'fail'),
        item('Pads', 'attention'),
        item('Fluid', 'pass'),
        item('Tow bar', 'not_applicable'),
      ]}
    />
  )
  expect(screen.getAllByRole('checkbox').map((box) => box.closest('label')?.textContent)).toEqual([
    'Brake hose As in the report: dangerous',
    'Discs As in the report: fail',
    'Pads As in the report: attention',
  ])
})

it('counts a request already sent from another tab as sent', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ json: async () => ({ success: false, alreadyRequested: true }) }))
  )
  const onSuccess = vi.fn()
  render(
    <QuoteRequestDialog
      open
      onOpenChange={vi.fn()}
      onSuccess={onSuccess}
      inspectionId="insp"
      publicToken="tok"
      gradeLabel={(condition) => condition}
      items={[item('Discs', 'fail')]}
    />
  )
  await userEvent.click(screen.getByRole('button', { name: 'Submit Request' }))
  await waitFor(() => expect(onSuccess).toHaveBeenCalled())
  vi.unstubAllGlobals()
})
