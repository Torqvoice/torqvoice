/**
 * A new custom field needs only its label.
 *
 * The form asked for an "ID" as well, filled in from the label. A label in
 * Cyrillic or Arabic left it empty, a long one made it too long, and the same
 * label twice was refused, each with an error about an id nobody asked for.
 */
import { describe, expect, it } from 'vitest'
import { fieldNameFromLabel } from '@/features/custom-fields/Lib/fieldNameFromLabel'
import { createFieldDefinitionSchema } from '@/features/custom-fields/Schema/customFieldSchema'

describe('the id a field gets from its label', () => {
  it.each([
    ['Warranty expiry', [], 'warranty_expiry'],
    ['Warranty expiry', ['warranty_expiry'], 'warranty_expiry_2'],
    ['Warranty expiry', ['warranty_expiry', 'warranty_expiry_2'], 'warranty_expiry_3'],
    ['Номер на гаранция', [], 'field_1'],
    ['رقم الضمان', ['field_1'], 'field_2'],
  ])('%s, with %j taken', (label, taken, name) => {
    expect(fieldNameFromLabel(label, new Set(taken))).toBe(name)
  })

  it('always fits, however long the label is', () => {
    const label = 'What the customer told us about the noise from the front axle '.repeat(3)
    const first = fieldNameFromLabel(label, new Set())
    const second = fieldNameFromLabel(label, new Set([first]))
    expect(second).not.toBe(first)
    for (const name of [first, second]) {
      const form = { name, label: 'Noise', fieldType: 'text', entityType: 'service_record' }
      expect(createFieldDefinitionSchema.safeParse(form).success).toBe(true)
    }
  })

  it('is not asked for', () => {
    const form = { label: ' Гаранция ', fieldType: 'text', entityType: 'service_record' }
    expect(createFieldDefinitionSchema.parse(form)).toMatchObject({ label: 'Гаранция' })
  })
})
