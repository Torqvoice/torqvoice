'use client'

import { interactiveRow } from '@/lib/interactive-row'
import { useDraggable } from '@dnd-kit/core'
import { CSS } from '@dnd-kit/utilities'
import Link from 'next/link'
import { ChevronRight, Clock, GripVertical, Users, Wrench, ClipboardCheck } from 'lucide-react'
import type { WorkBoardJob } from '../Actions/boardActions'
import { getJobDateRange, getDurationMinutes } from '../utils/datetime'
import { formatDuration } from './DurationSlider'
import { PromiseOverdueMark } from './PromiseOverdueMark'
import { useFormatDate } from '@/lib/use-format-date'
import { vehicleName } from '@/lib/vehicle-name'
import { useServiceLabels } from '@/features/vehicles/Lib/useServiceLabels'
import type { UnassignedInspection, UnassignedServiceRecord } from '../store/workboardStore'

/** How many people are on a job besides its technician, on the card itself. */
export function TeamCount({ count }: { count: number }) {
  if (count <= 0) return null
  return (
    <span
      className="inline-flex items-center gap-0.5 rounded bg-muted px-1 py-0.5 text-[10px] font-medium tabular-nums"
      data-testid="job-team-count"
    >
      <Users className="h-2.5 w-2.5" />+{count}
    </span>
  )
}

export function BoardJobCard({ job, onClick }: { job: WorkBoardJob; onClick?: () => void }) {
  const serviceLabel = useServiceLabels()
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: job.id,
    data: { job },
  })

  const style = transform
    ? {
        transform: CSS.Translate.toString(transform),
        zIndex: isDragging ? 50 : undefined,
        opacity: isDragging ? 0.5 : undefined,
      }
    : undefined

  const isServiceRecord = job.type === 'serviceRecord'

  const { start, end } = getJobDateRange(job)
  const durationMins = start && end ? getDurationMinutes(start, end) : null

  return (
    <div
      ref={setNodeRef}
      style={style}
      className="group flex cursor-pointer items-start gap-1 rounded-md border bg-card p-1.5 text-xs shadow-sm transition-shadow hover:shadow-md"
      {...(onClick ? interactiveRow(onClick) : {})}
    >
      <button
        {...listeners}
        {...attributes}
        className="mt-0.5 shrink-0 cursor-grab touch-none text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 pointer-coarse:opacity-100 active:cursor-grabbing"
        onClick={(e) => e.stopPropagation()}
      >
        <GripVertical className="h-3 w-3" />
      </button>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1">
          {isServiceRecord ? (
            <Wrench className="h-3 w-3 shrink-0 text-blue-500" />
          ) : (
            <ClipboardCheck className="h-3 w-3 shrink-0 text-green-500" />
          )}
          <span className="truncate font-medium">{job.title}</span>
        </div>
        {job.vehicle && (
          <p className="truncate text-muted-foreground">
            {vehicleName(job.vehicle)}
            {job.vehicle.licensePlate ? ` · ${job.vehicle.licensePlate}` : ''}
          </p>
        )}
        {/* Wraps: a card in a narrow day column would otherwise cut off
            whichever chip came last. */}
        <div className="flex flex-wrap items-center gap-1">
          {job.status && (
            <span className="inline-block rounded bg-muted px-1 py-0.5 text-[10px]">
              {serviceLabel.status(job.status)}
            </span>
          )}
          {durationMins != null && durationMins > 0 && (
            <span className="inline-flex items-center gap-0.5 rounded bg-blue-500/10 px-1 py-0.5 text-[10px] text-blue-600 dark:text-blue-400">
              <Clock className="h-2.5 w-2.5" />
              {formatDuration(durationMins)}
            </span>
          )}
          <TeamCount count={job.helperIds.length} />
          <PromiseOverdueMark job={job} />
        </div>
      </div>
    </div>
  )
}

/**
 * The day and time a waiting job is already booked for, on the workshop's
 * clock, so nobody plans it as if the customer had no appointment.
 */
function BookedFor({ start, end }: { start?: Date | string | null; end?: Date | string | null }) {
  const { formatDate, formatDateTime, formatTime } = useFormatDate()
  if (!start) return null
  const until = !end
    ? null
    : formatDate(start) === formatDate(end)
      ? formatTime(end)
      : formatDateTime(end)
  return (
    <p className="mt-0.5 flex items-center gap-1 text-[10px]" data-testid="unassigned-booked">
      <Clock className="h-2.5 w-2.5 shrink-0" />
      <span className="truncate">
        {formatDateTime(start)}
        {until && ` – ${until}`}
      </span>
    </p>
  )
}

export function UnassignedJobCard({
  job,
  type,
}: {
  job: UnassignedServiceRecord | UnassignedInspection
  type: 'serviceRecord' | 'inspection'
}) {
  const dragId = type === 'serviceRecord' ? `unassigned-sr-${job.id}` : `unassigned-insp-${job.id}`

  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: dragId,
    data: { job, type },
  })

  const style = transform
    ? {
        transform: CSS.Translate.toString(transform),
        zIndex: isDragging ? 50 : undefined,
        opacity: isDragging ? 0.5 : undefined,
      }
    : undefined

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...listeners}
      {...attributes}
      // A finger moving up or down scrolls the list; sideways, towards the
      // board, it picks the job up.
      className="flex cursor-grab touch-pan-y items-start gap-1 rounded-md border bg-card p-1.5 text-xs shadow-sm active:cursor-grabbing"
    >
      <UnassignedJobBody job={job} type={type} />
    </div>
  )
}

/**
 * The same card in the phone's drawer, where there is no board to drag it to:
 * tapping it opens the job.
 */
export function UnassignedJobLink({
  job,
  type,
}: {
  job: UnassignedServiceRecord | UnassignedInspection
  type: 'serviceRecord' | 'inspection'
}) {
  const href =
    type === 'inspection'
      ? `/inspections/${job.id}`
      : job.vehicle
        ? `/vehicles/${job.vehicle.id}/service/${job.id}`
        : `/sales/${job.id}`
  return (
    <Link
      href={href}
      className="flex items-center gap-2 rounded-md border bg-card px-3 py-2 text-sm shadow-sm active:bg-muted/50"
    >
      <UnassignedJobBody job={job} type={type} />
      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
    </Link>
  )
}

function UnassignedJobBody({
  job,
  type,
}: {
  job: UnassignedServiceRecord | UnassignedInspection
  type: 'serviceRecord' | 'inspection'
}) {
  const isServiceRecord = type === 'serviceRecord'
  const title = isServiceRecord
    ? (job as { title: string }).title
    : (job as { template: { name: string } }).template.name

  return (
    <div className="min-w-0 flex-1">
      <div className="flex items-center gap-1">
        {isServiceRecord ? (
          <Wrench className="h-3 w-3 shrink-0 text-blue-500" />
        ) : (
          <ClipboardCheck className="h-3 w-3 shrink-0 text-green-500" />
        )}
        <span className="truncate font-medium">{title}</span>
      </div>
      {job.vehicle && (
        <p className="truncate text-muted-foreground">
          {vehicleName(job.vehicle)}
          {job.vehicle.licensePlate ? ` · ${job.vehicle.licensePlate}` : ''}
        </p>
      )}
      <BookedFor start={job.startDateTime} end={job.endDateTime} />
    </div>
  )
}
