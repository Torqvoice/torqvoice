'use client'

import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { ButtonGroup } from '@/components/ui/button-group'
import {
  Calendar,
  CalendarDays,
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  Clock,
  Columns3,
  LayoutGrid,
  Monitor,
  ListFilter,
  Plus,
  UserX,
} from 'lucide-react'
import { useTranslations, useLocale } from 'next-intl'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import type { BoardLayout } from '../hooks/useBoardPreferences'
import type { BoardLane, LaneGrouping } from '../utils/lanes'

export type BoardView = 'week' | 'day'

/**
 * ISO 8601 week number, taken from the middle of the shown range.
 *
 * European workshops schedule by week number before they schedule by date
 * ("that's a KW 36 job"), and the planner this view was modelled on leads with
 * it. Sampling the midpoint keeps the number right whichever weekday the shop
 * starts its week on.
 */
export function isoWeekNumber(weekStart: string): number {
  const mid = new Date(weekStart + 'T12:00:00')
  mid.setDate(mid.getDate() + 3)
  const utc = new Date(Date.UTC(mid.getFullYear(), mid.getMonth(), mid.getDate()))
  utc.setUTCDate(utc.getUTCDate() + 4 - (utc.getUTCDay() || 7))
  const yearStart = Date.UTC(utc.getUTCFullYear(), 0, 1)
  return Math.ceil(((utc.getTime() - yearStart) / 86_400_000 + 1) / 7)
}

function formatWeekRange(weekStart: string, locale?: string) {
  const start = new Date(weekStart + 'T12:00:00')
  const end = new Date(start)
  end.setDate(end.getDate() + 6)

  const opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' }
  const startStr = start.toLocaleDateString(locale, opts)
  const endStr = end.toLocaleDateString(locale, {
    ...opts,
    year: 'numeric',
  })
  return `${startStr} – ${endStr}`
}

function formatDayDate(date: string, locale?: string) {
  const d = new Date(date + 'T12:00:00')
  return d.toLocaleDateString(locale, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  })
}

export function WorkBoardToolbar({
  weekStart,
  selectedDate,
  view,
  grouping,
  layout,
  showWeekends,
  lanes,
  hiddenLaneIds,
  busyLaneIds,
  onToggleLane,
  onShowAllLanes,
  onShowBusyLanes,
  onPrevWeek,
  onNextWeek,
  onPrevDay,
  onNextDay,
  onToday,
  onAddTech,
  onAddBay,
  onTimeOff,
  onViewChange,
  onGroupingChange,
  onLayoutChange,
  onToggleWeekends,
}: {
  weekStart: string
  selectedDate: string
  view: BoardView
  grouping: LaneGrouping
  layout: BoardLayout
  showWeekends: boolean
  /** Every lane the grouping offers, filtered or not. */
  lanes: BoardLane[]
  hiddenLaneIds: string[]
  /** Lanes carrying work this week, for the "only these" shortcut. */
  busyLaneIds: string[]
  onToggleLane: (laneId: string) => void
  onShowAllLanes: () => void
  onShowBusyLanes: () => void
  onPrevWeek: () => void
  onNextWeek: () => void
  onPrevDay: () => void
  onNextDay: () => void
  onToday: () => void
  onAddTech: () => void
  onAddBay: () => void
  /** Opens leave and out of office; left out when time off is switched off. */
  onTimeOff?: () => void
  onViewChange: (view: BoardView) => void
  onGroupingChange: (grouping: LaneGrouping) => void
  onLayoutChange: (layout: BoardLayout) => void
  onToggleWeekends: () => void
}) {
  const t = useTranslations('workBoard.toolbar')
  const tc = useTranslations('workshopCalendar')
  const locale = useLocale()
  // The hidden list also holds lanes of the other grouping (technicians while
  // the board shows bays), which are not among the ones counted here.
  const shownCount = lanes.filter((lane) => !hiddenLaneIds.includes(lane.id)).length

  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex w-full items-center gap-1 md:w-auto md:gap-2">
        <Button variant="outline" size="sm" className="h-9 md:h-8" onClick={onToday}>
          <Calendar className="mr-1.5 h-3.5 w-3.5" />
          {t('today')}
        </Button>
        <div className="flex min-w-0 flex-1 items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            className="h-9 w-9 shrink-0 md:h-8 md:w-8"
            onClick={view === 'week' ? onPrevWeek : onPrevDay}
            aria-label={view === 'week' ? t('previousWeek') : t('previousDay')}
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          {/* On a phone the week number sits above its dates, so the arrows
              stay on the screen. */}
          <span className="flex min-w-0 flex-1 flex-col items-center justify-center gap-x-2 gap-y-0.5 text-center text-sm font-medium md:min-w-[260px] md:flex-row">
            {view === 'week' && (
              <span className="rounded bg-muted px-1.5 py-0.5 text-xs font-semibold tabular-nums text-muted-foreground">
                {t('weekNumber', { number: isoWeekNumber(weekStart) })}
              </span>
            )}
            {view === 'week'
              ? formatWeekRange(weekStart, locale)
              : formatDayDate(selectedDate, locale)}
          </span>
          <Button
            variant="ghost"
            size="icon"
            className="h-9 w-9 shrink-0 md:h-8 md:w-8"
            onClick={view === 'week' ? onNextWeek : onNextDay}
            aria-label={view === 'week' ? t('nextWeek') : t('nextDay')}
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {/* On a phone the period and Add come first, and the buttons share the
          width of their row. */}
      <div className="flex w-full flex-wrap items-center gap-2 max-md:[&_[data-slot=button]]:h-9 max-md:[&_[data-slot=button]]:px-2.5 max-md:[&_[data-slot=button]_svg]:mr-0 md:w-auto">
        {/* Every one of these applies to a day as much as to a week now that
            both are the same board, so the row stays put when the period
            changes. Weekends is the exception and is greyed rather than
            removed: a control that vanishes takes its neighbours with it. */}
        <Select value={layout} onValueChange={(value) => onLayoutChange(value as BoardLayout)}>
          <SelectTrigger
            size="sm"
            className="min-w-[116px] max-md:!h-9 md:min-w-[130px]"
            aria-label={t('layout')}
          >
            <LayoutGrid className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="timeline">{t('layoutTimeline')}</SelectItem>
            <SelectItem value="cards">{t('layoutCards')}</SelectItem>
          </SelectContent>
        </Select>

        <Select value={grouping} onValueChange={(value) => onGroupingChange(value as LaneGrouping)}>
          {/* Cards lays its lanes out as rows, so the same setting has to
                  be described differently there or it names the wrong axis. */}
          <SelectTrigger
            size="sm"
            className="min-w-[150px] max-md:!h-9 max-md:flex-1 max-md:[&>[data-slot=select-value]]:!block max-md:[&>[data-slot=select-value]]:truncate"
            aria-label={layout === 'cards' ? t('rows') : t('groupBy')}
          >
            <Columns3 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="technician">
              {layout === 'cards' ? t('rowPerTechnician') : t('byTechnician')}
            </SelectItem>
            <SelectItem value="bay">{layout === 'cards' ? t('rowPerBay') : t('byBay')}</SelectItem>
            <SelectItem value="none">
              {layout === 'cards' ? t('rowNothing') : t('byNothing')}
            </SelectItem>
          </SelectContent>
        </Select>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant={shownCount < lanes.length ? 'secondary' : 'outline'}
              size="sm"
              className="max-md:flex-1"
              disabled={lanes.length <= 1}
            >
              <ListFilter className="mr-1.5 h-3.5 w-3.5" />
              {t('lanes')}
              <span className="ml-1.5 tabular-nums text-muted-foreground">
                {shownCount}/{lanes.length}
              </span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            className="w-60 p-0"
            // Returning focus to the trigger on close scrolls whatever
            // ancestor has to move to show it, which yanked the board
            // underneath the menu.
            onCloseAutoFocus={(event) => event.preventDefault()}
          >
            <div className="p-1">
              <DropdownMenuItem onClick={onShowAllLanes}>{t('showAllLanes')}</DropdownMenuItem>
              <DropdownMenuItem onClick={onShowBusyLanes} disabled={busyLaneIds.length === 0}>
                {t('onlyBusyLanes')}
              </DropdownMenuItem>
            </div>
            <DropdownMenuSeparator className="my-0" />
            {/* Only the list scrolls, so the two actions above stay put
                      however many lanes a shop has. */}
            <div className="max-h-[50vh] overflow-y-auto p-1">
              <DropdownMenuLabel className="py-1">{t('lanes')}</DropdownMenuLabel>
              {lanes.map((lane) => (
                <DropdownMenuCheckboxItem
                  key={lane.id}
                  checked={!hiddenLaneIds.includes(lane.id)}
                  onSelect={(event) => {
                    // Keep the menu open: hiding lanes is done in batches.
                    event.preventDefault()
                    onToggleLane(lane.id)
                  }}
                >
                  <span className="flex items-center gap-2">
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: lane.color }}
                    />
                    {lane.name}
                  </span>
                </DropdownMenuCheckboxItem>
              ))}
            </div>
          </DropdownMenuContent>
        </DropdownMenu>

        <Button
          variant={showWeekends ? 'secondary' : 'outline'}
          size="sm"
          className="max-md:flex-1"
          disabled={view === 'day'}
          onClick={onToggleWeekends}
          aria-pressed={showWeekends}
          title={view === 'day' ? t('weekendsDayHint') : undefined}
        >
          <CalendarRange className="mr-1.5 h-3.5 w-3.5" />
          {t('weekends')}
        </Button>

        <ButtonGroup className="max-md:order-first max-md:flex-1">
          <Button
            variant={view === 'day' ? 'default' : 'outline'}
            size="sm"
            className="max-md:flex-1"
            onClick={() => onViewChange('day')}
            aria-pressed={view === 'day'}
          >
            <Clock className="h-3.5 w-3.5" />
            {t('day')}
          </Button>
          <Button
            variant={view === 'week' ? 'default' : 'outline'}
            size="sm"
            className="max-md:flex-1"
            onClick={() => onViewChange('week')}
            aria-pressed={view === 'week'}
          >
            <CalendarDays className="h-3.5 w-3.5" />
            {t('week')}
          </Button>
        </ButtonGroup>

        {onTimeOff && (
          <Button variant="outline" size="sm" className="max-md:flex-1" onClick={onTimeOff}>
            <UserX className="mr-1.5 h-3.5 w-3.5" />
            {tc('timeOff.button')}
          </Button>
        )}

        {/* For the wall screen, so a phone does not offer it. */}
        <Button variant="outline" size="sm" className="max-md:hidden" asChild>
          {/* Carry what you are looking at into the display, so opening the
              presenter shows the same thing rather than resetting to defaults. */}
          <Link
            href={`/work-board/presenter?view=week&group=${grouping}&layout=${layout}`}
            target="_blank"
          >
            <Monitor className="mr-1.5 h-3.5 w-3.5" />
            {t('presenter')}
          </Link>
        </Button>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" className="max-md:order-first">
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              {t('add')}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={onAddTech}>{t('addTechnician')}</DropdownMenuItem>
            <DropdownMenuItem onClick={onAddBay}>{t('addBay')}</DropdownMenuItem>
            {onTimeOff && (
              <DropdownMenuItem onClick={onTimeOff}>{tc('timeOff.add')}</DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  )
}
