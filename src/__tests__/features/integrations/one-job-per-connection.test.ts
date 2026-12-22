// @vitest-environment node
/**
 * The cron looks for due jobs every minute, and a minute can end while the
 * last look is still working through its list. Two jobs of one connection
 * running side by side both ask the ledger for a customer it does not have
 * yet, and both create it. So a connection's jobs take turns, while another
 * connection's do not wait for them.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Job = { id: string; connectionId: string; status: string }

const s = vi.hoisted(() => ({ jobs: [] as { id: string; connectionId: string; status: string }[] }))

vi.mock('@/lib/db', () => ({
  db: {
    integrationJob: {
      findMany: vi.fn(
        async ({ where, take }: { where: { connectionId?: { notIn: string[] } }; take: number }) =>
          s.jobs
            .filter(
              (j) => j.status === 'queued' && !where.connectionId?.notIn.includes(j.connectionId)
            )
            .slice(0, take)
            .map((j) => ({ ...j, organizationId: 'org' }))
      ),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        const job = s.jobs.find((j) => j.id === where.id)
        return job
          ? { ...job, organizationId: 'org', kind: 'push', attempts: 0, maxAttempts: 5 }
          : null
      }),
      updateMany: vi.fn(async ({ where }: { where: { id: string } }) => {
        const job = s.jobs.find((j) => j.id === where.id && j.status === 'queued')
        if (job) job.status = 'running'
        return { count: job ? 1 : 0 }
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Partial<Job> }) => {
        const job = s.jobs.find((j) => j.id === where.id)
        if (job && data.status) job.status = data.status
        return {}
      }),
    },
    integrationConnection: {
      findUnique: vi.fn(async () => ({ connectorId: 'fiken', organizationId: 'org' })),
      update: vi.fn(async () => ({})),
    },
  },
}))
vi.mock('@/integrations/registry', () => ({ getManifest: () => ({ id: 'fiken' }) }))
vi.mock('@/lib/features', () => ({ getFeatures: vi.fn(async () => ({})) }))
vi.mock('@/features/integrations/Lib/plan', () => ({ connectorAllowed: () => true }))
vi.mock('@/features/integrations/Lib/connections', () => ({
  loadConnection: vi.fn(async (connectionId: string, { jobId }: { jobId: string }) => ({
    status: 'active',
    ctx: { connectionId, jobId },
    server: { jobs: { push: handler } },
  })),
  setConnectionStatus: vi.fn(),
  writeLog: vi.fn(),
}))

import { runDueJobs, runJob } from '@/features/integrations/Lib/jobs'

let started: string[]
let open: Map<string, () => void>
const handler = async (ctx: { jobId: string }) => {
  started.push(ctx.jobId)
  await new Promise<void>((resolve) => open.set(ctx.jobId, resolve))
}
/** Let everything that can go on without a ledger's answer go on. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 5))
const answer = async (jobId: string) => {
  open.get(jobId)?.()
  await settle()
}
const queued = (id: string, connectionId: string): Job => ({ id, connectionId, status: 'queued' })

beforeEach(() => {
  started = []
  open = new Map()
})

describe('integration jobs', () => {
  it('never run two at a time for one connection, whichever tick picks them up', async () => {
    s.jobs = [queued('a1', 'a'), queued('a2', 'a')]
    const first = runDueJobs()
    await settle()
    const second = runDueJobs()
    await settle()
    expect(started).toEqual(['a1'])

    await answer('a1')
    expect(started).toEqual(['a1', 'a2'])
    await answer('a2')
    await Promise.all([first, second])
    expect(s.jobs.map((j) => j.status)).toEqual(['done', 'done'])
  })

  it('do not make another connection wait, even behind a full batch', async () => {
    s.jobs = [queued('a1', 'a'), queued('a2', 'a'), queued('b1', 'b')]
    const first = runDueJobs(2)
    await settle()
    const second = runDueJobs(2)
    await settle()
    expect(started).toEqual(['a1', 'b1'])

    await answer('b1')
    await answer('a1')
    await answer('a2')
    await Promise.all([first, second])
  })

  it('wait their turn when somebody presses a button while one is running', async () => {
    s.jobs = [queued('a1', 'a')]
    const tick = runDueJobs()
    await settle()
    s.jobs.push(queued('a2', 'a'))
    const pressed = runJob('a2')
    await settle()
    expect(started).toEqual(['a1'])

    await answer('a1')
    expect(started).toEqual(['a1', 'a2'])
    await answer('a2')
    await Promise.all([tick, pressed])
  })
})
