'use client'

import Link from 'next/link'
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useTranslations } from 'next-intl'
import { useDayFormatter } from './useDayFormatter'
import {
  ArrowUpRight,
  Bell,
  CalendarClock,
  Car,
  ExternalLink,
  FileText,
  Hash,
  Mail,
  MessageSquare,
  Pencil,
  Send,
  User,
  Wrench,
  X,
  CalendarOff,
  UserX,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { useDateSettings } from '@/components/date-settings-context'
import { useFormatCurrency } from '@/components/currency-settings-context'
import { formatClock } from '@/features/workboard/utils/clock'
import { sanitizeHtml } from '@/lib/sanitize-html'
import { timeToMinutes } from '../Lib/calendar-range'
import { eventPalette, getEventLink, isEventDone, openEndedSide } from './calendar-utils'
import { ExternalEventDialog } from './ExternalEventDialog'
import type { CalendarEvent } from '../Actions/calendarActions'

/**
 * One floating card for the whole calendar, anchored to whichever chip was
 * clicked, the way a desktop calendar peeks at an event before opening it.
 * A single popover instead of one per chip: a busy month can hold hundreds
 * of chips, and only one card is ever open.
 */
interface PeekState {
  event: CalendarEvent
  anchor: HTMLElement
  /**
   * Beside a chip, below a row: a row in a list runs the full width, so a
   * card beside it would land on top of the sidebar.
   */
  side: 'right' | 'bottom'
}

/** What the booking dialog opens on: changing a booking, or an appointment becoming a work order. */
export type BookingEdit = { mode: 'edit' | 'convert'; event: CalendarEvent }

/** A booking the calendar can change: an appointment, or a job whose car has not arrived. */
export function isEditableBooking(event: Pick<CalendarEvent, 'type' | 'status'>): boolean {
  return event.type === 'appointment' || (event.type === 'service' && event.status === 'scheduled')
}

interface PeekApi {
  openPeek: (event: CalendarEvent, anchor: HTMLElement) => void
  closePeek: () => void
  /** Reloads the events after something was deleted or ticked off in place. */
  refresh: () => void
  /** Opens the booking dialog on an event. Absent where nothing can be booked. */
  editBooking?: (edit: BookingEdit) => void
}

/** What the card can do beyond linking out, handed down by the calendar. */
interface PeekActions {
  /** Open a technician's leave for editing. Absent when this person may not. */
  onEditAbsence?: (event: CalendarEvent) => void
  /** Open the booking dialog on an appointment or a booked job. */
  onEditBooking?: (edit: BookingEdit) => void
}

const PeekContext = createContext<PeekApi>({
  openPeek: () => undefined,
  closePeek: () => undefined,
  refresh: () => undefined,
})

export function useEventPeek() {
  return useContext(PeekContext)
}

export function EventPeekProvider({
  currencyCode,
  onRefresh,
  onEditAbsence,
  onEditBooking,
  showing,
  children,
}: {
  currencyCode: string
  onRefresh?: () => void
  onEditAbsence?: PeekActions['onEditAbsence']
  onEditBooking?: PeekActions['onEditBooking']
  /**
   * What the calendar is showing: the view and the day. The card closes when
   * it changes, because the chip it hangs off is no longer on the screen and
   * a card with nothing to hang off lands in the corner.
   */
  showing?: string
  children: ReactNode
}) {
  const [peek, setPeek] = useState<PeekState | null>(null)
  const [shown, setShown] = useState(showing)
  if (shown !== showing) {
    setShown(showing)
    if (peek) setPeek(null)
  }
  const [external, setExternal] = useState<CalendarEvent | null>(null)
  // Radix measures the anchor through a ref, so the clicked element is handed
  // over as one; a new object each time so the popper re-measures.
  const anchorRef = useRef<HTMLElement | null>(null)
  anchorRef.current = peek?.anchor ?? null

  const openPeek = useCallback((event: CalendarEvent, anchor: HTMLElement) => {
    if (event.type === 'external') {
      setPeek(null)
      setExternal(event)
      return
    }
    // On a phone there is no room beside anything: it opened off the screen.
    const side =
      anchor.getBoundingClientRect().width > 320 || window.innerWidth < 640 ? 'bottom' : 'right'
    setPeek((current) =>
      current && current.event === event && current.anchor === anchor
        ? null
        : { event, anchor, side }
    )
  }, [])
  const closePeek = useCallback(() => setPeek(null), [])
  const refresh = useCallback(() => {
    setPeek(null)
    onRefresh?.()
  }, [onRefresh])
  const editBooking = useMemo(
    () =>
      onEditBooking
        ? (edit: BookingEdit) => {
            setPeek(null)
            onEditBooking(edit)
          }
        : undefined,
    [onEditBooking]
  )
  const api = useMemo(
    () => ({ openPeek, closePeek, refresh, editBooking }),
    [openPeek, closePeek, refresh, editBooking]
  )

  return (
    <PeekContext.Provider value={api}>
      {children}
      <Popover open={peek !== null} onOpenChange={(open) => !open && setPeek(null)}>
        <PopoverAnchor virtualRef={anchorRef as React.RefObject<HTMLElement>} />
        <PopoverContent
          side={peek?.side ?? 'right'}
          align="start"
          collisionPadding={12}
          className="w-[22rem] max-w-[calc(100vw-1.5rem)] p-0 shadow-xl"
          onOpenAutoFocus={(e) => e.preventDefault()}
          // The chip the card hangs off is not its trigger as far as the
          // popover knows, so a press on it counts as one outside and would
          // close the card before the chip's own click is heard. The chip
          // decides: a click closes the card, a double-click leaves it or
          // opens the booking.
          onInteractOutside={(e) => {
            if (peek?.anchor.contains(e.target as Node)) e.preventDefault()
          }}
        >
          {peek && (
            <PeekCard
              event={peek.event}
              currencyCode={currencyCode}
              onClose={closePeek}
              onEditBooking={editBooking}
              onEditAbsence={
                onEditAbsence
                  ? (event) => {
                      closePeek()
                      onEditAbsence(event)
                    }
                  : undefined
              }
            />
          )}
        </PopoverContent>
      </Popover>
      <ExternalEventDialog event={external} onClose={() => setExternal(null)} />
    </PeekContext.Provider>
  )
}

function typeIcon(event: CalendarEvent) {
  switch (event.type) {
    case 'service':
      return Wrench
    case 'reminder':
      return Bell
    case 'quote':
      return FileText
    case 'message':
      return event.channel === 'email' ? Mail : event.channel === 'sms' ? MessageSquare : Send
    case 'closure':
      return CalendarOff
    case 'absence':
      return UserX
    case 'appointment':
      return CalendarClock
    default:
      return CalendarClock
  }
}

/** What a quote can be, as the quote list names them (`quotes.statusLabels`). */
const QUOTE_STATUSES = [
  'draft',
  'sent',
  'accepted',
  'rejected',
  'expired',
  'converted',
  'changes_requested',
]

function statusKey(event: CalendarEvent): string {
  if (event.type === 'service') {
    switch (event.status) {
      case 'completed':
        return 'completed'
      case 'in_progress':
      case 'in-progress':
        return 'inProgress'
      case 'waiting-parts':
        return 'waitingParts'
      case 'scheduled':
        return 'scheduled'
      default:
        return 'pending'
    }
  }
  if (event.type === 'message') {
    return event.status === 'sent' ? 'sent' : event.status === 'failed' ? 'failed' : 'queued'
  }
  if (event.type === 'external') return 'busy'
  if (event.type === 'closure') return 'closed'
  if (event.type === 'absence') return 'away'
  if (event.type === 'appointment') return 'booked'
  return event.status === 'completed' ? 'done' : event.status === 'overdue' ? 'overdue' : 'upcoming'
}

function PeekCard({
  event,
  currencyCode,
  onClose,
  onEditAbsence,
  onEditBooking,
}: {
  event: CalendarEvent
  currencyCode: string
  onClose: () => void
  onEditAbsence?: PeekActions['onEditAbsence']
  onEditBooking?: PeekActions['onEditBooking']
}) {
  const t = useTranslations('calendar')
  const tc = useTranslations('common')
  const tq = useTranslations('quotes.statusLabels')
  const format = useDayFormatter()
  const { timeFormat } = useDateSettings()
  const formatCurrency = useFormatCurrency()
  const palette = eventPalette(event)
  const Icon = typeIcon(event)
  const dayLabel = (date: string) =>
    format.dateTime(new Date(`${date}T12:00:00`), {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    })
  const side = openEndedSide(event)
  const when = side
    ? side === 'from'
      ? t('range.from', { time: formatClock(timeToMinutes(event.time ?? '00:00'), timeFormat) })
      : t('range.until', {
          time: formatClock(timeToMinutes(event.endTime ?? '00:00'), timeFormat),
        })
    : event.time
      ? event.endTime
        ? `${formatClock(timeToMinutes(event.time), timeFormat)} – ${formatClock(timeToMinutes(event.endTime), timeFormat)}`
        : formatClock(timeToMinutes(event.time), timeFormat)
      : t('events.external.allDay')
  const done = isEventDone(event)
  const conditions = event.conditions ?? []

  return (
    <div className="overflow-hidden rounded-md">
      <div className={`h-1.5 w-full ${palette.rule}`} />
      <div className="p-4">
        <div className="flex items-start gap-3">
          <div
            className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md ${palette.chip}`}
          >
            <Icon className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <p
              className={`break-words text-base font-semibold leading-snug ${done ? 'text-muted-foreground line-through' : ''}`}
            >
              {event.title}
            </p>
            <p className="mt-0.5 text-sm text-muted-foreground">
              {event.stretch ? (
                // Over several days the card says all of it, whichever day was opened.
                <>
                  {dayLabel(event.stretch.startDate)}
                  {`, ${formatClock(timeToMinutes(event.stretch.startTime), timeFormat)} – `}
                  {dayLabel(event.stretch.endDate)}
                  {`, ${formatClock(timeToMinutes(event.stretch.endTime), timeFormat)}`}
                </>
              ) : (
                <>
                  {dayLabel(event.date)}
                  <span className="mx-1.5 text-border">·</span>
                  {when}
                </>
              )}
            </p>
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="-mr-2 -mt-2 h-8 w-8 shrink-0"
            onClick={onClose}
            aria-label={t('peek.close')}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <Badge variant="secondary" className={`text-[10px] ${palette.chip}`}>
            {t(`events.type.${event.type}`)}
          </Badge>
          {/* "Closed" and "Leave" already say it all; a second badge repeated them. */}
          {event.type !== 'closure' && event.type !== 'absence' && (
            <Badge variant="outline" className="text-[10px]">
              {/* A quote says what the quote list says: accepted, expired, changes requested. */}
              {event.type === 'quote'
                ? tq(QUOTE_STATUSES.includes(event.status) ? event.status : 'draft')
                : t(`events.status.${statusKey(event)}`)}
            </Badge>
          )}
        </div>

        <dl className="mt-3 space-y-1.5 text-sm">
          {event.vehicleLabel && (
            <div className="flex items-center gap-2">
              <Car className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <dd className="truncate">{event.vehicleLabel}</dd>
            </div>
          )}
          {event.customerName && (
            <div className="flex items-center gap-2">
              <User className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <dd className="truncate">{event.customerName}</dd>
            </div>
          )}
          {(event.invoiceNumber || event.amount != null) && (
            <div className="flex items-center gap-2">
              <Hash className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <dd className="flex flex-1 items-center gap-2 truncate">
                {event.invoiceNumber && (
                  <span className="text-muted-foreground">{event.invoiceNumber}</span>
                )}
                {event.amount != null && (
                  <span className="ml-auto font-medium tabular-nums">
                    {formatCurrency(event.amount, currencyCode)}
                  </span>
                )}
              </dd>
            </div>
          )}
          {(event.notificationCount ?? 0) > 0 && (
            <div className="flex items-center gap-2">
              <Bell className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <dd className="text-muted-foreground">
                {t('peek.notifications', { count: event.notificationCount ?? 0 })}
              </dd>
            </div>
          )}
        </dl>

        {/* What it is about, under the divider: an appointment's description,
            a job's conditions. A job from before the conditions were the one
            copy can still carry a description, which is shown after them. */}
        {(conditions.length > 0 || event.description) && (
          <div className="mt-3 max-h-40 space-y-2 overflow-y-auto border-t pt-3 text-sm">
            {conditions.length === 1 && <p className="break-words">{conditions[0]}</p>}
            {conditions.length > 1 && (
              <ul aria-label={t('appointment.work')} className="list-disc space-y-0.5 pl-5">
                {conditions.map((line, i) => (
                  // Plain lines with no id; the order is what they are.
                  <li key={i} className="break-words">
                    {line}
                  </li>
                ))}
              </ul>
            )}
            {event.description && (
              <div
                className="notes-content"
                dangerouslySetInnerHTML={{ __html: sanitizeHtml(event.description) }}
              />
            )}
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
          {event.type === 'absence' && onEditAbsence && (
            <Button size="sm" variant="outline" onClick={() => onEditAbsence(event)}>
              <Pencil className="mr-1.5 h-3.5 w-3.5" />
              {tc('buttons.edit')}
            </Button>
          )}
          {event.type === 'appointment' ? (
            onEditBooking && (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => onEditBooking({ mode: 'convert', event })}
                >
                  <Wrench className="mr-1.5 h-3.5 w-3.5" />
                  {t('peek.makeWorkOrder')}
                </Button>
                <Button size="sm" onClick={() => onEditBooking({ mode: 'edit', event })}>
                  <Pencil className="mr-1.5 h-3.5 w-3.5" />
                  {tc('buttons.edit')}
                </Button>
              </>
            )
          ) : (
            <>
              {onEditBooking && isEditableBooking(event) && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => onEditBooking({ mode: 'edit', event })}
                >
                  <Pencil className="mr-1.5 h-3.5 w-3.5" />
                  {tc('buttons.edit')}
                </Button>
              )}
              <Button asChild size="sm">
                <Link href={getEventLink(event)}>
                  {t(`peek.open.${event.type}`)}
                  {event.type === 'external' ? (
                    <ExternalLink className="ml-1.5 h-3.5 w-3.5" />
                  ) : (
                    <ArrowUpRight className="ml-1.5 h-3.5 w-3.5" />
                  )}
                </Link>
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
