/**
 * An invoice that went out as an e-invoice, as the job shows it: where it
 * and any credit note stand, with the XML to download; the cancel dialog
 * saying a credit note follows; and the invoice locked against changes no
 * unlock can undo, because the buyer already has it in their books.
 */
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const getJobEInvoices = vi.fn()
const resendEInvoice = vi.fn()

class NoResize {
  observe = vi.fn()
  unobserve = vi.fn()
  disconnect = vi.fn()
}
vi.stubGlobal('ResizeObserver', NoResize)

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('@/features/einvoice/Actions/eInvoiceActions', () => ({
  getJobEInvoices: async (id: string) => getJobEInvoices(id),
  resendEInvoice: async (id: string) => resendEInvoice(id),
}))
vi.mock('@/lib/db', () => ({
  db: {
    serviceRecord: { findFirst: vi.fn() },
    appSetting: { findMany: vi.fn().mockResolvedValue([]) },
  },
}))

import { db } from '@/lib/db'
import { ConfirmProvider } from '@/components/confirm-dialog'
import { DocumentLockBanner } from '@/components/document-lock-banner'
import { EInvoiceStatusLines } from '@/features/einvoice/Components/EInvoiceStatusLines'
import { useCancelNotices } from '@/features/einvoice/Components/useCancelNotices'
import { CancelInvoiceDialog } from '@/features/vehicles/Components/service-page/CancelInvoiceDialog'
import type { JobEInvoice } from '@/features/einvoice/Actions/eInvoiceActions'
import { getInvoiceLockState } from '@/lib/document-lock.server'

const renderLines = (ui: React.ReactElement) => render(<ConfirmProvider>{ui}</ConfirmProvider>)

const row = (over: Partial<JobEInvoice>): JobEInvoice => ({
  id: 'e1',
  kind: 'invoice',
  number: '2027-1043',
  status: 'delivered',
  detail: null,
  buyerPeppolId: '0192:910142542',
  buyerName: 'Fjordflåten Transport AS',
  amount: 1250,
  currency: 'NOK',
  at: '2027-01-14T10:41:00.000Z',
  ...over,
})

beforeEach(() => vi.clearAllMocks())

describe('the e-invoice lines on a job', () => {
  it('says the invoice was delivered, to whom, with the XML to download', () => {
    renderLines(
      <EInvoiceStatusLines
        recordId="job1"
        rows={[row({})]}
        onChanged={vi.fn()}
        onSendByEmail={vi.fn()}
      />
    )
    expect(
      screen.getByText(/E-invoice delivered to Fjordflåten Transport AS on/)
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Download XML' })).toHaveAttribute(
      'href',
      '/api/protected/services/job1/einvoices/e1'
    )
  })

  it('gives a refused invoice the reason and a way to send it by email', () => {
    const onSendByEmail = vi.fn()
    renderLines(
      <EInvoiceStatusLines
        recordId="job1"
        rows={[row({ status: 'failed', detail: 'Unknown buyer reference' })]}
        onChanged={vi.fn()}
        onSendByEmail={onSendByEmail}
      />
    )
    expect(screen.getByText('E-invoice not delivered: Unknown buyer reference')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Send by email' }))
    expect(onSendByEmail).toHaveBeenCalled()
  })

  it('lets a credit note that did not go out be sent again', async () => {
    resendEInvoice.mockResolvedValue({
      success: true,
      data: { outcome: 'sent', id: 'c1', status: 'sending', detail: null },
    })
    const onChanged = vi.fn()
    renderLines(
      <EInvoiceStatusLines
        recordId="job1"
        rows={[
          row({}),
          row({
            id: 'c1',
            kind: 'creditNote',
            number: 'CN-1001',
            status: 'failed',
            detail: 'Timeout',
          }),
        ]}
        onChanged={onChanged}
        onSendByEmail={vi.fn()}
      />
    )
    expect(screen.getByText('Credit note CN-1001 not delivered: Timeout')).toBeInTheDocument()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    })
    expect(resendEInvoice).toHaveBeenCalledWith('c1')
    expect(onChanged).toHaveBeenCalled()
  })

  it('says in words why it may not have gone, and asks before sending the same one again', async () => {
    resendEInvoice.mockResolvedValue({
      success: true,
      data: { outcome: 'sent', id: 'e1', status: 'sending', detail: null },
    })
    renderLines(
      <EInvoiceStatusLines
        recordId="job1"
        rows={[row({ status: 'uncertain', detail: 'code:unreachable' })]}
        onChanged={vi.fn()}
        onSendByEmail={vi.fn()}
      />
    )
    expect(
      screen.getByText(
        'Not known whether the e-invoice reached the access point: the access point did not answer in time, or the connection broke.'
      )
    ).toBeInTheDocument()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Send again' }))
    })
    expect(
      screen.getByText(/Only do this if Fjordflåten Transport AS does not have it/)
    ).toBeInTheDocument()
    expect(resendEInvoice).not.toHaveBeenCalled()
  })

  it('says so when Try again sends nothing, instead of stopping without a word', async () => {
    const failedCredit = row({
      id: 'c1',
      kind: 'creditNote',
      number: 'CN-1001',
      status: 'failed',
      detail: 'Timeout',
    })
    const onChanged = vi.fn()
    renderLines(
      <EInvoiceStatusLines
        recordId="job1"
        rows={[row({}), failedCredit]}
        onChanged={onChanged}
        onSendByEmail={vi.fn()}
      />
    )
    // No answer at all.
    resendEInvoice.mockRejectedValueOnce(new Error('network'))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    })
    expect(toast.error).toHaveBeenLastCalledWith('It was not sent again. Try again in a moment.')
    // Refused by the server, in its words.
    resendEInvoice.mockResolvedValueOnce({ success: false, error: 'Insufficient permissions' })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    })
    expect(toast.error).toHaveBeenLastCalledWith('Insufficient permissions')
    // Taken by another tab first.
    resendEInvoice.mockResolvedValueOnce({ success: true, data: null })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    })
    expect(toast.error).toHaveBeenLastCalledWith('It was not sent again. Try again in a moment.')
    expect(onChanged).toHaveBeenCalledTimes(3)
  })

  it('shows nothing for a job never sent as an e-invoice', () => {
    const { container } = renderLines(
      <EInvoiceStatusLines recordId="job1" rows={[]} onChanged={vi.fn()} onSendByEmail={vi.fn()} />
    )
    expect(container).toBeEmptyDOMElement()
  })
})

describe('what cancelling says about the credit note', () => {
  const notices = () => renderHook(() => useCancelNotices()).result.current

  it('warns, not confirms, when it is not known whether the credit note went', () => {
    notices().creditNote({ number: 'CN-1001', status: 'uncertain', detail: 'code:unreachable' })
    expect(toast.success).not.toHaveBeenCalled()
    expect(toast.warning).toHaveBeenCalledWith(
      'The invoice is cancelled, but it is not known whether credit note CN-1001 reached the access point: the access point did not answer in time, or the connection broke. Check the job before sending it again.'
    )
  })

  it('confirms one the access point accepted, and reports one it refused', () => {
    notices().creditNote({ number: 'CN-1001', status: 'sending', detail: null })
    expect(toast.success).toHaveBeenCalledWith('Credit note CN-1001 sent to the buyer')
    notices().creditNote({ number: 'CN-1002', status: 'failed', detail: 'Unknown receiver' })
    expect(toast.error).toHaveBeenCalledWith(
      'The invoice is cancelled, but credit note CN-1002 was not delivered: Unknown receiver'
    )
  })

  it('words a cancel refused while the invoice is still being sent', () => {
    expect(notices().refusal('code:einvoiceSending')).toBe(
      'The e-invoice is still being sent. Cancel again in a moment, once it has gone.'
    )
    expect(notices().refusal('This invoice is already cancelled')).toBeNull()
  })
})

describe('cancelling an invoice that went as an e-invoice', () => {
  it('says a credit note for the full amount goes to the buyer', () => {
    render(
      <CancelInvoiceDialog
        open
        onOpenChange={vi.fn()}
        invoiceNumber="2027-1043"
        paid={0}
        creditNote={{ buyerName: 'Fjordflåten Transport AS', amount: 1250 }}
        onConfirm={vi.fn()}
      />
    )
    expect(screen.getByTestId('cancel-invoice-credit-note')).toHaveTextContent(
      /goes to Fjordflåten Transport AS as an e-invoice, reversing invoice 2027-1043 in their books/
    )
    expect(screen.getByTestId('cancel-invoice-credit-note')).toHaveTextContent(/1,250\.00/)
  })

  it('says nothing about a credit note for an invoice that went by email', () => {
    render(
      <CancelInvoiceDialog
        open
        onOpenChange={vi.fn()}
        invoiceNumber="2027-1043"
        paid={0}
        onConfirm={vi.fn()}
      />
    )
    expect(screen.queryByTestId('cancel-invoice-credit-note')).toBeNull()
  })
})

describe('the lock on an e-invoiced invoice', () => {
  it('locks it whatever the lock setting says, and offers no unlock', async () => {
    vi.mocked(db.serviceRecord.findFirst).mockResolvedValue({
      status: 'completed',
      sentAt: new Date(),
      manuallyPaid: false,
      totalAmount: 1250,
      cost: 0,
      editUnlockedAt: new Date(),
      payments: [],
      eInvoices: [{ id: 'e1' }],
    } as never)
    const state = await getInvoiceLockState('job1', 'org1')
    expect(state).toEqual({ locked: true, reason: 'einvoiced', unlockedAt: null })

    render(
      <ConfirmProvider>
        <DocumentLockBanner state={state} kind="invoice" canUnlock onSetUnlocked={vi.fn()} />
      </ConfirmProvider>
    )
    expect(
      screen.getByText('This invoice is locked because it went to the buyer as an e-invoice')
    ).toBeInTheDocument()
    expect(
      screen.getByText(/cancel the invoice: a credit note goes to the buyer the same way/)
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Unlock/ })).toBeNull()
  })

  it('leaves an invoice without an e-invoice to the lock setting, as before', async () => {
    vi.mocked(db.serviceRecord.findFirst).mockResolvedValue({
      status: 'completed',
      sentAt: new Date(),
      manuallyPaid: false,
      totalAmount: 1250,
      cost: 0,
      editUnlockedAt: null,
      payments: [],
      eInvoices: [],
    } as never)
    expect(await getInvoiceLockState('job1', 'org1')).toEqual({
      locked: false,
      reason: null,
      unlockedAt: null,
    })
  })
})
