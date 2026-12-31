'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useFormatter, useLocale, useTranslations } from 'next-intl'
import { toast } from 'sonner'
import { CalendarCheck, CalendarX, Clock, Loader2, MapPin, Phone } from 'lucide-react'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { isolateLtr } from '@/i18n/config'
import { formatDate } from '@/lib/format'
import { cn } from '@/lib/utils'
import {
  type BookingPage,
  bookInspectionTime,
  cancelInspectionBooking,
  getBookingPage,
} from '@/features/inspection-reminders/Actions/bookingActions'

/**
 * One screen, no account: the first free time as the big button, a
 * calendar of the weeks after it for anyone who wants a different day,
 * then a confirmation. The same page shows and cancels an existing booking.
 */
export function BookingClient({ token, initial }: { token: string; initial: BookingPage }) {
  const t = useTranslations('portal.booking')
  const format = useFormatter()
  const locale = useLocale()
  const [page, setPage] = useState(initial)
  const [day, setDay] = useState<string | null>(null)
  const [start, setStart] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState(false)
  const times = useRef<HTMLDivElement>(null)

  // The times open under the days, which on a phone can be below the screen: a
  // tap on a day then looked like it did nothing.
  useEffect(() => {
    if (day) times.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' })
  }, [day])

  // Times on the workshop's clock: next-intl would format in the server's
  // zone, which put a 07:00 opening in Oslo at "6:00 AM".
  const when = (iso: string) =>
    format.dateTime(new Date(iso), {
      dateStyle: 'full',
      timeStyle: 'short',
      timeZone: page.timeZone,
    })
  const time = (iso: string) =>
    format.dateTime(new Date(iso), { timeStyle: 'short', timeZone: page.timeZone })
  const dayLabel = (key: string) =>
    format.dateTime(new Date(`${key}T12:00:00Z`), {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    })

  const openDays = useMemo(() => page.days.filter((d) => d.status !== 'closed'), [page.days])
  const chosenDay = day ? page.days.find((d) => d.date === day) : null
  const needsLegend = openDays.some((d) => d.status !== 'open')

  /** The page as the workshop has it now; null when it could not be read. */
  const refresh = async () => {
    const next = await getBookingPage(token).catch(() => null)
    if (next) setPage(next)
    return next
  }

  const book = async (iso: string) => {
    setBusy(true)
    const result = await bookInspectionTime({
      token,
      start: iso,
      note: note.trim() || undefined,
    }).catch(() => null)
    // What the page says now decides, not the answer: one that was lost on a
    // weak signal, or a second tap, is booked all the same.
    const next = await refresh()
    if (result?.ok || next?.state === 'booked') {
      toast.success(
        (next ?? page).bookingMode === 'request' && next?.booking?.pendingApproval !== false
          ? t('requestedToast')
          : t('bookedToast')
      )
      setDay(null)
      setStart(null)
    } else {
      setStart(null)
      toast.error(result?.reason === 'taken' ? t('taken') : t('bookFailed'))
    }
    setBusy(false)
  }

  const cancel = async () => {
    setBusy(true)
    const result = await cancelInspectionBooking(token).catch(() => null)
    const next = await refresh()
    if (result?.ok || (next && !next.booking)) toast.success(t('cancelledToast'))
    else toast.error(t('cancelFailed'))
    setAsking(false)
    setBusy(false)
  }

  const header = (
    <div className="flex items-center gap-3">
      {page.workshop.logoUrl ? (
        <img src={page.workshop.logoUrl} alt="" className="h-10 w-10 rounded-lg object-contain" />
      ) : null}
      <div>
        <p className="font-semibold">{page.workshop.name}</p>
        <p className="text-sm text-muted-foreground">{t('title')}</p>
      </div>
    </div>
  )

  const vehicle = (
    <div className="rounded-lg border bg-muted/30 p-3 text-sm">
      <p className="font-medium">
        <bdi>{page.vehicle.label}</bdi>
        {page.vehicle.licensePlate && (
          // The gap on the span: a bdi reads left to right by itself, so its own
          // "start" is the wrong side on an Arabic page.
          <span className="ms-2 font-mono text-muted-foreground">
            <bdi>{page.vehicle.licensePlate}</bdi>
          </span>
        )}
      </p>
      <p className="text-muted-foreground">
        {t('due', {
          date: formatDate(page.dueAt, page.dateFormat, page.timeZone, locale),
        })}
      </p>
    </div>
  )

  const phone = page.workshop.phone ? (
    <a
      href={`tel:${page.workshop.phone.replace(/\s+/g, '')}`}
      className="flex min-h-11 w-fit items-center gap-2 text-sm text-primary underline-offset-4 hover:underline"
    >
      <Phone className="h-4 w-4 shrink-0" aria-hidden="true" />
      {t('callUs', { phone: isolateLtr(page.workshop.phone, locale) })}
    </a>
  ) : null

  const address = page.workshop.address ? (
    <p className="flex items-start gap-2 text-sm">
      <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className="whitespace-pre-line">{page.workshop.address}</span>
    </p>
  ) : null

  const calendarIcon = busy ? (
    <Loader2 className="me-2 h-4 w-4 animate-spin" aria-hidden="true" />
  ) : (
    <CalendarCheck className="me-2 h-4 w-4" aria-hidden="true" />
  )

  let body: React.ReactNode
  if (page.state === 'booked' && page.booking) {
    body = (
      <div className="space-y-4">
        <div className="flex items-start gap-3 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-4">
          <CalendarCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" aria-hidden="true" />
          <div>
            <p className="font-medium">
              {page.booking.pendingApproval
                ? t('pending', { when: when(page.booking.start) })
                : t('booked', { when: when(page.booking.start) })}
            </p>
            <p className="text-sm text-muted-foreground">
              {page.booking.pendingApproval
                ? t('pendingHint')
                : page.booking.canCancel
                  ? t('bookedHint')
                  : t('startedHint')}
            </p>
          </div>
        </div>
        {address}
        {phone}
        {page.booking.canCancel && (
          <Button
            variant="outline"
            className="h-11"
            onClick={() => setAsking(true)}
            disabled={busy}
          >
            <CalendarX className="me-2 h-4 w-4" aria-hidden="true" />
            {t('changeOrCancel')}
          </Button>
        )}
        {/* "Change" is on the button too, so nobody loses a time by looking. */}
        <AlertDialog open={asking} onOpenChange={(open) => !busy && setAsking(open)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t('cancelAsk')}</AlertDialogTitle>
              <AlertDialogDescription>
                {when(page.booking.start)}
                <br />
                {page.canRebook ? t('cancelAskRebook') : t('cancelAskCall')}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel className="h-11" disabled={busy}>
                {t('cancelNo')}
              </AlertDialogCancel>
              <Button variant="destructive" className="h-11" onClick={cancel} disabled={busy}>
                {busy && <Loader2 className="me-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                {t('cancelYes')}
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    )
  } else if (page.state === 'past' && page.booking) {
    body = (
      <div className="space-y-4">
        <div className="flex items-start gap-3 rounded-lg border bg-muted/30 p-4">
          <Clock className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <div>
            <p className="font-medium">{t('past', { when: when(page.booking.start) })}</p>
            <p className="text-sm text-muted-foreground">{t('pastHint')}</p>
          </div>
        </div>
        {address}
        {phone}
      </div>
    )
  } else if (page.state === 'expired') {
    body = (
      <div className="space-y-3">
        <p className="font-medium">{t('expired')}</p>
        <p className="text-sm text-muted-foreground">{t('expiredHint')}</p>
        {phone}
      </div>
    )
  } else if (page.state === 'unavailable' || page.firstStart === null) {
    body = (
      <div className="space-y-3">
        <p className="font-medium">{t('unavailable')}</p>
        <p className="text-sm text-muted-foreground">{t('unavailableHint')}</p>
        {phone}
      </div>
    )
  } else {
    body = (
      <div className="space-y-5">
        {page.lostBooking && (
          <p className="flex items-start gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
            <CalendarX className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
            {t('noBooking')}
          </p>
        )}
        {!day && (
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">{t('firstSlot')}</p>
            <Button
              size="lg"
              className="h-auto min-h-12 w-full justify-start whitespace-normal py-2.5 text-start"
              onClick={() => book(page.firstStart as string)}
              disabled={busy}
            >
              {calendarIcon}
              {t('bookThis', { when: when(page.firstStart) })}
            </Button>
          </div>
        )}

        <div className="space-y-2">
          <p className="text-sm font-medium">{t('pickAnother')}</p>
          <div className="flex flex-wrap gap-2">
            {openDays.map((d) => (
              <button
                key={d.date}
                type="button"
                disabled={d.status === 'full' || busy}
                aria-pressed={day === d.date}
                onClick={() => {
                  setDay(d.date)
                  setStart(null)
                }}
                className={cn(
                  'min-h-11 rounded-md border px-3 text-sm transition-colors',
                  day === d.date
                    ? 'border-primary bg-primary text-primary-foreground'
                    : d.status === 'full'
                      ? 'cursor-not-allowed border-border text-muted-foreground/50 line-through'
                      : d.status === 'limited'
                        ? 'border-amber-500/40 bg-amber-500/10'
                        : 'hover:bg-muted'
                )}
                title={t(`day.${d.status}`)}
              >
                {dayLabel(d.date)}
              </button>
            ))}
          </div>
          {needsLegend && <p className="text-xs text-muted-foreground">{t('legend')}</p>}
        </div>

        {chosenDay && (
          <div ref={times} className="scroll-my-4 space-y-3">
            <p className="text-sm font-medium">{t('pickTime')}</p>
            <div className="flex flex-wrap gap-2">
              {chosenDay.starts.map((iso) => (
                <button
                  key={iso}
                  type="button"
                  aria-pressed={start === iso}
                  onClick={() => setStart(iso)}
                  className={cn(
                    'min-h-11 rounded-md border px-3 text-sm transition-colors',
                    start === iso
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'hover:bg-muted'
                  )}
                >
                  {time(iso)}
                </button>
              ))}
            </div>
            <Textarea
              rows={2}
              placeholder={t('notePlaceholder')}
              aria-label={t('notePlaceholder')}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={500}
            />
            <Button
              className="h-auto min-h-12 w-full whitespace-normal py-2.5"
              disabled={!start || busy}
              onClick={() => start && book(start)}
            >
              {calendarIcon}
              {start ? t('confirmFor', { when: when(start) }) : t('pickTimeFirst')}
            </Button>
          </div>
        )}

        <p className="text-xs text-muted-foreground">
          {page.bookingMode === 'request'
            ? t('modeRequestNote')
            : t('modeDirectNote', { minutes: page.durationMinutes })}
        </p>
        {address}
        {phone}
      </div>
    )
  }

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-lg flex-col gap-5 px-4 py-8">
      {header}
      {vehicle}
      {body}
      <p className="mt-auto pt-6 text-center text-[11px] text-muted-foreground">{t('footer')}</p>
    </div>
  )
}
