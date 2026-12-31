/**
 * A checklist saved to a file and imported again is the same checklist. One
 * with a drawing of the car on it (as the ready-made ones have) could not be
 * saved to a file at all, and a check that may not be skipped came back as one
 * that may.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/cached-session', () => ({
  getCachedSession: vi.fn(async () => ({ user: { id: 'user-1', email: 'desk@example.com' } })),
  getCachedMembership: vi.fn(async () => ({
    organizationId: 'org-1',
    role: 'owner',
    roleId: null,
    customRole: null,
  })),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/db', () => ({
  db: {
    user: { findUnique: vi.fn(async () => ({ isSuperAdmin: false })) },
    auditLog: { create: vi.fn(async () => ({})) },
    inspectionTemplate: { findFirst: vi.fn(), findMany: vi.fn(async () => []), create: vi.fn() },
    $transaction: vi.fn(async (writes: unknown[]) => Promise.all(writes)),
  },
}))

import { db } from '@/lib/db'
import {
  exportTemplatePackage,
  importTemplatePackage,
} from '@/features/inspections/Actions/packageActions'

const check = {
  description: null,
  code: null,
  inputType: 'condition',
  unit: null,
  minValue: null,
  maxValue: null,
  choices: [],
  required: false,
  photoRequired: false,
  allowNotApplicable: true,
  defaultSeverity: null,
  defectSuggestions: [],
}

beforeEach(() => {
  vi.mocked(db.inspectionTemplate.findFirst).mockResolvedValue({
    id: 'tpl-1',
    name: 'Handover',
    description: null,
    country: null,
    standard: 'custom',
    severityScale: 'basic',
    packageId: null,
    packageVersion: null,
    sections: [
      {
        name: 'Body',
        description: null,
        code: null,
        items: [
          { ...check, name: 'Body condition', inputType: 'condition_map' },
          { ...check, name: 'Wheel nuts torqued', allowNotApplicable: false },
        ],
      },
    ],
  } as never)
  vi.mocked(db.inspectionTemplate.create).mockResolvedValue({
    id: 'tpl-2',
    name: 'Handover',
  } as never)
})

describe('a checklist saved to a file', () => {
  it('comes back with the drawing of the car, and with the checks that may not be skipped', async () => {
    const exported = await exportTemplatePackage('tpl-1')
    expect(exported).toMatchObject({ success: true })

    const file = JSON.parse(JSON.stringify(exported.data?.manifest))
    expect(await importTemplatePackage(file)).toMatchObject({ success: true })

    const written = vi.mocked(db.inspectionTemplate.create).mock.calls[0][0].data as unknown as {
      sections: { create: { items: { create: Record<string, unknown>[] } }[] }
    }
    expect(written.sections.create[0].items.create).toEqual([
      expect.objectContaining({ name: 'Body condition', inputType: 'condition_map' }),
      expect.objectContaining({ name: 'Wheel nuts torqued', allowNotApplicable: false }),
    ])
  })
})
