/**
 * Marking an invoice paid by hand is told on, like a recorded payment.
 *
 * It wrote nothing to the audit log, and the bookkeeping system heard of it
 * only when it was also the first time the invoice was issued: one already
 * sent, then marked as paid, stayed unpaid in the books. The announcement is
 * the event every connector with "marked as paid settles the invoice" listens
 * for.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { IntlMessageFormat } from 'intl-messageformat'
import audit from '../../../../messages/en/audit.json'

vi.mock('@/lib/cached-session', () => ({
  getCachedSession: vi.fn(),
  getCachedMembership: vi.fn(),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/audit', () => ({
  logAudit: vi.fn(),
  auditDetails: (key: string, params?: Record<string, string | number>) => ({ key, params }),
}))
vi.mock('@/features/invoices/Lib/issueInvoice', () => ({
  issueInvoice: vi.fn().mockResolvedValue(false),
}))
vi.mock('@/lib/db', () => ({
  db: {
    user: { findUnique: vi.fn() },
    appSetting: { findMany: vi.fn() },
    serviceRecord: { findFirst: vi.fn(), update: vi.fn() },
  },
}))

import { getCachedMembership, getCachedSession } from '@/lib/cached-session'
import { db } from '@/lib/db'
import { logAudit } from '@/lib/audit'
import { toggleManuallyPaid } from '@/features/vehicles/Actions/serviceActions'
import { listManifests } from '@/integrations/registry'

function invoice(fields: Record<string, unknown>) {
  vi.mocked(db.serviceRecord.findFirst).mockResolvedValue({
    id: 'rec-1',
    vehicleId: null,
    title: 'Brake service',
    invoiceNumber: 'INV-1001',
    status: 'completed',
    sentAt: new Date('2026-11-01T10:00:00Z'),
    issuedAt: new Date('2026-11-01T10:00:00Z'),
    manuallyPaid: false,
    editUnlockedAt: null,
    totalAmount: 100,
    cost: 0,
    payments: [],
    ...fields,
  } as any)
}

type Logged = {
  action: string
  entity: string
  entityId: string
  details: { key: keyof typeof audit.summary; params: Record<string, string> }
}
const logged = () => vi.mocked(logAudit).mock.calls.map((c) => c[1] as unknown as Logged)
const sentence = (event: Logged) =>
  new IntlMessageFormat(audit.summary[event.details.key], 'en').format(event.details.params)

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(getCachedSession).mockResolvedValue({ user: { id: 'user-1' } } as any)
  vi.mocked(getCachedMembership).mockResolvedValue({
    organizationId: 'org-1',
    role: 'owner',
    roleId: null,
    customRole: null,
  } as any)
  vi.mocked(db.user.findUnique).mockResolvedValue({ isSuperAdmin: false } as any)
  vi.mocked(db.appSetting.findMany).mockResolvedValue([])
})

describe('marking an invoice paid by hand', () => {
  it('is in the audit log, by the invoice number', async () => {
    invoice({})
    expect((await toggleManuallyPaid('rec-1')).success).toBe(true)
    expect(logged().map(sentence)).toEqual(['Marked service INV-1001 as paid'])
  })

  it('and so is taking the mark off again', async () => {
    invoice({ manuallyPaid: true, invoiceNumber: null })
    expect((await toggleManuallyPaid('rec-1')).success).toBe(true)
    expect(logged().map(sentence)).toEqual(['Marked service Brake service as unpaid'])
  })

  it('reaches the bookkeeping connectors for an invoice sent before it was paid', async () => {
    invoice({})
    await toggleManuallyPaid('rec-1')

    const [event] = logged()
    expect(event).toMatchObject({ entity: 'ServiceRecord', entityId: 'rec-1' })
    const settling = listManifests().filter((c) =>
      c.settings?.some((field) => field.key === 'manualPaidAsPayment')
    )
    expect(settling.length).toBeGreaterThan(0)
    for (const connector of settling) {
      expect(connector.subscriptions?.map((s) => s.event)).toContain(event.action)
    }
  })

  it('is not announced when it was refused', async () => {
    invoice({ status: 'cancelled' })
    expect((await toggleManuallyPaid('rec-1')).success).toBe(false)
    expect(logAudit).not.toHaveBeenCalled()
  })
})
