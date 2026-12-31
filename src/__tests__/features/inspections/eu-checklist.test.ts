import { describe, expect, it } from 'vitest'
import { isEuChecklist } from '@/features/inspections/Lib/euChecklist'
import { TEMPLATE_PRESETS } from '@/features/inspections/Lib/templatePresets'
import {
  cleanVehicleCategories,
  parseVehicleCategories,
} from '@/features/inspections/Lib/vehicleCategories'

describe('whether a checklist is a test under Directive 2014/45/EU', () => {
  it('is so for the ready-made roadworthiness tests and none of the workshop ones', () => {
    for (const preset of TEMPLATE_PRESETS) {
      expect(isEuChecklist(preset), preset.id).toBe(preset.group === 'regulatory')
    }
  })

  it('is not so for a copy of the EU checklist made for a country outside it', () => {
    expect(isEuChecklist({ standard: 'eu-2014-45', country: 'CA', severityScale: 'eu' })).toBe(
      false
    )
    expect(isEuChecklist({ standard: 'eu-2014-45', country: 'GB', severityScale: 'eu' })).toBe(
      false
    )
  })

  it("is so for a workshop's own, written for an EU country on the EU's scale", () => {
    expect(isEuChecklist({ standard: 'custom', country: 'PL', severityScale: 'eu' })).toBe(true)
    expect(isEuChecklist({ standard: 'custom', country: 'PL', severityScale: 'basic' })).toBe(false)
    expect(isEuChecklist({ standard: 'custom', country: null, severityScale: 'eu' })).toBe(false)
  })
})

describe("the workshop's own vehicle categories", () => {
  it('drops blanks and repeats and keeps the order', () => {
    expect(cleanVehicleCategories([' Class 2  heavy ', '', 'Class 1', 'class 2 heavy'])).toEqual([
      'Class 2 heavy',
      'Class 1',
    ])
  })

  it('reads nothing out of a setting that is empty or damaged', () => {
    expect(parseVehicleCategories(undefined)).toEqual([])
    expect(parseVehicleCategories('Class 1')).toEqual([])
    expect(parseVehicleCategories('{"a":1}')).toEqual([])
    expect(parseVehicleCategories('["Class 1", 2]')).toEqual(['Class 1'])
  })
})
