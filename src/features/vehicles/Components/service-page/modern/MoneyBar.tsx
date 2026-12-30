'use client'

import type { ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { CreditCard, Eye, Send } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useFormatCurrency } from '@/components/currency-settings-context'
import { cn } from '@/lib/utils'

interface MoneyBarProps {
  total: number
  paid: number
  balance: number
  currencyCode: string
  /** Left out for somebody who may not take one. */
  onTakePayment?: () => void
  onPreview: () => void
  /**
   * Opens the dialog the invoice is sent from, by email, text or WhatsApp.
   * Left out for somebody who may not send it.
   */
  onSend?: () => void
  /** The pay code button, when online payment is connected. */
  payCode?: ReactNode
  /** The invoice was cancelled: nothing is owed, and no payment is offered. */
  cancelled?: boolean
}

/**
 * The job's money, and what is usually done about it, along the bottom of the
 * overhauled page. The figure everybody checks while adding parts and labour
 * sits in a card far down the side column; this keeps it on screen wherever
 * the page is scrolled to, with the three things that follow from it: take a
 * payment, look at the invoice, send it.
 *
 * It lives outside the work order form and its fieldset, so it works on a
 * locked invoice, which is exactly the one that gets paid and sent again.
 * Drawn from `lg` up only: a phone or tablet has too little height to give a
 * strip of it away, and everything on the bar is on the page as well.
 */
export function MoneyBar({
  total,
  paid,
  balance,
  currencyCode,
  onTakePayment,
  onPreview,
  onSend,
  payCode,
  cancelled = false,
}: MoneyBarProps) {
  const t = useTranslations('service.modern.moneyBar')
  const formatCurrency = useFormatCurrency()
  const settled = total > 0 && balance <= 0

  return (
    <div
      data-testid="money-bar"
      // Desktop only. On a phone or tablet it took a strip of a small screen
      // for things the page already has: the totals and "Record payment" in
      // the invoice card, preview and send in the header.
      className="@container hidden shrink-0 border-t bg-background/95 backdrop-blur lg:block"
    >
      <div className="mx-auto flex w-full max-w-[1800px] flex-wrap items-center gap-x-6 gap-y-2 px-4 py-2">
        {/* What is owed is the figure that has to be readable, so on a small
            laptop the total and what was paid leave the bar to it (both are in
            the invoice card) and the buttons use their short words. An absurd
            total is still cut short, in full on hover, rather than pushing the
            buttons off. */}
        <dl className="flex min-w-0 flex-1 items-baseline gap-x-5 gap-y-1">
          <div className="hidden min-w-0 items-baseline gap-1.5 @4xl:flex">
            <dt className="shrink-0 text-xs text-muted-foreground">{t('total')}</dt>
            <dd
              className="min-w-0 truncate font-mono text-sm tabular-nums"
              data-testid="money-total"
              title={formatCurrency(total, currencyCode)}
            >
              {formatCurrency(total, currencyCode)}
            </dd>
          </div>
          {/* Gives way last: what was paid is never more than the total. */}
          <div className="hidden shrink-0 items-baseline gap-1.5 @4xl:flex">
            <dt className="shrink-0 text-xs text-muted-foreground">{t('paid')}</dt>
            <dd
              className="min-w-0 truncate font-mono text-sm tabular-nums"
              data-testid="money-paid"
              title={formatCurrency(paid, currencyCode)}
            >
              {formatCurrency(paid, currencyCode)}
            </dd>
          </div>
          {cancelled ? (
            <div className="flex items-baseline gap-2" data-testid="money-cancelled">
              <dt className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                {t('cancelled')}
              </dt>
              <dd className="text-sm text-muted-foreground">{t('nothingOwed')}</dd>
            </div>
          ) : (
            <div className="flex min-w-0 items-baseline gap-2">
              <dt className="shrink-0 text-xs font-medium uppercase tracking-wider text-muted-foreground">
                {settled ? t('settled') : t('balance')}
              </dt>
              <dd
                data-testid="money-balance"
                title={formatCurrency(balance, currencyCode)}
                className={cn(
                  'order-number min-w-0 truncate text-xl font-bold leading-none tabular-nums',
                  settled && 'text-emerald-600 dark:text-emerald-400'
                )}
              >
                {formatCurrency(balance, currencyCode)}
              </dd>
            </div>
          )}
        </dl>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {!cancelled && (
            <>
              {/* Paid in full, there is no payment form for it to open. */}
              {onTakePayment && !settled && (
                <Button type="button" size="sm" onClick={onTakePayment}>
                  <CreditCard className="mr-1.5 h-4 w-4" />
                  {t('takePayment')}
                </Button>
              )}
              {payCode}
            </>
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-label={t('preview')}
            onClick={onPreview}
          >
            <Eye className="mr-1.5 h-4 w-4" />
            <span className="hidden @5xl:inline">{t('preview')}</span>
            <span className="@5xl:hidden">{t('previewShort')}</span>
          </Button>
          {onSend && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              aria-label={t('send')}
              onClick={onSend}
            >
              <Send className="mr-1.5 h-4 w-4" />
              <span className="hidden @5xl:inline">{t('send')}</span>
              <span className="@5xl:hidden">{t('sendShort')}</span>
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}

/**
 * The same figures in the flow of the page, under the parts, wherever the bar
 * is not drawn. The bar stays off a phone or tablet for the reason above, but
 * that left the total in the invoice card at the very end of a single column,
 * so somebody adding parts on a tablet never saw it move. This costs the
 * screen nothing while it is scrolled past, and it sits where the lines are
 * being typed.
 *
 * It carries the two things a finished job is waiting for, by name: on a phone
 * the header has them as icons only, and the payment form is a long scroll
 * further down.
 */
export function MoneyLine({
  total,
  paid,
  balance,
  currencyCode,
  onTakePayment,
  onSend,
  cancelled = false,
}: Pick<
  MoneyBarProps,
  'total' | 'paid' | 'balance' | 'currencyCode' | 'onTakePayment' | 'onSend' | 'cancelled'
>) {
  const t = useTranslations('service.modern.moneyBar')
  const formatCurrency = useFormatCurrency()
  const settled = total > 0 && balance <= 0

  return (
    <div
      data-testid="money-line"
      className="space-y-3 rounded-lg border border-card-edge bg-card px-5 py-3 lg:hidden"
    >
      <dl className="flex flex-wrap items-baseline justify-end gap-x-5 gap-y-1">
        <div className="flex min-w-0 items-baseline gap-1.5">
          <dt className="shrink-0 text-xs text-muted-foreground">{t('total')}</dt>
          <dd className="min-w-0 font-mono text-sm tabular-nums [overflow-wrap:anywhere]">
            {formatCurrency(total, currencyCode)}
          </dd>
        </div>
        {paid > 0 && (
          <div className="flex min-w-0 items-baseline gap-1.5">
            <dt className="shrink-0 text-xs text-muted-foreground">{t('paid')}</dt>
            <dd className="min-w-0 font-mono text-sm tabular-nums [overflow-wrap:anywhere]">
              {formatCurrency(paid, currencyCode)}
            </dd>
          </div>
        )}
        <div className="flex min-w-0 items-baseline gap-2">
          <dt className="shrink-0 text-xs font-medium uppercase tracking-wider text-muted-foreground">
            {settled ? t('settled') : t('balance')}
          </dt>
          <dd
            className={cn(
              'order-number min-w-0 text-lg font-bold leading-none tabular-nums [overflow-wrap:anywhere]',
              settled && 'text-emerald-600 dark:text-emerald-400'
            )}
          >
            {formatCurrency(balance, currencyCode)}
          </dd>
        </div>
      </dl>
      {!cancelled && (onSend || (onTakePayment && balance > 0)) && (
        <div className="flex flex-wrap gap-2">
          {onTakePayment && balance > 0 && (
            <Button type="button" className="flex-1" onClick={onTakePayment}>
              <CreditCard className="mr-1.5 h-4 w-4" />
              {t('takePayment')}
            </Button>
          )}
          {onSend && (
            <Button type="button" variant="outline" className="flex-1" onClick={onSend}>
              <Send className="mr-1.5 h-4 w-4" />
              {t('send')}
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
