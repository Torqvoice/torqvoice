'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { FileCode2, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useFormatDate } from '@/lib/use-format-date'
import { type EInvoiceChannel, getEInvoiceChannel } from '../Actions/eInvoiceActions'

/**
 * Where the job's invoice stands for e-invoicing, asked each time the Send
 * dialog opens: the buyer lookup can change from one day to the next.
 * Undefined while asking; `off` (and the row hidden) when the workshop has
 * not turned e-invoicing on.
 */
export function useEInvoiceChannel(open: boolean, recordId: string) {
  const [channel, setChannel] = useState<EInvoiceChannel | undefined>(undefined)
  const load = useCallback(async () => {
    setChannel(undefined)
    const result = await getEInvoiceChannel(recordId).catch(() => null)
    setChannel(result?.success && result.data ? result.data : { state: 'off' })
  }, [recordId])
  useEffect(() => {
    if (open) load()
  }, [open, load])
  return { channel, reload: load }
}

export interface EInvoiceRowState {
  on: boolean
  reference: string
  attachPdf: boolean
  /** The reference has been typed in, so an empty one is worth marking. */
  touched?: boolean
}

/**
 * The E-invoice row of the Send dialog. Always drawn while e-invoicing is
 * on, and disabled with the reason when this buyer cannot get one, like the
 * dialog's other channels.
 */
export function EInvoiceSendRow({
  channel,
  value,
  onChange,
  onRetry,
}: {
  channel: EInvoiceChannel | undefined
  value: EInvoiceRowState
  onChange: (next: EInvoiceRowState) => void
  onRetry: () => void
}) {
  const t = useTranslations('einvoice.send')
  const tp = useTranslations('einvoice.problems')
  const { formatDate } = useFormatDate()
  if (channel?.state === 'off') return null

  const ready = channel?.state === 'ready'
  const hintId = 'send-einvoice-hint'
  const receiver =
    channel && 'peppolId' in channel
      ? t('receiver', { name: channel.buyerName, peppolId: channel.peppolId })
      : channel && 'buyerName' in channel
        ? channel.buyerName
        : ''

  let hint: React.ReactNode = null
  if (!channel) {
    hint = (
      <span className="flex items-center gap-1.5">
        <Loader2 className="h-3 w-3 animate-spin" />
        {t('checking')}
      </span>
    )
  } else if (channel.state === 'notRegistered') {
    hint = t('notRegistered', { name: channel.buyerName })
  } else if (channel.state === 'noOrgNumber') {
    hint = t('noOrgNumber', { name: channel.buyerName })
  } else if (channel.state === 'noCustomer') {
    hint = t('noCustomer')
  } else if (channel.state === 'unavailable') {
    hint = (
      <>
        {t('unavailable')}{' '}
        <Button type="button" variant="link" className="h-auto p-0 text-xs" onClick={onRetry}>
          {t('tryAgain')}
        </Button>
      </>
    )
  } else if (channel.state === 'setup') {
    hint = (
      <>
        {tp(channel.problem)}{' '}
        <Link href="/settings/einvoicing" className="font-medium text-primary hover:underline">
          {t('openSettings')}
        </Link>
      </>
    )
  } else if (channel.state === 'noAccessPoint') {
    hint = (
      <>
        {t('noAccessPoint')}{' '}
        <Link href="/settings/einvoicing" className="font-medium text-primary hover:underline">
          {t('openSettings')}
        </Link>
      </>
    )
  } else if (channel.state === 'sent') {
    hint =
      channel.status === 'uncertain'
        ? t('uncertainHint')
        : t('alreadySent', { date: formatDate(new Date(channel.at)) })
  }

  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2">
        <Checkbox
          id="send-einvoice"
          checked={ready && value.on}
          onCheckedChange={(v) => onChange({ ...value, on: v === true })}
          disabled={!ready}
          aria-describedby={hint ? hintId : undefined}
        />
        <Label
          htmlFor="send-einvoice"
          className={`flex w-24 shrink-0 items-center gap-1.5 text-sm ${ready ? '' : 'text-muted-foreground/50'}`}
        >
          <FileCode2 className="h-3.5 w-3.5" />
          {t('label')}
        </Label>
        <Input
          value={receiver}
          readOnly
          tabIndex={-1}
          aria-label={t('label')}
          disabled={!ready}
          className="h-8 min-w-0 flex-1 bg-muted/50"
        />
      </div>
      {hint && (
        <p id={hintId} className="pl-6 text-xs text-muted-foreground">
          {hint}
        </p>
      )}
      {ready && (
        <div className="space-y-2 pl-6">
          <div className="space-y-1">
            <Label htmlFor="send-einvoice-reference" className="text-xs">
              {t('reference')}{' '}
              <span className="font-normal text-muted-foreground">{t('referenceRequired')}</span>
            </Label>
            <Input
              id="send-einvoice-reference"
              value={value.reference}
              onChange={(e) =>
                onChange({ ...value, reference: e.target.value, on: true, touched: true })
              }
              maxLength={200}
              className="h-8"
              aria-invalid={value.on && value.touched === true && !value.reference.trim()}
            />
            <p className="text-xs text-muted-foreground">{t('referenceHelp')}</p>
          </div>
          <div className="flex items-center gap-2">
            <Checkbox
              id="send-einvoice-pdf"
              checked={value.attachPdf}
              onCheckedChange={(v) => onChange({ ...value, attachPdf: v === true })}
              disabled={!value.on}
            />
            <Label
              htmlFor="send-einvoice-pdf"
              className={`text-sm ${value.on ? '' : 'text-muted-foreground/50'}`}
            >
              {t('attachPdf')}
            </Label>
          </div>
        </div>
      )}
    </div>
  )
}
