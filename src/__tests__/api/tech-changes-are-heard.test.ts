/**
 * @vitest-environment node
 *
 * What a technician does on the phone has to reach the same places as the same
 * thing done at the desk: the calendar, the bookkeeping and the webhooks all
 * follow the events the log sends out. A job completed in the bay used to
 * change on every screen here and nowhere else.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const notifyIntegrations = vi.hoisted(() => vi.fn(async (_input: unknown) => undefined))
const dispatchWebhookEvent = vi.hoisted(() => vi.fn(async (_input: unknown) => undefined))
vi.mock('@/features/integrations/Lib/events', () => ({ notifyIntegrations }))
vi.mock('@/features/webhooks/Lib/dispatcher', () => ({ dispatchWebhookEvent }))

const world = vi.hoisted(() => ({ job: null as Record<string, unknown> | null }))

vi.mock('@/lib/db', () => {
  const db = {
    auditLog: { create: vi.fn(async (_args: { data: Record<string, unknown> }) => ({})) },
    serviceRecord: {
      findFirst: vi.fn(async () => world.job),
      update: vi.fn(async () => ({ id: 'job-1', diagnosticNotes: 'Noted' })),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
    serviceLabor: {
      create: vi.fn(async () => ({ id: 'lab-1' })),
      aggregate: vi.fn(async () => ({ _sum: { total: 100 } })),
      findMany: vi.fn(async () => []),
    },
    servicePart: {
      create: vi.fn(async () => ({ id: 'part-1' })),
      aggregate: vi.fn(async () => ({ _sum: { total: 0 } })),
    },
    vehicleFinding: {
      create: vi.fn(async () => ({ id: 'finding-1', description: 'Worn belt' })),
    },
    technician: { findFirst: vi.fn(async () => ({ name: 'Andy' })) },
    appSetting: {
      findFirst: vi.fn(async () => ({ value: 'false' })),
      findUnique: vi.fn(async () => ({ value: 'false' })),
      findMany: vi.fn(async () => []),
    },
    $transaction: vi.fn(async (run: (tx: unknown) => unknown) => run(db)),
  }
  return { db }
})
vi.mock('@/lib/document-lock.server', () => ({
  assertInvoiceEditable: vi.fn(async () => undefined),
}))
vi.mock('@/lib/workshop-timezone', () => ({
  workshopDateSettings: async () => ({ dateFormat: 'yyyy-MM-dd', timeZone: 'Pacific/Auckland' }),
}))
vi.mock('@/features/meters/Lib/requiredMeters.server', () => ({
  missingRequiredMeters: vi.fn(async () => []),
  requiredMetersRefusal: vi.fn(),
}))
vi.mock('@/features/time-tracking/Lib/timeEntries', () => ({
  stopJobClocks: vi.fn(async () => []),
}))
vi.mock('@/lib/with-api-auth', async () => {
  const actual = await vi.importActual<typeof import('@/lib/with-api-auth')>('@/lib/with-api-auth')
  return {
    ...actual,
    withApiAuth: vi.fn(async (_request: Request, handler: (ctx: object) => Promise<Response>) =>
      handler({
        userId: 'user-1',
        organizationId: 'org-1',
        technicianIds: ['tech-1'],
        isAdmin: false,
      })
    ),
  }
})

import { db } from '@/lib/db'
import { POST as addFinding } from '@/app/api/v1/tech/jobs/[id]/findings/route'
import { POST as addLabor } from '@/app/api/v1/tech/jobs/[id]/labor/route'
import { POST as addNote } from '@/app/api/v1/tech/jobs/[id]/notes/route'
import { POST as addPart } from '@/app/api/v1/tech/jobs/[id]/parts/route'
import { PATCH as setStatus } from '@/app/api/v1/tech/jobs/[id]/status/route'

type Route = (request: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>

async function call(route: Route, body: unknown) {
  const response = await route(
    new Request('https://app.test/api/v1/tech/jobs/job-1', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: 'job-1' }) }
  )
  // Hearing is fire and forget, so give it a moment to have happened.
  await new Promise((resolve) => setTimeout(resolve, 10))
  return response
}

beforeEach(() => {
  vi.clearAllMocks()
  world.job = {
    id: 'job-1',
    status: 'in-progress',
    title: 'Brake service',
    invoiceNumber: 'WO-1',
    vehicleId: 'veh-1',
    vehicle: null,
    startDateTime: null,
    endDateTime: null,
    diagnosticNotes: null,
    taxRate: 25,
    taxInclusive: false,
    taxComponents: null,
    discountType: null,
    discountValue: 0,
  }
})

describe('a change made in the technician app', () => {
  it.each([
    ['completing the job', setStatus, { status: 'completed' }, 'service.status'],
    ['a line of work', addLabor, { hours: 1 }, 'service.update'],
    ['a part', addPart, { name: 'Brake pads', quantity: 1 }, 'service.update'],
    ['a note', addNote, { note: 'Pads worn' }, 'service.update'],
  ] as const)('is heard by integrations and webhooks: %s', async (_what, route, body, event) => {
    const response = await call(route as Route, body)
    expect(response.ok).toBe(true)
    expect(notifyIntegrations.mock.calls).toEqual([
      [{ event, organizationId: 'org-1', entity: 'ServiceRecord', entityId: 'job-1' }],
    ])
    expect(dispatchWebhookEvent).toHaveBeenCalledTimes(1)
    // And stands in the log under the person who did it.
    expect(vi.mocked(db.auditLog.create).mock.calls[0][0].data).toMatchObject({
      userId: 'user-1',
      action: event,
      entityId: 'job-1',
    })
  })

  it('is heard by webhooks: something the technician noticed', async () => {
    const response = await call(addFinding, { description: 'Worn belt' })
    expect(response.status).toBe(201)
    expect(dispatchWebhookEvent.mock.calls[0][0]).toMatchObject({
      event: 'finding.create',
      entityId: 'finding-1',
      data: { findingId: 'finding-1', vehicleId: 'veh-1' },
    })
  })

  it('is not announced for a job that is not theirs', async () => {
    world.job = null
    expect((await call(setStatus, { status: 'completed' })).status).toBe(404)
    expect(notifyIntegrations).not.toHaveBeenCalled()
  })
})
