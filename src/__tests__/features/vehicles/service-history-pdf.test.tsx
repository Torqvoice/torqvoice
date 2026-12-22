/** The service history a workshop downloads for a vehicle. */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ServiceHistoryPDF } from '@/features/vehicles/Components/service-history-pdf/ServiceHistoryPDF'

const record = (over: Record<string, unknown>) => ({
  id: 'job',
  title: 'Brakes',
  type: 'repair',
  status: 'completed',
  serviceDate: new Date('2026-08-14T10:00:00Z'),
  mileage: null,
  techName: null,
  invoiceNumber: null,
  cost: 0,
  totalAmount: 100,
  partItems: [{ name: 'Pads', quantity: 1, unit: null, unitPrice: 60, total: 60 }],
  laborItems: [{ description: 'Fit', hours: 1, rate: 40, total: 40 }],
  ...over,
})

const print = (records: ReturnType<typeof record>[], locale?: string) =>
  renderToStaticMarkup(
    ServiceHistoryPDF({
      vehicle: {
        make: 'Volvo',
        model: 'V60',
        year: 2019,
        vin: null,
        licensePlate: null,
        mileage: 1000,
        customer: null,
      },
      records,
      invoiceSettings: { currencyCode: 'USD', dateFormat: 'd MMMM yyyy', timezone: 'UTC' },
      locale,
    })
  )

describe('the service history PDF', () => {
  it('lists a cancelled job without adding it to the total', () => {
    const sheet = print([
      record({ id: 'done' }),
      record({ id: 'void', title: 'Gearbox', status: 'cancelled', totalAmount: 900 }),
    ])
    expect(sheet).toContain('Gearbox')
    expect(sheet).toContain('$900.00')
    // At the top and at the foot, beside the row of the job itself.
    expect(sheet.match(/\$100\.00/g)).toHaveLength(3)
    expect(sheet).not.toContain('$1,000.00')
  })

  it('names the month in the language of the document', () => {
    expect(print([record({})], 'fr')).toContain('14 août 2026')
    expect(print([record({})])).toContain('14 August 2026')
  })
})
