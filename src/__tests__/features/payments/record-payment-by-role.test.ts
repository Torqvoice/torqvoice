/**
 * Who may write a payment down. Whoever may change a job could already mark
 * its invoice paid, and was refused when they tried to say how much came in
 * and how. Recording follows the job now; taking a payment away again, and
 * writing off part of the invoice, still need the billing rights.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { EVERYBODY, PEOPLE, type Person } from '../../helpers/roles'

vi.mock('@/lib/cached-session', () => ({
  getCachedSession: vi.fn(),
  getCachedMembership: vi.fn(),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/audit', () => ({ logAudit: async () => undefined }))
vi.mock('@/lib/db', () => ({
  db: {
    user: { findUnique: vi.fn() },
    serviceRecord: { findFirst: vi.fn() },
    payment: { findFirst: vi.fn() },
  },
}))

import { getCachedMembership, getCachedSession } from '@/lib/cached-session'
import { db } from '@/lib/db'
import { canTakePayments } from '@/lib/billing-access'
import { createPayment, deletePayment } from '@/features/payments/Actions/paymentActions'
import { acceptLessPayment } from '@/features/payments/Actions/acceptLessPayment'

function actAs(person: Person) {
  vi.mocked(getCachedMembership).mockResolvedValue(PEOPLE[person] as never)
}

/** Past the door the job is not there, which is as far as this file looks. */
const letIn = async (call: () => Promise<{ success: boolean; forbidden?: boolean }>) =>
  (await call()).forbidden !== true

const isAdmin = (person: Person) =>
  person === 'owner' || person === 'admin' || person === 'custom full access'

const RECORDS: Person[] = [
  'owner',
  'admin',
  'custom full access',
  'standard desk',
  'standard technician',
]
const DELETES: Person[] = ['owner', 'admin', 'custom full access']

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(getCachedSession).mockResolvedValue({ user: { id: 'user-1' } } as never)
  vi.mocked(db.user.findUnique).mockResolvedValue({ isSuperAdmin: false } as never)
  vi.mocked(db.serviceRecord.findFirst).mockResolvedValue(null)
  vi.mocked(db.payment.findFirst).mockResolvedValue(null)
})

describe('recording a payment on a job', () => {
  it.each(EVERYBODY)('%s', async (person) => {
    actAs(person)
    const may = RECORDS.includes(person)
    expect(
      await letIn(() =>
        createPayment({ serviceRecordId: 'job-1', amount: 100, date: '2026-11-24', method: 'card' })
      )
    ).toBe(may)
    // The button is there for exactly the people the action accepts.
    expect(await canTakePayments({ userId: 'user-1', isAdmin: isAdmin(person) })).toBe(may)
  })

  it('still opens for a bookkeeper who may not change jobs', async () => {
    vi.mocked(getCachedMembership).mockResolvedValue({
      ...PEOPLE['view-only'],
      customRole: { isAdmin: false, permissions: [{ action: 'create', subject: 'billing' }] },
    } as never)
    expect(
      await letIn(() =>
        createPayment({ serviceRecordId: 'job-1', amount: 100, date: '2026-11-24', method: 'card' })
      )
    ).toBe(true)
    // Settling for less changes what the invoice says, which is the job's.
    expect(await letIn(() => acceptLessPayment({ serviceRecordId: 'job-1', amount: 100 }))).toBe(
      false
    )
  })
})

describe('accepting less than the invoice says', () => {
  const accept = () => letIn(() => acceptLessPayment({ serviceRecordId: 'job-1', amount: 100 }))

  it.each(EVERYBODY)('%s', async (person) => {
    actAs(person)
    expect(await accept()).toBe(isAdmin(person))
  })

  it('opens for a role that may both bill and change the job', async () => {
    vi.mocked(getCachedMembership).mockResolvedValue({
      ...PEOPLE['view-only'],
      customRole: {
        isAdmin: false,
        permissions: [
          { action: 'create', subject: 'billing' },
          { action: 'update', subject: 'services' },
        ],
      },
    } as never)
    expect(await accept()).toBe(true)
  })
})

describe('deleting a payment', () => {
  it.each(EVERYBODY)('%s', async (person) => {
    actAs(person)
    expect(await letIn(() => deletePayment('pay-1'))).toBe(DELETES.includes(person))
  })
})
