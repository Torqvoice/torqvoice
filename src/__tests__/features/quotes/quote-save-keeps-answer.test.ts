/**
 * Saving a quote never takes back what happened to it meanwhile.
 *
 * The page sent the status it was opened with along with every autosave, and
 * the save wrote it: a quote the customer had accepted by its link went back to
 * "sent", and one converted in another tab could be converted again. The page
 * now sends a status only when somebody picked one, and since a tab opened
 * before that still sends it, the save leaves a settled quote's status alone
 * and keeps the rest of the edit.
 */
import { cleanup, renderHook, act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/cached-session', () => ({
  getCachedSession: vi.fn(async () => ({ user: { id: 'user-1', email: 'a@example.com' } })),
  getCachedMembership: vi.fn(async () => ({
    organizationId: 'org-1',
    role: 'owner',
    roleId: null,
    customRole: null,
  })),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => '/quotes/q-1',
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() } }))
vi.mock('@/components/confirm-dialog', () => ({ useConfirm: () => vi.fn(async () => true) }))
const modalOpen = vi.fn()
vi.mock('@/components/glass-modal', () => ({ useGlassModal: () => ({ open: modalOpen }) }))

type Row = Record<string, unknown>
const store = vi.hoisted(() => ({ row: {} as Record<string, unknown> }))

/** What the page saves goes through the real actions, to one quote kept here. */
vi.mock('@/lib/db', () => {
  const quote = {
    findFirst: vi.fn(async () => ({ ...store.row })),
    update: vi.fn(async ({ data }: { data: Row }) => {
      for (const [key, value] of Object.entries(data)) {
        if (value !== undefined) store.row[key] = value
      }
      return { ...store.row }
    }),
    updateMany: vi.fn(async ({ where, data }: { where: Row; data: Row }) => {
      const not = (where.status as { notIn?: string[] } | undefined)?.notIn ?? []
      if (not.includes(store.row.status as string)) return { count: 0 }
      Object.assign(store.row, data)
      return { count: 1 }
    }),
  }
  const lines = { deleteMany: vi.fn(), createMany: vi.fn(), findMany: vi.fn(async () => []) }
  const db = {
    user: { findUnique: vi.fn(async () => ({ isSuperAdmin: false })) },
    appSetting: { findMany: vi.fn(async () => []) },
    auditLog: { create: vi.fn() },
    quote,
    quotePart: lines,
    quoteLabor: lines,
    quoteEquipment: { deleteMany: vi.fn() },
    $transaction: vi.fn(async (fn: (tx: unknown) => unknown) => fn(db)),
  }
  return { db }
})

import { db } from '@/lib/db'
import { updateQuote } from '@/features/quotes/Actions/quoteActions'
import { useQuoteFormState } from '@/features/quotes/Components/useQuoteFormState'

beforeEach(() => {
  modalOpen.mockClear()
  store.row = {
    id: 'q-1',
    organizationId: 'org-1',
    title: 'Brakes',
    description: null,
    status: 'sent',
    customerId: null,
    vehicleId: null,
    subtotal: 0,
    discountAmount: 0,
    taxRate: 0,
    taxInclusive: false,
    taxComponents: null,
  }
})

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
})

describe('the save, sent a status by a tab opened before', () => {
  it.each([
    'accepted',
    'changes_requested',
    'rejected',
    'converted',
  ])('leaves a quote that is %s as it is and keeps the edit', async (status) => {
    store.row.status = status
    const result = await updateQuote({ id: 'q-1', title: 'Brakes, front', status: 'sent' })
    expect(result.success).toBe(true)
    expect(result.data).toMatchObject({ status, title: 'Brakes, front' })
    expect(store.row).toMatchObject({ status, title: 'Brakes, front' })
  })

  it('leaves an answer that arrives while it is saving', async () => {
    vi.mocked(db.quote.findFirst).mockImplementation((async () => {
      const read = { ...store.row }
      // Read as sent; accepted before the write.
      store.row.status = 'accepted'
      return read
    }) as never)
    await updateQuote({ id: 'q-1', title: 'Brakes', status: 'draft' })
    vi.mocked(db.quote.findFirst).mockImplementation((async () => ({ ...store.row })) as never)
    expect(store.row.status).toBe('accepted')
  })

  it('still moves a quote nobody has answered', async () => {
    await updateQuote({ id: 'q-1', title: 'Brakes', status: 'rejected' })
    expect(store.row.status).toBe('rejected')
  })
})

/** The quote page as it was opened, with the form it submits through. */
function quotePage() {
  const opened = {
    ...store.row,
    customer: null,
    vehicle: null,
    partItems: [],
    laborItems: [],
    discountType: 'none',
    discountValue: 0,
    description: '',
    notes: '',
    validUntil: null,
  }
  const hook = renderHook(() =>
    useQuoteFormState({
      quote: opened as never,
      currencyCode: 'GBP',
      defaultTaxRate: 0,
      taxEnabled: true,
      defaultLaborRate: 0,
      t: (key: string) => key,
    })
  )
  const form = document.createElement('form')
  form.innerHTML = '<input name="title" value="Brakes, front" />'
  form.requestSubmit = () => {
    void hook.result.current.handleSubmit({
      preventDefault: () => undefined,
      currentTarget: form,
    } as unknown as React.FormEvent<HTMLFormElement>)
  }
  document.body.appendChild(form)
  ;(hook.result.current.formRef as { current: HTMLFormElement | null }).current = form
  const save = () => act(async () => void (await hook.result.current.saveNow()))
  const pick = (status: string) => act(async () => void hook.result.current.changeStatus(status))
  return { hook, save, pick }
}

describe('the quote page', () => {
  it('sends no status with an edit of something else', async () => {
    const update = vi.mocked(db.quote.updateMany)
    const page = quotePage()
    // Set back to draft in another tab since: not a settled status, so only
    // the page keeping quiet leaves it alone.
    store.row.status = 'draft'
    update.mockClear()
    await page.save()
    expect(store.row).toMatchObject({ status: 'draft', title: 'Brakes, front' })
    expect(update).not.toHaveBeenCalled()
  })

  it('saves a status picked on it, once', async () => {
    const page = quotePage()
    await page.pick('rejected')
    await page.save()
    expect(store.row).toMatchObject({ status: 'rejected', title: 'Brakes, front' })
    store.row.status = 'sent'
    await page.save()
    expect(store.row.status).toBe('sent')
  })

  it('takes an accepted quote back to draft when that is what is picked', async () => {
    store.row.status = 'accepted'
    const page = quotePage()
    await page.pick('draft')
    await page.save()
    expect(store.row).toMatchObject({ status: 'draft', title: 'Brakes, front' })
    expect(modalOpen).not.toHaveBeenCalled()
  })

  it('does not undo an answer it has not shown yet', async () => {
    const page = quotePage()
    store.row.status = 'accepted'
    await page.pick('draft')
    await page.save()
    expect(store.row).toMatchObject({ status: 'accepted', title: 'Brakes, front' })
  })
})
