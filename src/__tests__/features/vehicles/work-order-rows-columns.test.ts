/**
 * @vitest-environment node
 *
 * The work order list fetches the columns it shows and nothing more.
 *
 * A work order carries its notes, its description and the frozen copy of an
 * issued invoice. The list used to load all of it for every row and send it
 * to the browser, which made the page slow to open for a workshop with many
 * invoices. What a row needs, the list and the next batch's cursor, must
 * still be there.
 */
import { describe, expect, it, vi } from 'vitest'

const findMany = vi.hoisted(() =>
  vi.fn(async (_args: { select?: Record<string, unknown> }): Promise<unknown[]> => [])
)
vi.mock('@/lib/db', () => ({
  db: {
    serviceRecord: {
      findMany,
      count: vi.fn(async () => 0),
      groupBy: vi.fn(async () => []),
    },
  },
}))
vi.mock('@/features/customer-reference/Lib/referenceSetting', async (original) => ({
  ...(await original<typeof import('@/features/customer-reference/Lib/referenceSetting')>()),
  isCustomerReferenceEnabled: vi.fn(async () => false),
}))
vi.mock('@/lib/with-auth', () => ({
  withAuth: async (run: (ctx: { organizationId: string }) => Promise<unknown>) => ({
    success: true,
    data: await run({ organizationId: 'org-1' }),
  }),
}))

import { getWorkOrderRows } from '@/features/vehicles/Actions/getWorkOrderRows'

async function selected() {
  findMany.mockClear()
  await getWorkOrderRows({})
  const args = findMany.mock.calls[0]?.[0]
  expect(args).not.toHaveProperty('include')
  return args?.select ?? {}
}

describe('work order list columns', () => {
  it('leaves out the invoice snapshot, notes and description', async () => {
    const select = await selected()
    for (const heavy of [
      'issuedData',
      'description',
      'diagnosticNotes',
      'invoiceNotes',
      'warrantyNotes',
      'parts',
      'taxComponents',
    ]) {
      expect(select, heavy).not.toHaveProperty(heavy)
    }
  })

  it('keeps every column the list shows and sorts by', async () => {
    const select = await selected()
    for (const shown of [
      'id',
      'title',
      'type',
      'status',
      'totalAmount',
      'cost',
      'serviceDate',
      'startDateTime',
      'promisedAt',
      'updatedAt',
      'techName',
      'invoiceNumber',
      'customerReference',
      'customStatus',
      'customer',
      'vehicle',
    ]) {
      expect(select, shown).toHaveProperty(shown)
    }
  })
})
