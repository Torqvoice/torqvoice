/**
 * "Suggest with AI" in the importer sends part of the file to a model, and on
 * the AI in the plan that is paid for by the platform. Only somebody who may
 * import asks for it, whatever token they hold, and a day used up comes back
 * as a limit rather than as a failed import.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const complete = vi.fn()
const canImportAnything = vi.fn()

vi.mock('@/lib/db', () => ({ db: {} }))
vi.mock('@/lib/with-auth', () => ({
  withAuth: async (fn: (ctx: object) => Promise<unknown>) => {
    try {
      return { success: true, data: await fn({ organizationId: 'org', userId: 'user' }) }
    } catch (error) {
      return {
        success: false,
        error: (error as Error).message,
        gated: (error as { feature?: string }).feature,
      }
    }
  },
}))
vi.mock('@/lib/features', () => ({
  FeatureGatedError: class extends Error {},
  getFeatures: async () => ({ ai: true }),
}))
vi.mock('@/lib/customer-limit', () => ({ countCustomersTowardLimit: vi.fn() }))
vi.mock('@/lib/ai', () => ({
  aiClient: async () => ({ complete }),
  aiFailure: async (error: unknown) => error,
}))
vi.mock('@/features/import/Lib/importAccess.server', () => ({
  canImportAnything: (ctx: unknown) => canImportAnything(ctx),
}))
vi.mock('@/lib/files/manager', () => ({ releaseFiles: vi.fn() }))
vi.mock('@/lib/files/collect', () => ({
  serviceRecordFileUrls: vi.fn(),
  vehicleFileUrls: vi.fn(),
}))
vi.mock('@/features/vehicles/Lib/typeKeySetting', () => ({ isTypeKeyEnabled: async () => false }))
vi.mock('@/features/customer-reference/Lib/referenceSetting', async (original) => ({
  ...(await original<typeof import('@/features/customer-reference/Lib/referenceSetting')>()),
  isCustomerReferenceEnabled: async () => false,
}))
vi.mock('@/features/vehicles/Lib/fleetNumberSetting', async (original) => ({
  ...(await original<typeof import('@/features/vehicles/Lib/fleetNumberSetting')>()),
  isFleetNumberEnabled: async () => false,
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/features/import/Lib/staging', () => ({
  readStagedImport: async () => ({
    entity: 'customers',
    sheet: { columns: ['Kunde'], rows: [['Kari Nordmann']] },
  }),
}))

const { suggestMappingWithAi } = await import('@/features/import/Actions/importActions')
const TOKEN = '6f1c2b0e-8d4a-4c7e-9a3b-2f5d6e7a8b9c'

beforeEach(() => {
  canImportAnything.mockReset().mockResolvedValue(true)
  complete.mockReset().mockResolvedValue({
    choices: [{ message: { content: '{"mapping":{"0":"customer.name"}}' } }],
  })
})

describe('asking AI to match the columns', () => {
  it('works for somebody who may import', async () => {
    const result = await suggestMappingWithAi(TOKEN)
    expect(result).toMatchObject({ data: { mapping: { '0': 'customer.name' } } })
  })

  it('is refused to somebody who may not, before anything is sent', async () => {
    canImportAnything.mockResolvedValue(false)
    const result = await suggestMappingWithAi(TOKEN)
    expect(result).toMatchObject({
      success: false,
      error: expect.stringMatching(/your role does not let you/i),
    })
    expect(complete).not.toHaveBeenCalled()
  })

  it('comes back as a limit when the day is used up', async () => {
    complete.mockRejectedValue(Object.assign(new Error('used up'), { feature: 'platformAiDaily' }))
    expect(await suggestMappingWithAi(TOKEN)).toMatchObject({ gated: 'platformAiDaily' })
  })
})
