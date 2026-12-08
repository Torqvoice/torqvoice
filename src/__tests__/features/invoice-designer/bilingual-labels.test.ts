import { describe, expect, it } from 'vitest'
import { bilingualLabels } from '@/features/invoice-designer/Lib/bilingualLabels'
import { loadPrintLabels } from '@/features/invoice-designer/Pdf/printLabels'

describe('documents in two languages', () => {
  it('prints each heading in both languages', () => {
    const labels = bilingualLabels(
      { title: 'INVOICE', qty: 'Qty', total: 'Total' },
      { title: 'فاتورة', qty: 'الكمية', total: 'الإجمالي' }
    )
    expect(labels).toEqual({
      title: 'INVOICE / فاتورة',
      qty: 'Qty / الكمية',
      total: 'Total / الإجمالي',
    })
  })

  it('prints a value once, after both captions', () => {
    const labels = bilingualLabels(
      { due: 'Due: {date}', tax: 'Tax ({rate}%)' },
      { due: 'تاريخ الاستحقاق: {date}', tax: 'الضريبة ({rate}%)' }
    )
    // A left-to-right mark after the Arabic keeps "(8%)" reading "(8%)".
    expect(labels.due).toBe('Due / تاريخ الاستحقاق\u200e: {date}')
    expect(labels.tax).toBe('Tax / الضريبة\u200e ({rate}%)')
  })

  it('drops a bracketed copy of the first caption from the second', () => {
    const labels = bilingualLabels({ vin: 'VIN: {vin}' }, { vin: 'رقم الهيكل (VIN): {vin}' })
    expect(labels.vin).toBe('VIN / رقم الهيكل\u200e: {vin}')
  })

  it('keeps a unit beside a number in one language', () => {
    expect(bilingualLabels({ km: 'km', hrs: 'hrs' }, { km: 'كم', hrs: 'ساعة' })).toEqual({
      km: 'km',
      hrs: 'hrs',
    })
  })

  it('keeps the first language where the two place a value differently', () => {
    const labels = bilingualLabels(
      { groupSubtotal: '{group} subtotal' },
      { groupSubtotal: 'المجموع الفرعي لـ {group}' }
    )
    expect(labels.groupSubtotal).toBe('{group} subtotal')
  })

  it('leaves a label alone when both languages say the same', () => {
    expect(bilingualLabels({ pos: '#' }, { pos: '#' }).pos).toBe('#')
  })

  it('prints the second language only when the workshop chose one', async () => {
    const one = await loadPrintLabels('en', {})
    expect(one.title).toBe('INVOICE')

    const two = await loadPrintLabels('en', { 'workshop.documentSecondLocale': 'ar' })
    expect(two.title).toBe('INVOICE / فاتورة')

    // The same language twice is one language.
    const same = await loadPrintLabels('en', { 'workshop.documentSecondLocale': 'en' })
    expect(same.title).toBe('INVOICE')
  })
})
