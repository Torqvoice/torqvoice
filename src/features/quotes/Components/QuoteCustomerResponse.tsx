'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Ban, Check, Loader2, MessageSquare } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { updateQuoteStatus } from '@/features/quotes/Actions/quoteActions'
import { useFormatDate } from '@/lib/use-format-date'

const LOOKS = {
  changes: {
    box: 'border-orange-200 bg-orange-50 dark:border-orange-800 dark:bg-orange-900/20',
    title: 'text-orange-700 dark:text-orange-400',
    when: 'text-orange-500 dark:text-orange-500',
    text: 'text-orange-600 dark:text-orange-400',
  },
  accepted: {
    box: 'border-emerald-200 bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-900/20',
    title: 'text-emerald-700 dark:text-emerald-400',
    when: 'text-emerald-500 dark:text-emerald-500',
    text: 'text-emerald-600 dark:text-emerald-400',
  },
  declined: {
    box: 'border-red-200 bg-red-50 dark:border-red-800 dark:bg-red-900/20',
    title: 'text-red-700 dark:text-red-400',
    when: 'text-red-500 dark:text-red-500',
    text: 'text-red-600 dark:text-red-400',
  },
}

/**
 * What the customer said back, at the top of the quote.
 *
 * It used to sit in the right column below the details and the custom fields,
 * and below every line on a phone, so a workshop opening the quote from a
 * "Changes requested" notification had to scroll to find the one thing it came
 * for. It is not part of the form, so a locked quote leaves it usable.
 *
 * What the customer asked for stays here while the quote is a draft again and
 * after it is sent anew: it is what the workshop is working from. The next
 * answer replaces it. So does the reason of a customer who said no, once the
 * workshop has seen it.
 */
export function QuoteCustomerResponse({
  quoteId,
  status,
  declined = false,
  message,
  respondedAt,
  resolving,
  onResolve,
  t,
}: {
  quoteId: string
  status: 'changes_requested' | 'accepted' | string
  /** The customer turned the quote down, and the workshop has not dealt with it yet. */
  declined?: boolean
  /** Empty when they said no without a reason. */
  message: string
  respondedAt: Date
  resolving: boolean
  /** Takes an acceptance off the page; a change request is handled here. */
  onResolve: () => void
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  t: (key: string, values?: any) => string
}) {
  // The workshop's zone, so the server's render and the browser's agree.
  const { formatDateTime } = useFormatDate()
  const router = useRouter()
  const changes = status === 'changes_requested'
  const [reopening, setReopening] = useState(false)

  // The workshop takes the quote back to change it. The message stays.
  const backToDraft = async () => {
    setReopening(true)
    const result = await updateQuoteStatus(quoteId, 'draft')
    setReopening(false)
    if (result.success) {
      toast.success(t('page.backToDraft'))
      router.refresh()
    } else {
      toast.error(result.error || t('page.failedSave'))
    }
  }

  // Dealt with, or already answered by a new version of the quote: the words
  // are kept in sight, without the colour of something still waiting.
  if (!changes && !declined && status !== 'accepted') {
    return (
      <div className="rounded-lg border bg-muted/50 p-3">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold">
          <MessageSquare className="h-3.5 w-3.5" />
          {t('page.customerLastMessage')}
        </h3>
        <p className="mt-1 whitespace-pre-line break-words text-sm text-muted-foreground">
          &ldquo;{message}&rdquo;
        </p>
      </div>
    )
  }

  const busy = changes ? reopening : resolving
  const look = declined ? LOOKS.declined : changes ? LOOKS.changes : LOOKS.accepted
  const Icon = declined ? Ban : MessageSquare

  return (
    <div className={`rounded-lg border p-3 ${look.box}`}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <h3 className={`flex items-center gap-1.5 text-sm font-semibold ${look.title}`}>
              <Icon className="h-3.5 w-3.5 shrink-0" />
              {declined
                ? t('page.quoteDeclined')
                : changes
                  ? t('page.changesRequested')
                  : t('page.quoteAccepted')}
            </h3>
            <span className={`text-xs ${look.when}`}>{formatDateTime(respondedAt)}</span>
          </div>
          <p className={`whitespace-pre-line break-words text-sm ${look.text}`}>
            {message ? <>&ldquo;{message}&rdquo;</> : t('page.declinedNoReason')}
          </p>
          {declined && <p className="text-xs text-muted-foreground">{t('page.declinedNext')}</p>}
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="shrink-0"
          disabled={busy}
          onClick={changes ? backToDraft : onResolve}
        >
          {busy ? (
            <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
          ) : (
            <Check className="mr-1 h-3.5 w-3.5" />
          )}
          {t('page.markResolved')}
        </Button>
      </div>
    </div>
  )
}
