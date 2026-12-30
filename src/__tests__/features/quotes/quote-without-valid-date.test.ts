/**
 * A quote without a "valid until" date says nothing about how long it holds.
 * Its PDF used to say "This quote is valid for 30 days", which the workshop
 * never wrote and which was not true: the customer can accept it any day.
 */

import { describe, expect, it } from 'vitest'
import {
  buildQuotePrintSpec,
  type QuotePrintData,
} from '@/features/invoice-designer/Pdf/buildQuotePrint'
import en from '../../../../messages/en/pdf.json'

const quote: QuotePrintData = {
  id: 'quote-1',
  quoteNumber: 'QT-1',
  title: 'Brakes',
  description: null,
  createdAt: new Date('2026-08-14T10:00:00Z'),
  validUntil: null,
  subtotal: 100,
  taxRate: 0,
  taxAmount: 0,
  discountType: null,
  discountValue: 0,
  discountAmount: 0,
  totalAmount: 100,
  partItems: [],
  laborItems: [{ description: 'Labor', hours: 1, rate: 100, total: 100 }],
  customer: null,
  vehicle: null,
}

const printed = (validUntil: Date | null) =>
  JSON.stringify(
    buildQuotePrintSpec({
      data: { ...quote, validUntil },
      workshop: { name: 'Oslo Bilverksted', address: '', phone: '', email: '' },
      labels: en.quote,
      dateFormat: 'yyyy-MM-dd',
      timezone: 'Europe/Oslo',
    })
  )

describe('how long a printed quote says it is valid', () => {
  it('says nothing without a date, and still names the workshop', () => {
    expect(printed(null)).toContain('"Oslo Bilverksted"')
    expect(printed(null)).not.toMatch(/valid/i)
  })

  it('names the last day when there is one', () => {
    expect(printed(new Date('2026-09-14T10:00:00Z'))).toContain(
      'This quote is valid until 2026-09-14 · Oslo Bilverksted'
    )
  })
})
