'use client'

import type { CSSProperties, MouseEvent, ReactNode } from 'react'
import { Check } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useDateSettings } from '@/components/date-settings-context'
import { formatClock } from '@/features/workboard/utils/clock'
import { cn } from '@/lib/utils'
import { timeToMinutes } from '../Lib/calendar-range'
import { eventPalette, isEventDone, openEndedSide } from './calendar-utils'
import { EventContextMenu } from './EventContextMenu'
import { isEditableBooking, useEventPeek } from './EventPeek'
import type { CalendarEvent } from '../Actions/calendarActions'

/**
 * The one drawing of an event, in the shapes the views need:
 *
 * - `chip`  a tinted bar in a month cell or the all-day row
 * - `timed` a dot, the start time and the title, for a timed event in a month cell
 * - `block` a solid block on the time grid; the parent positions it
 * - `row`   a list row for the schedule view and the day sheet
 *
 * Every shape opens the same peek card on click and the same menu on
 * right-click, so nothing here links out. A double-click opens a booking
 * that can still be changed in the booking dialog.
 */
export function EventChip({
  event,
  variant,
  style,
  className,
  compact = false,
}: {
  event: CalendarEvent
  variant: 'chip' | 'timed' | 'block' | 'row'
  style?: CSSProperties
  className?: string
  /** Blocks shorter than a line drop the time and shrink the text. */
  compact?: boolean
}) {
  const { timeFormat } = useDateSettings()
  const { openPeek, editBooking } = useEventPeek()
  const palette = eventPalette(event)
  const done = isEventDone(event)
  const side = openEndedSide(event)
  // Something still running from the day before did not start at midnight.
  const start =
    event.time && side !== 'until' ? formatClock(timeToMinutes(event.time), timeFormat) : null
  const end = event.endTime ? formatClock(timeToMinutes(event.endTime), timeFormat) : null
  const t = useTranslations('calendar.range')
  const range =
    side === 'from'
      ? t('from', { time: start ?? '' })
      : side === 'until'
        ? t('until', { time: end ?? '' })
        : start
          ? end
            ? `${start} – ${end}`
            : start
          : null

  const onClick = (e: MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation()
    // The second click of a double-click: the first opened the card, and
    // this one would close it again.
    if (e.detail > 1) return
    openPeek(event, e.currentTarget)
  }
  // A double-click changes the booking, as in a desktop calendar. It stops
  // here either way: the day underneath opens day view on a double-click,
  // and that is for the empty part of a day.
  const onDoubleClick = (e: MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation()
    if (editBooking && isEditableBooking(event)) editBooking({ mode: 'edit', event })
  }
  // The day underneath has a menu of its own; a right-click on the event
  // must open the event's, not both.
  const onContextMenu = (e: MouseEvent<HTMLButtonElement>) => e.stopPropagation()
  const label = [start ?? range, event.title].filter(Boolean).join(' ')

  let button: ReactNode

  if (variant === 'timed') {
    button = (
      <button
        type="button"
        onClick={onClick}
        onDoubleClick={onDoubleClick}
        onContextMenu={onContextMenu}
        title={label}
        style={style}
        className={cn(
          'flex h-[22px] w-full min-w-0 items-center gap-1.5 rounded px-1.5 text-left text-xs leading-none transition-colors hover:bg-accent',
          done && 'opacity-60',
          className
        )}
      >
        <span className={cn('h-2 w-2 shrink-0 rounded-full', palette.dot)} />
        {start && (
          <span className="hidden shrink-0 tabular-nums text-muted-foreground sm:inline">
            {start}
          </span>
        )}
        <span className={cn('truncate font-medium', done && 'line-through')}>{event.title}</span>
      </button>
    )
  } else if (variant === 'chip') {
    button = (
      <button
        type="button"
        onClick={onClick}
        onDoubleClick={onDoubleClick}
        onContextMenu={onContextMenu}
        title={label}
        style={style}
        className={cn(
          'flex h-[22px] w-full min-w-0 items-center gap-1.5 rounded px-1.5 text-left text-xs font-medium leading-none transition-colors',
          palette.chip,
          done && 'opacity-60',
          className
        )}
      >
        {done && <Check className="h-3 w-3 shrink-0" />}
        <span className={cn('truncate', done && 'line-through')}>{event.title}</span>
        {start && !compact && (
          <span className="ml-auto shrink-0 tabular-nums opacity-70">{start}</span>
        )}
      </button>
    )
  } else if (variant === 'block') {
    button = (
      <button
        type="button"
        onClick={onClick}
        onDoubleClick={onDoubleClick}
        onContextMenu={onContextMenu}
        title={range ? `${range} ${event.title}` : event.title}
        style={style}
        className={cn(
          'absolute flex flex-col overflow-hidden rounded-md border px-1.5 py-1 text-left text-xs leading-tight shadow-sm transition-[filter,box-shadow] hover:z-20 hover:shadow-md',
          palette.block,
          // An edge in the page's own colour, the way Google draws it: blocks
          // of one colour that overlap stay two blocks instead of one shape.
          'border-background',
          done && 'opacity-70',
          compact && 'justify-center py-0',
          // One running on from the day before starts at midnight, above what
          // the grid opens on: its name follows, or it is a block of nothing.
          // Clipped, because a hidden overflow would hold the name in place.
          side === 'until' && 'overflow-clip',
          className
        )}
      >
        <span className={cn('flex w-full min-w-0 flex-col', side === 'until' && 'sticky top-1')}>
          <span className={cn('truncate font-semibold', done && 'line-through')}>
            {compact && start ? `${start} ` : ''}
            {event.title}
          </span>
          {!compact && (
            <span className="truncate text-[11px] opacity-90">
              {range}
              {/* The title already names the car on a job; who it is for says more. */}
              {event.customerName
                ? ` · ${event.customerName}`
                : event.vehicleLabel
                  ? ` · ${event.vehicleLabel}`
                  : ''}
            </span>
          )}
        </span>
      </button>
    )
  } else {
    button = (
      <button
        type="button"
        onClick={onClick}
        onDoubleClick={onDoubleClick}
        onContextMenu={onContextMenu}
        style={style}
        className={cn(
          'flex w-full items-start gap-3 rounded-md px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent',
          className
        )}
      >
        {/* A phone has no room for a time column: the time goes above the title. */}
        <span className="hidden w-[6.5rem] shrink-0 pt-0.5 text-xs tabular-nums text-muted-foreground sm:block">
          {range}
        </span>
        <span className={cn('mt-1.5 h-2 w-2 shrink-0 rounded-full', palette.dot)} />
        <span className="min-w-0 flex-1">
          {range && (
            <span className="block text-xs tabular-nums text-muted-foreground sm:hidden">
              {range}
            </span>
          )}
          <span className={cn('block truncate font-medium', done && 'line-through opacity-70')}>
            {event.title}
          </span>
          {(event.vehicleLabel || event.customerName) && (
            <span className="block truncate text-xs text-muted-foreground">
              {[event.vehicleLabel, event.customerName].filter(Boolean).join(' · ')}
            </span>
          )}
        </span>
      </button>
    )
  }

  return <EventContextMenu event={event}>{button}</EventContextMenu>
}
