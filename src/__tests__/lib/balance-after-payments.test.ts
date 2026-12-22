/**
 * What is left of a bill once the payments are counted. Payments are added up
 * as binary numbers, so instalments that cover a total to the cent can land a
 * hair under it; that hair is not a debt.
 */
import { describe, expect, it } from 'vitest'
import { balanceAfterPayments } from '@/lib/money'

describe('balanceAfterPayments', () => {
  it('is nothing once instalments add up to the total', () => {
    expect(90.09 + 210.2).toBeLessThan(300.29)
    expect(balanceAfterPayments(300.29, 90.09 + 210.2)).toBe(0)
    // And a hair over it is no credit either.
    expect(balanceAfterPayments(0.3, 0.1 + 0.2)).toBe(0)
  })

  it('keeps a debt of a cent', () => {
    expect(balanceAfterPayments(300.29, 300.28)).toBe(0.01)
  })

  it('goes below zero when more came in than was owed', () => {
    expect(balanceAfterPayments(100, 120.5)).toBe(-20.5)
  })

  it('counts from the total as the invoice prints it', () => {
    // A total stored before totals were held to the cent prints as 0.22, and
    // that is what the customer pays.
    expect(balanceAfterPayments(0.22499999999999998, 0.22)).toBe(0)
  })
})
