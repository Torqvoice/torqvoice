import { describe, expect, it } from 'vitest'
import { laborRateFor, presetLineRate } from '@/features/customers/Lib/laborRate'

describe('the hourly rate of a new labor line', () => {
  it('is the rate agreed with the customer, else the workshop’s', () => {
    expect(laborRateFor({ laborRate: 95 }, 120)).toBe(95)
    expect(laborRateFor({ laborRate: null }, 120)).toBe(120)
    expect(laborRateFor(null, 120)).toBe(120)
  })

  it('may be nothing: an agreed zero is not an empty field', () => {
    expect(laborRateFor({ laborRate: 0 }, 120)).toBe(0)
  })
})

describe('the rate a preset line starts with', () => {
  const rates = { customer: 95, workshop: 120 }

  it('is the customer’s where the preset is at the workshop’s rate, or at none', () => {
    expect(presetLineRate({ rate: 120, pricingType: 'hourly' }, rates)).toBe(95)
    expect(presetLineRate({ rate: 0, pricingType: 'hourly' }, rates)).toBe(95)
  })

  it('is the preset’s own where it is priced apart, or a fixed price', () => {
    expect(presetLineRate({ rate: 180, pricingType: 'hourly' }, rates)).toBe(180)
    expect(presetLineRate({ rate: 120, pricingType: 'service' }, rates)).toBe(120)
    expect(presetLineRate({ rate: 0, pricingType: 'service' }, rates)).toBe(0)
  })

  it('stays as it was for a customer without a rate', () => {
    const same = { customer: 120, workshop: 120 }
    expect(presetLineRate({ rate: 100, pricingType: 'hourly' }, same)).toBe(100)
    expect(presetLineRate({ rate: 0, pricingType: 'hourly' }, same)).toBe(120)
  })
})
