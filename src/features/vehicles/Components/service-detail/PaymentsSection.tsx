'use client'

import { type ReactNode, useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { DateInput } from '@/components/ui/date-input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Check, CircleCheck, CreditCard, Loader2, Plus, Trash2, X } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { useFormatCurrency } from '@/components/currency-settings-context'
import { useViewerRights } from '@/components/viewer-rights-context'
import { useFormatDate } from '@/lib/use-format-date'
import { useDateSettings } from '@/components/date-settings-context'
import { workshopTodayKey } from '@/lib/workshop-datetime'
import { useServiceLabels } from '../../Lib/useServiceLabels'
import { paymentStatusColors } from './types'
import type { Payment } from './types'
import { useModernWorkOrder } from '@/components/work-order-layout-context'
import { paymentBalanceDue } from '@/features/payments/Lib/balanceDue'
import { roundMoney } from '@/lib/money'
import { useLastPaymentMethod } from '@/features/payments/Lib/useLastPaymentMethod'
import { isRefund, paymentMethodLabel } from '@/features/payments/Lib/paymentMethod'
import { cn } from '@/lib/utils'

interface PaymentsSectionProps {
  payments: Payment[]
  paymentStatus: string
  manuallyPaid: boolean
  totalPaid: number
  displayTotal: number
  balanceDue: number
  currencyCode: string
  onCreatePayment: (data: {
    amount: number
    date: string
    method: string
    note?: string
  }) => Promise<boolean>
  onDeletePayment: (id: string) => void
  onTogglePaid: () => void
  paymentLoading: boolean
  deletingPayment: string | null
  /**
   * Bumped by something elsewhere on the page that wants a payment taken (the
   * bar along the bottom of the overhauled page): the form opens and is
   * brought into view. The number only has to change; its value means nothing.
   */
  openFormSignal?: number
  /** One more way to be paid, drawn beside "Record payment": the pay code. */
  extraAction?: ReactNode
  /**
   * The invoice was cancelled: nothing is owed and nothing more is taken, so
   * the balance and the ways to pay give way to a line that says so. What
   * came in, and any refund, stay listed.
   */
  cancelled?: boolean
  /**
   * Settles the invoice for less than its total ("Accept less"): the amount
   * the customer paid in the end becomes the total and the rest of it is
   * recorded as a payment. Left out where the invoice cannot be changed (a
   * locked one), and then the link is not drawn.
   */
  onAcceptLess?: (data: {
    amount: number
    date: string
    method: string
    note?: string
  }) => Promise<boolean>
  /** False for somebody who may read the payments and not add one. */
  canRecord?: boolean
  /** False for somebody who may not change the job: marking it paid is a change to it. */
  canMarkPaid?: boolean
}

export function PaymentsSection({
  payments,
  paymentStatus,
  manuallyPaid,
  totalPaid,
  displayTotal,
  balanceDue,
  currencyCode,
  onCreatePayment,
  onDeletePayment,
  onTogglePaid,
  paymentLoading,
  deletingPayment,
  openFormSignal = 0,
  extraAction = null,
  cancelled = false,
  onAcceptLess,
  canRecord = true,
  canMarkPaid = true,
}: PaymentsSectionProps) {
  const formatCurrency = useFormatCurrency()
  const t = useTranslations('service.payments')
  // Taking a payment away and writing off part of the invoice are billing
  // rights; recording a payment is not.
  const { may } = useViewerRights()
  const canDelete = may('delete', 'billing')
  const canAcceptLess = may('create', 'billing') && may('update', 'services')
  const serviceLabel = useServiceLabels()
  const tc = useTranslations('common.buttons')
  const modern = useModernWorkOrder()
  const [showForm, setShowForm] = useState(false)
  const {
    method: paymentMethod,
    setMethod: setPaymentMethod,
    remember: rememberMethod,
  } = useLastPaymentMethod()
  const { timezone } = useDateSettings()
  // The workshop's day: in Auckland at 05:00 the UTC day is still yesterday,
  // and Collected in reports counts a payment on the day it is dated.
  const [paymentDate, setPaymentDate] = useState(() => workshopTodayKey(timezone))
  const { formatDate } = useFormatDate()
  const formRef = useRef<HTMLDivElement>(null)
  const methodName = (method: string) => paymentMethodLabel(method, (m) => t(`methodOptions.${m}`))
  const sectionRef = useRef<HTMLDivElement>(null)
  const [amountError, setAmountError] = useState<string | null>(null)
  // "Accept less" is rarely wanted, so it stays a quiet link until pressed.
  const [showAcceptLess, setShowAcceptLess] = useState(false)
  const [acceptAmount, setAcceptAmount] = useState('')
  const [acceptError, setAcceptError] = useState<string | null>(null)
  // What may still be paid, counted the way createPayment counts it: recorded
  // payments only, since "Mark as paid" is a status and not money.
  const recorded = payments.reduce((sum, p) => sum + p.amount, 0)
  const payable = paymentBalanceDue({ totalAmount: displayTotal, cost: 0 }, recorded)
  // Nothing left to take: the form could only be refused, so it is not
  // offered. What came in stays listed, so a wrong payment can be deleted and
  // the form comes back.
  const settled = payable <= 0
  // Payments that cover the invoice already make it paid, so "Mark as paid"
  // would only add a second way of saying so. "Mark as unpaid" stays, to take
  // back a flag set before the money came in.
  // A payment on a draft with no total yet is a deposit on work not yet
  // priced, not a settled bill (invoicePaymentStatus counts it as partial), so
  // only a priced invoice is called paid in full.
  const paidInFull = settled && recorded > 0 && displayTotal > 0
  const offerMarkPaid = canMarkPaid && (manuallyPaid || !paidInFull)
  const payableRef = useRef(payable)
  payableRef.current = payable

  // The signal the view and the cursor were last moved for (see the effect
  // that focuses the form below).
  const answeredSignal = useRef(0)
  const settledRef = useRef<HTMLParagraphElement>(null)

  useEffect(() => {
    if (openFormSignal === 0) return
    if (payableRef.current > 0) {
      setShowForm(true)
      return
    }
    // "Take payment" on a paid invoice lands on the line that says so: that
    // line itself, since a long payment history can leave it out of view when
    // the whole section is centred. Answered here, so the form's focus effect
    // does not move the view again.
    answeredSignal.current = openFormSignal
    requestAnimationFrame(() =>
      settledRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    )
  }, [openFormSignal])

  // A priced job with payments that cover it is paid in full; one with nothing
  // on it yet (even with a deposit taken) has nothing to pay.
  const settledNotice = (
    <p
      ref={settledRef}
      className={cn(
        'flex items-center gap-2 rounded-lg px-4 py-3 text-sm',
        paidInFull
          ? 'border border-emerald-500/20 bg-emerald-500/10 font-medium text-emerald-700 dark:text-emerald-400'
          : 'border border-dashed text-muted-foreground'
      )}
      data-testid="payments-settled"
    >
      {paidInFull && <CircleCheck className="h-4 w-4 shrink-0" aria-hidden="true" />}
      {paidInFull ? t('paidInFull') : t('nothingToPay')}
    </p>
  )

  // The view and the cursor move in an effect of their own, which runs once
  // the form is in the page: asked for in the same breath as the form, on the
  // next frame, the frame could come before React had drawn the form, and the
  // cursor stayed on the button.
  useEffect(() => {
    if (!showForm || answeredSignal.current === openFormSignal) return
    answeredSignal.current = openFormSignal
    // After the form has been laid out, so the view lands on it and not above it.
    requestAnimationFrame(() => {
      sectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      formRef.current?.querySelector<HTMLInputElement>('[name="paymentAmount"]')?.focus()
    })
  }, [showForm, openFormSignal])

  const handleSubmit = async () => {
    if (!formRef.current) return
    const amount = formRef.current.querySelector<HTMLInputElement>('[name="paymentAmount"]')
    const date = formRef.current.querySelector<HTMLInputElement>('[name="paymentDate"]')
    const note = formRef.current.querySelector<HTMLInputElement>('[name="paymentNote"]')
    // Read once, to the cent: the figure checked is the figure sent.
    const value = roundMoney(amount?.value)
    if (!amount || value <= 0) return
    // Never more than is owed; createPayment refuses it too.
    if (value > payable) {
      setAmountError(
        payable > 0
          ? t('aboveBalance', { amount: formatCurrency(payable, currencyCode) })
          : t('nothingDue')
      )
      amount.focus()
      return
    }
    const success = await onCreatePayment({
      amount: value,
      date: date?.value || new Date().toISOString(),
      method: paymentMethod,
      note: note?.value || undefined,
    })
    if (success) {
      setShowForm(false)
      rememberMethod(paymentMethod)
    }
  }

  // This sits inside the work order form, where Enter would save the whole job
  // (and on a locked invoice be refused). Here Enter records the payment.
  const paymentForm = (
    <div
      ref={formRef}
      className="@container space-y-3 rounded-lg border p-3"
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
          e.preventDefault()
          if (!paymentLoading) void handleSubmit()
        }
      }}
    >
      {/* Two columns only where the form itself has room for them: in the
          work order sidebar the screen is wide but the form is not, and two
          columns there cut the date to "24/11/202". */}
      <div className="grid gap-3 @xs:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="paymentAmount" className="text-xs">
            {t('amount')}
          </Label>
          <Input
            id="paymentAmount"
            name="paymentAmount"
            type="number"
            step="0.01"
            min="0.01"
            defaultValue={payable > 0 ? payable.toFixed(2) : ''}
            required
            aria-invalid={amountError ? true : undefined}
            aria-describedby={amountError ? 'paymentAmountError' : undefined}
            onChange={() => setAmountError(null)}
          />
          {amountError && (
            <p id="paymentAmountError" role="alert" className="text-xs text-destructive">
              {amountError}
            </p>
          )}
        </div>
        <div className="space-y-1">
          <Label htmlFor="paymentDate" className="text-xs">
            {t('date')}
          </Label>
          <DateInput
            id="paymentDate"
            name="paymentDate"
            value={paymentDate}
            onChange={setPaymentDate}
          />
        </div>
        <div className="space-y-1">
          <Label className="text-xs">{t('method')}</Label>
          <Select value={paymentMethod} onValueChange={setPaymentMethod}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="cash">{t('methodOptions.cash')}</SelectItem>
              <SelectItem value="card">{t('methodOptions.card')}</SelectItem>
              <SelectItem value="transfer">{t('methodOptions.transfer')}</SelectItem>
              <SelectItem value="other">{t('methodOptions.other')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="paymentNote" className="text-xs">
            {t('note')}
          </Label>
          <Input id="paymentNote" name="paymentNote" placeholder={t('notePlaceholder')} />
        </div>
      </div>
      <div className="flex gap-2">
        <Button type="button" size="sm" disabled={paymentLoading} onClick={handleSubmit}>
          {paymentLoading && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}
          {t('savePayment')}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            setShowForm(false)
            setAmountError(null)
          }}
        >
          {tc('cancel')}
        </Button>
      </div>
    </div>
  )

  const openAcceptLess = () => {
    setShowForm(false)
    setAmountError(null)
    setAcceptError(null)
    setAcceptAmount('')
    setShowAcceptLess(true)
  }
  const closeAcceptLess = () => {
    setShowAcceptLess(false)
    setAcceptError(null)
  }

  // What the typed amount would do, for the line under it. The difference is
  // shown as the customer sees it, with any tax in it; the server works out
  // the discount and the tax from the lines.
  const accepted = roundMoney(acceptAmount)
  const acceptValid = accepted > 0 && accepted < displayTotal && accepted >= recorded

  const handleAcceptLess = async () => {
    if (!onAcceptLess) return
    if (!(accepted > 0)) return
    if (accepted >= displayTotal) {
      setAcceptError(
        t('acceptLess.notLess', { amount: formatCurrency(displayTotal, currencyCode) })
      )
      return
    }
    if (accepted < recorded) {
      setAcceptError(t('acceptLess.belowPaid', { amount: formatCurrency(recorded, currencyCode) }))
      return
    }
    const success = await onAcceptLess({
      amount: accepted,
      date: paymentDate || new Date().toISOString(),
      method: paymentMethod,
    })
    if (success) {
      closeAcceptLess()
      rememberMethod(paymentMethod)
    }
  }

  const acceptLessLink =
    onAcceptLess && canAcceptLess && !showAcceptLess && displayTotal > 0 ? (
      <button
        type="button"
        className="self-center text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        onClick={openAcceptLess}
        data-testid="accept-less-link"
      >
        {t('acceptLess.link')}
      </button>
    ) : null

  const acceptLessForm = (
    <div
      className="@container space-y-3 rounded-lg border border-dashed p-3"
      data-testid="accept-less-form"
      // Typing an amount here is not an edit of the work order: kept from the
      // form's own input handler, so it neither reads as unsaved nor autosaves.
      onInput={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
          e.preventDefault()
          if (!paymentLoading) void handleAcceptLess()
        }
      }}
    >
      <p className="text-xs text-muted-foreground">{t('acceptLess.intro')}</p>
      <div className="grid gap-3 @xs:grid-cols-2">
        <div className="space-y-1 @xs:col-span-2">
          <Label htmlFor="acceptLessAmount" className="text-xs">
            {t('acceptLess.amount')}
          </Label>
          <Input
            id="acceptLessAmount"
            name="acceptLessAmount"
            type="number"
            step="0.01"
            min="0.01"
            autoFocus
            value={acceptAmount}
            onChange={(e) => {
              setAcceptAmount(e.target.value)
              setAcceptError(null)
            }}
            aria-invalid={acceptError ? true : undefined}
            aria-describedby={acceptError ? 'acceptLessAmountError' : undefined}
          />
          {recorded > 0 && (
            <p className="text-xs text-muted-foreground">
              {t('acceptLess.alreadyPaid', { amount: formatCurrency(recorded, currencyCode) })}
            </p>
          )}
          {acceptError && (
            <p id="acceptLessAmountError" role="alert" className="text-xs text-destructive">
              {acceptError}
            </p>
          )}
        </div>
        <div className="space-y-1">
          <Label htmlFor="acceptLessDate" className="text-xs">
            {t('date')}
          </Label>
          <DateInput
            id="acceptLessDate"
            name="acceptLessDate"
            value={paymentDate}
            onChange={setPaymentDate}
          />
        </div>
        <div className="space-y-1">
          <Label className="text-xs">{t('method')}</Label>
          <Select value={paymentMethod} onValueChange={setPaymentMethod}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="cash">{t('methodOptions.cash')}</SelectItem>
              <SelectItem value="card">{t('methodOptions.card')}</SelectItem>
              <SelectItem value="transfer">{t('methodOptions.transfer')}</SelectItem>
              <SelectItem value="other">{t('methodOptions.other')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
      {acceptValid && (
        <p className="text-xs text-muted-foreground" data-testid="accept-less-preview">
          {t('acceptLess.preview', {
            discount: formatCurrency(roundMoney(displayTotal - accepted), currencyCode),
            payment: formatCurrency(roundMoney(accepted - recorded), currencyCode),
          })}
        </p>
      )}
      <div className="flex gap-2">
        <Button
          type="button"
          size="sm"
          disabled={paymentLoading || !(accepted > 0)}
          onClick={handleAcceptLess}
        >
          {paymentLoading && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}
          {accepted > 0
            ? t('acceptLess.confirm', { amount: formatCurrency(accepted, currencyCode) })
            : t('acceptLess.link')}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={closeAcceptLess}>
          {tc('cancel')}
        </Button>
      </div>
    </div>
  )

  // The overhauled page draws this inside its invoice card: no frame, what
  // has come in as one line each, the balance as the figure nobody can miss,
  // and taking a payment as the one big button under it.
  if (modern) {
    return (
      <div ref={sectionRef} className="space-y-3" data-testid="payments-section">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
            {t('received')}
          </span>
          {!cancelled && offerMarkPaid && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 text-xs"
              disabled={paymentLoading}
              onClick={onTogglePaid}
            >
              {paymentLoading ? (
                <Loader2 className="mr-1 h-3 w-3 animate-spin" />
              ) : manuallyPaid ? (
                <X className="mr-1 h-3 w-3" />
              ) : (
                <Check className="mr-1 h-3 w-3" />
              )}
              {manuallyPaid ? t('markUnpaid') : t('markPaid')}
            </Button>
          )}
        </div>

        {payments.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('noneYet')}</p>
        ) : (
          <ul className="space-y-1.5">
            {payments.map((payment) => (
              <li
                key={payment.id}
                className={cn(
                  'flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm',
                  isRefund(payment.amount)
                    ? 'bg-muted text-foreground'
                    : 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
                )}
              >
                <span className="min-w-0 truncate">
                  {isRefund(payment.amount) && `${t('refund')} · `}
                  <strong className="font-semibold">{methodName(payment.method)}</strong>
                  {' · '}
                  {formatDate(new Date(payment.date))}
                  {payment.note ? ` · ${payment.note}` : ''}
                </span>
                <span className="flex shrink-0 items-center gap-1">
                  <span className="font-mono font-medium tabular-nums">
                    {formatCurrency(payment.amount, currencyCode)}
                  </span>
                  {!cancelled && canDelete && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-6 w-6 text-current opacity-60 hover:bg-transparent hover:text-destructive hover:opacity-100"
                      disabled={deletingPayment === payment.id}
                      onClick={() => onDeletePayment(payment.id)}
                      aria-label={tc('delete')}
                    >
                      {deletingPayment === payment.id ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Trash2 className="h-3 w-3" />
                      )}
                    </Button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}

        {cancelled ? (
          <p
            className="rounded-lg border border-dashed px-4 py-3 text-sm text-muted-foreground"
            data-testid="payments-cancelled"
          >
            {t('cancelledNotice')}
          </p>
        ) : (
          // The figure wraps inside the card when it is absurd (a billion parts
          // at a hundred million) rather than running over the label and out.
          <div className="flex items-baseline justify-between gap-3 rounded-lg bg-foreground px-4 py-4 text-background">
            <span className="shrink-0 text-xs font-medium uppercase tracking-wider opacity-70">
              {t('balanceDue')}
            </span>
            <span
              className="order-number min-w-0 text-right text-2xl font-bold leading-none tabular-nums sm:text-3xl [overflow-wrap:anywhere]"
              data-testid="balance-due"
            >
              {formatCurrency(balanceDue, currencyCode)}
            </span>
          </div>
        )}

        {cancelled ? null : settled ? (
          settledNotice
        ) : !canRecord ? null : showForm ? (
          paymentForm
        ) : showAcceptLess ? (
          acceptLessForm
        ) : (
          <div className="flex flex-col gap-2">
            <Button type="button" className="h-11 w-full" onClick={() => setShowForm(true)}>
              <Plus className="mr-1 h-4 w-4" />
              {t('recordPayment')}
            </Button>
            {extraAction && <div className="[&>button]:h-10 [&>button]:w-full">{extraAction}</div>}
            {acceptLessLink}
          </div>
        )}
      </div>
    )
  }

  return (
    <TooltipProvider>
      <div ref={sectionRef} className="rounded-lg border p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="flex items-center gap-2 text-sm font-semibold">
              <CreditCard className="h-3.5 w-3.5" />
              {t('title')}
            </h3>
            <Badge
              variant="outline"
              className={`text-xs ${paymentStatusColors[paymentStatus] || ''}`}
            >
              {serviceLabel.payment(paymentStatus)}
            </Badge>
          </div>
          <div className={cancelled ? 'hidden' : 'flex items-center gap-2'}>
            {offerMarkPaid && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 text-xs"
                disabled={paymentLoading}
                onClick={onTogglePaid}
              >
                {paymentLoading ? (
                  <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                ) : manuallyPaid ? (
                  <X className="mr-1 h-3 w-3" />
                ) : (
                  <Check className="mr-1 h-3 w-3" />
                )}
                {manuallyPaid ? t('markUnpaid') : t('markPaid')}
              </Button>
            )}
            {!settled && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 text-xs"
                onClick={() => {
                  setShowForm(!showForm)
                  setAmountError(null)
                  setShowAcceptLess(false)
                }}
              >
                <Plus className="mr-1 h-3 w-3" />
                {t('recordPayment')}
              </Button>
            )}
            {extraAction && !settled && (
              <div className="[&>button]:h-7 [&>button]:text-xs">{extraAction}</div>
            )}
          </div>
        </div>

        <div className="space-y-3">
          <div className="flex justify-between text-sm">
            <span className="text-muted-foreground">{t('totalPaid')}</span>
            <span className="font-medium">
              {formatCurrency(totalPaid, currencyCode)} /{' '}
              {formatCurrency(displayTotal, currencyCode)}
            </span>
          </div>

          {!cancelled &&
            (settled
              ? settledNotice
              : showForm
                ? paymentForm
                : showAcceptLess
                  ? acceptLessForm
                  : acceptLessLink && <div className="flex justify-end">{acceptLessLink}</div>)}

          {payments.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs text-muted-foreground">
                    <th className="pb-1.5 font-medium">{t('date')}</th>
                    <th className="pb-1.5 text-right font-medium">{t('amount')}</th>
                    <th className="pb-1.5 font-medium">{t('method')}</th>
                    <th className="pb-1.5 font-medium">{t('note')}</th>
                    <th className="pb-1.5 w-8" />
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {payments.map((payment) => (
                    <tr key={payment.id}>
                      <td className="py-1.5">{formatDate(new Date(payment.date))}</td>
                      <td className="py-1.5 text-right font-medium">
                        {formatCurrency(payment.amount, currencyCode)}
                      </td>
                      <td className="py-1.5">
                        <Badge variant="outline" className="text-xs">
                          {methodName(payment.method)}
                        </Badge>
                        {isRefund(payment.amount) && (
                          <span className="ml-1.5 text-xs text-muted-foreground">
                            {t('refund')}
                          </span>
                        )}
                      </td>
                      <td className="py-1.5 text-muted-foreground">{payment.note || '-'}</td>
                      <td className={cancelled ? 'hidden' : 'py-1.5'}>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-6 w-6 text-muted-foreground hover:text-destructive"
                              disabled={deletingPayment === payment.id}
                              onClick={() => onDeletePayment(payment.id)}
                              aria-label={tc('delete')}
                            >
                              {deletingPayment === payment.id ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <Trash2 className="h-3 w-3" />
                              )}
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>{tc('delete')}</TooltipContent>
                        </Tooltip>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </TooltipProvider>
  )
}
