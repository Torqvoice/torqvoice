/**
 * The convert window says that lines left out of the total do not come along.
 * They used to be left behind without a word.
 */

import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ConvertTargetChoice } from '@/features/quotes/Components/ConvertTargetChoice'

const state = { convertMode: 'new', convertTargets: [], convertConflicts: [] } as never

const convertWindow = (leftOutCount?: number) =>
  render(
    <ConvertTargetChoice
      state={state}
      showNone={false}
      currencyCode="EUR"
      distanceUnit="km"
      leftOutCount={leftOutCount}
    />
  )

describe('converting a quote with lines left out', () => {
  it('says how many stay on the quote', () => {
    convertWindow(2)
    expect(
      screen.getByText(
        '2 lines are left out of the total. They stay on the quote and are not added to the work order.'
      )
    ).toBeInTheDocument()
  })

  it('says nothing when every line comes along', () => {
    convertWindow(0)
    expect(screen.queryByText(/left out/)).toBeNull()
  })
})
