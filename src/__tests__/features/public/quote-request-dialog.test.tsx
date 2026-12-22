/**
 * The customer picks which defects to have priced. A dangerous one was missing
 * from the list, though it is the one that has to be repaired first.
 */
import { render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { QuoteRequestDialog } from '@/features/inspections/Components/QuoteRequestDialog'

const item = (name: string, condition: string) => ({
  id: name,
  name,
  section: 'Brakes',
  condition,
  notes: null,
})

it('offers every defect, the dangerous ones too', () => {
  render(
    <QuoteRequestDialog
      open
      onOpenChange={vi.fn()}
      onSuccess={vi.fn()}
      inspectionId="insp"
      publicToken="tok"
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
    'Brake hose Fail',
    'Discs Fail',
    'Pads Attention',
  ])
})
