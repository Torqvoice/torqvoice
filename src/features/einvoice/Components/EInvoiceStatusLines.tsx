'use client'

import { useCallback, useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'
import { CircleAlert, CircleCheck, Download, FileCode2, Loader2 } from 'lucide-react'
import { useConfirm } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import { useFormatDate } from '@/lib/use-format-date'
import { cn } from '@/lib/utils'
import { getJobEInvoices, type JobEInvoice, resendEInvoice } from '../Actions/eInvoiceActions'
import { useReasonText } from './useReasonText'

/** How often a job asks again while one of its e-invoices is still on its way. */
const POLL_MS = 30_000

/**
 * The job's e-invoices, read when the page opens and again after a send or a
 * cancel (bump `version`), and every half minute while one is on its way.
 */
export function useJobEInvoices(recordId: string, version: number) {
  const [rows, setRows] = useState<JobEInvoice[]>([])
  const load = useCallback(async () => {
    const result = await getJobEInvoices(recordId).catch(() => null)
    if (result?.success && result.data) setRows(result.data)
  }, [recordId])
  // `version` is in the list to ask again after a send or a cancel.
  useEffect(() => {
    load()
  }, [load, version])
  // Asked again only shortly after a send: a refusal from the network comes
  // within minutes, and after that the access point has nothing more to say.
  const waiting = rows.some(
    (r) => r.status === 'sending' && Date.now() - new Date(r.at).getTime() < 10 * 60_000
  )
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(load, POLL_MS)
    return () => clearInterval(timer)
  }, [waiting, load])
  return { rows, reload: load }
}

/** The e-invoice the job's invoice went out as, unless that send failed. */
export function sentEInvoiceOf(rows: JobEInvoice[]): JobEInvoice | null {
  return rows.find((r) => r.kind === 'invoice' && r.status !== 'failed') ?? null
}

/**
 * Where the job's e-invoices stand, one line each: the invoice (latest send
 * only) and any credit note. Nothing is drawn for a job never sent as one.
 */
export function EInvoiceStatusLines({
  recordId,
  rows,
  onChanged,
  onSendByEmail,
}: {
  recordId: string
  rows: JobEInvoice[]
  onChanged: () => void
  onSendByEmail: () => void
}) {
  const t = useTranslations('einvoice.status')
  const tp = useTranslations('einvoice.problems')
  const { formatDate } = useFormatDate()
  const reasonText = useReasonText()
  const confirm = useConfirm()
  const [retrying, setRetrying] = useState<string | null>(null)

  const invoice = rows.find((r) => r.kind === 'invoice')
  const credits = rows.filter((r) => r.kind === 'creditNote')
  const shown = [...(invoice ? [invoice] : []), ...credits]
  if (shown.length === 0) return null

  const retry = async (row: JobEInvoice) => {
    // One that may already be in the buyer's books goes again only on purpose:
    // the access point would deliver a second copy.
    if (row.status === 'uncertain') {
      const ok = await confirm({
        title: t('resendTitle'),
        description: t('resendBody', { name: row.buyerName }),
        confirmLabel: t('resendConfirm'),
        destructive: true,
      })
      if (!ok) return
    }
    setRetrying(row.id)
    const result = await resendEInvoice(row.id).catch(() => null)
    setRetrying(null)
    const outcome = result?.success ? result.data : null
    if (outcome?.outcome === 'refused') toast.error(tp(outcome.problem))
    else if (outcome?.outcome === 'sent' && outcome.status === 'failed') {
      const reason = reasonText(outcome.detail)
      toast.error(
        row.kind === 'invoice'
          ? t('invoiceFailed', { reason })
          : t('creditFailed', { number: row.number, reason })
      )
    } else if (!outcome) {
      // Not sent at all: no answer, a refusal by the server, or someone else
      // took it first. The line is read again either way.
      toast.error(result && !result.success && result.error ? result.error : t('retryFailed'))
    }
    onChanged()
  }

  const text = (row: JobEInvoice) => {
    const reason = reasonText(row.detail)
    const date = formatDate(new Date(row.at))
    if (row.kind === 'invoice') {
      if (row.status === 'delivered') return t('invoiceDelivered', { name: row.buyerName, date })
      if (row.status === 'sending') return t('invoiceSending', { name: row.buyerName, date })
      if (row.status === 'uncertain') return t('invoiceUncertain', { reason })
      return t('invoiceFailed', { reason })
    }
    if (row.status === 'delivered') return t('creditDelivered', { number: row.number, date })
    if (row.status === 'sending') return t('creditSending', { number: row.number, date })
    if (row.status === 'uncertain') return t('creditUncertain', { number: row.number, reason })
    return t('creditFailed', { number: row.number, reason })
  }

  return (
    <div className="space-y-2" data-testid="einvoice-status">
      {shown.map((row) => (
        <div
          key={row.id}
          className={cn(
            'flex flex-wrap items-start gap-2 rounded-lg border bg-card px-3 py-2 text-sm',
            row.status === 'failed' && 'border-destructive/40',
            row.status === 'uncertain' && 'border-amber-500/40'
          )}
        >
          {row.status === 'delivered' ? (
            <CircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
          ) : row.status === 'failed' ? (
            <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
          ) : row.status === 'uncertain' ? (
            <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          ) : (
            <FileCode2 className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
          )}
          <span className="min-w-0 flex-1">{text(row)}</span>
          {row.status === 'failed' && row.kind === 'invoice' && (
            <Button
              type="button"
              variant="link"
              size="sm"
              className="h-auto p-0"
              onClick={onSendByEmail}
            >
              {t('sendByEmail')}
            </Button>
          )}
          {(row.status === 'uncertain' ||
            (row.status === 'failed' && row.kind === 'creditNote')) && (
            <Button
              type="button"
              variant="link"
              size="sm"
              className="h-auto p-0"
              disabled={retrying === row.id}
              onClick={() => retry(row)}
            >
              {retrying === row.id && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
              {row.status === 'uncertain' ? t('sendAgain') : t('retry')}
            </Button>
          )}
          {row.status !== 'failed' && (
            <a
              href={`/api/protected/services/${recordId}/einvoices/${row.id}`}
              className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
            >
              <Download className="h-3.5 w-3.5" />
              {t('download')}
            </a>
          )}
        </div>
      ))}
    </div>
  )
}
