/**
 * An invoice made from a recurring template adds up on paper: its subtotal is
 * the sum of the line amounts printed above it, and the recurring list shows
 * the total the invoice will have.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/job-number', () => ({
  JOB_NUMBER_SETTING_KEYS: [],
  takeJobNumber: async () => ({ invoiceNumber: 'INV-1', usesNextNumberSetting: false }),
  clearNextNumberSetting: vi.fn(),
}))
vi.mock('@/lib/db', () => ({
  db: {
    appSetting: { findMany: async () => [] },
    recurringInvoice: { updateMany: async () => ({ count: 1 }) },
    serviceRecord: { create: vi.fn() },
    $transaction: vi.fn(),
  },
}))

import { recurringTotals } from '@/features/billing/Lib/recurringTotals'
import { db } from '@/lib/db'
import { billRecurringInvoice, type RecurringTemplate } from '@/lib/cron/recurring-invoices'
import { roundMoney } from '@/lib/money'
import { TAX_APPLIES_TO_ALL } from '@/lib/taxable-lines'

const DUE = new Date('2026-11-01T00:00:00Z')

function template(over: Record<string, unknown> = {}) {
  return {
    id: 'ri-1',
    title: 'Yard agreement',
    description: null,
    type: 'maintenance',
    frequency: 'monthly',
    nextRunDate: DUE,
    endDate: null,
    cost: 0,
    taxRate: 25,
    taxInclusive: false,
    taxComponents: null,
    invoiceNotes: null,
    vehicleId: 'veh-1',
    templateParts: [],
    // Each comes to 49.975, which prints as 49.98.
    templateLabor: [
      { description: 'Lot sweeping', hours: 2.5, rate: 19.99, pricingType: 'hourly' },
      { description: 'Machine check', hours: 2.5, rate: 19.99, pricingType: 'hourly' },
    ],
    ...over,
  } as unknown as RecurringTemplate
}

async function bill(ri: RecurringTemplate) {
  await billRecurringInvoice(ri, {
    organizationId: 'org-1',
    timeZone: 'UTC',
    taxApplies: TAX_APPLIES_TO_ALL,
    now: DUE,
  })
  const { data } = vi.mocked(db.serviceRecord.create).mock.calls[0][0] as unknown as {
    data: {
      subtotal: number
      taxAmount: number
      totalAmount: number
      partItems: { create: { total: number }[] }
      laborItems: { create: { total: number }[] }
    }
  }
  return { ...data, lines: [...data.partItems.create, ...data.laborItems.create] }
}

beforeEach(() => {
  vi.mocked(db.serviceRecord.create).mockReset()
  vi.mocked(db.serviceRecord.create).mockResolvedValue({ id: 'job-1' } as never)
  vi.mocked(db.$transaction).mockImplementation((async (run: (tx: unknown) => unknown) =>
    run(db)) as never)
})

describe('an invoice made from a recurring template', () => {
  it('has a subtotal its printed lines add up to', async () => {
    const invoice = await bill(template())

    expect(invoice.lines.map((line) => line.total)).toEqual([49.98, 49.98])
    expect(invoice).toMatchObject({ subtotal: 99.96, taxAmount: 24.99, totalAmount: 124.95 })
  })

  it('adds up with a base cost and parts as well', async () => {
    const invoice = await bill(
      template({
        cost: 100,
        templateParts: [
          { name: 'Salt', partNumber: null, quantity: 0.5, unitPrice: 33.33 },
          { name: 'Sand', partNumber: null, quantity: 0.5, unitPrice: 33.33 },
        ],
      })
    )

    expect(invoice.subtotal).toBe(roundMoney(invoice.lines.reduce((sum, l) => sum + l.total, 0)))
  })

  it('comes to what the recurring list says, with the tax split in two', async () => {
    const split = template({
      cost: 10.1,
      templateLabor: [],
      taxRate: 14.975,
      taxComponents: [
        { name: 'GST', rate: 5, amount: 0 },
        { name: 'QST', rate: 9.975, amount: 0 },
      ],
    })
    const invoice = await bill(split)

    // Each tax is rounded on its own: 0.51 + 1.01.
    expect(invoice.totalAmount).toBe(11.62)
    expect(recurringTotals(split, TAX_APPLIES_TO_ALL).totalAmount).toBe(invoice.totalAmount)
  })

  it('carries no tax for a customer made tax exempt after the template', async () => {
    const exempt = template({
      cost: 100,
      templateLabor: [],
      vehicle: { customer: { taxExempt: true } },
    })
    const invoice = await bill(exempt)

    expect(invoice).toMatchObject({ taxRate: 0, taxAmount: 0, totalAmount: 100 })
    expect(recurringTotals(exempt, TAX_APPLIES_TO_ALL).totalAmount).toBe(100)
  })
})
