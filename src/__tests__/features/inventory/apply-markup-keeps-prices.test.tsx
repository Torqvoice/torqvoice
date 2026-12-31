/**
 * "Apply markup" on a work order's parts. It set every part to cost plus
 * markup, also the ones where a price had been agreed with the customer, and a
 * part without a cost became free. It now prices the parts that have no markup
 * yet and leaves the rest alone.
 */
import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { PartsEditor } from '@/features/vehicles/Components/service-edit/PartsEditor'
import { editorPartRow } from '@/features/vehicles/Lib/partLines'
import type { ServicePartInput } from '@/features/vehicles/Schema/serviceSchema'

/** A saved line, as the page reads it back: nothing in it says who set the price. */
const saved = (name: string, unitCost: number, markupPercent: number, unitPrice: number) =>
  editorPartRow({
    name,
    partNumber: null,
    quantity: 2,
    unitPrice,
    total: unitPrice * 2,
    unitCost,
    markupPercent,
    inventoryPartId: null,
    taxable: true,
  })

let rows: ServicePartInput[] = []
function Parts({ initial }: { initial: ServicePartInput[] }) {
  const [items, setItems] = useState(initial)
  rows = items
  return (
    <TooltipProvider>
      <PartsEditor
        partItems={items}
        setPartItems={setItems}
        updatePart={vi.fn()}
        partsSubtotal={0}
        currencyCode="EUR"
        hasInventory={false}
        onOpenInventory={vi.fn()}
        defaultMarkupPercent={30}
      />
    </TooltipProvider>
  )
}

const prices = () => rows.map((row) => [row.name, row.unitPrice, row.total])

it('prices the parts sold at cost and keeps every other price', () => {
  render(
    <Parts
      initial={[
        saved('At cost', 100, 0, 100),
        // 150 typed over a cost of 100 is stored as a markup of 50%.
        saved('Agreed price', 100, 50, 150),
        saved('Agreed below cost', 100, -20, 80),
        saved('No cost known', 0, 0, 75),
        { ...saved('Typed just now', 100, 0, 100), priceOverridden: true },
      ]}
    />
  )
  fireEvent.click(screen.getByRole('button', { name: 'Apply 30%' }))
  expect(prices()).toEqual([
    ['At cost', 130, 260],
    ['Agreed price', 150, 300],
    ['Agreed below cost', 80, 160],
    ['No cost known', 75, 150],
    ['Typed just now', 100, 200],
  ])
})

it('is not offered when there is nothing for it to do', () => {
  render(<Parts initial={[saved('Agreed price', 100, 50, 150)]} />)
  expect(screen.queryByRole('button', { name: 'Apply 30%' })).toBeNull()
})
