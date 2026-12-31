import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QuoteLineCounts } from '@/features/quotes/Components/QuoteLineCounts'

function Line() {
  const [excluded, setExcluded] = useState(false)
  return (
    <>
      <QuoteLineCounts excluded={excluded} onChange={setExcluded} />
      <output>{excluded ? 'left out' : 'counted'}</output>
    </>
  )
}

describe('the box that says whether a quote line counts', () => {
  it('is ticked while the line is in the total, and unticking leaves it out', async () => {
    const user = userEvent.setup()
    render(<Line />)
    const box = screen.getByRole('checkbox', { name: 'Count in the total' })
    expect(box).toBeChecked()

    await user.click(box)
    expect(box).not.toBeChecked()
    expect(screen.getByRole('status')).toHaveTextContent('left out')

    await user.click(box)
    expect(box).toBeChecked()
    expect(screen.getByRole('status')).toHaveTextContent('counted')
  })
})
