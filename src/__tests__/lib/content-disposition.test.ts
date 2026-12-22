import { describe, expect, it } from 'vitest'
import { contentDisposition, fileNameFromDisposition } from '@/lib/content-disposition'

describe('contentDisposition', () => {
  it('sends an ASCII name exactly as it is', () => {
    expect(contentDisposition('attachment', 'Inspection-2019-Ford-Focus.pdf')).toBe(
      'attachment; filename="Inspection-2019-Ford-Focus.pdf"'
    )
    expect(contentDisposition('inline', 'INV 10%/2026 (1).pdf')).toBe(
      'inline; filename="INV 10%/2026 (1).pdf"'
    )
  })

  it.each([
    'Škoda Octavia.pdf',
    'Лада Нива.pdf',
    'Citroën C3.pdf',
    "L'été (1)*.pdf",
    '汽车.pdf',
  ])('makes a header the runtime accepts for %s, and carries the whole name', (name) => {
    const value = contentDisposition('attachment', name)
    const header = new Headers({ 'Content-Disposition': value }).get('Content-Disposition')
    expect(value).toMatch(/^[\x20-\x7e]+$/)
    expect(fileNameFromDisposition(header)).toBe(name)
  })

  it('keeps the letters of an accented name in the plain one', () => {
    expect(contentDisposition('attachment', 'Škoda.pdf')).toBe(
      `attachment; filename="Skoda.pdf"; filename*=UTF-8''%C5%A0koda.pdf`
    )
  })

  it('cannot be broken out of by a quote or a line break, nor by half an emoji', () => {
    const value = contentDisposition('inline', 'a".pdf\r\nX-Evil: 1 \ud83d')
    expect(value).toMatch(/^inline; filename="[^"\r\n]*"; filename\*=UTF-8''[^"\r\n]*$/)
    expect(() => new Headers({ 'Content-Disposition': value })).not.toThrow()
  })
})

describe('fileNameFromDisposition', () => {
  it('reads a plain name, and nothing from a header without one', () => {
    expect(fileNameFromDisposition('attachment; filename="1001.pdf"')).toBe('1001.pdf')
    expect(fileNameFromDisposition('attachment')).toBeNull()
    expect(fileNameFromDisposition(null)).toBeNull()
  })
})
