'use client'

import { Wrench, ClipboardCheck } from 'lucide-react'
import type { Technician } from '../store/workboardStore'
import type { WorkBoardJob } from '../Actions/boardActions'
import { jobOverlapsDate } from '../utils/datetime'
import { normalizeStatus } from '../utils/job-colors'
import { UNLANED } from '../utils/lanes'
import { useTranslations } from 'next-intl'
import { vehicleName } from '@/lib/vehicle-name'

const STATUS_COLUMNS = [
  { key: 'pending', i18nKey: 'pending', color: 'bg-yellow-500' },
  { key: 'in-progress', i18nKey: 'inProgress', color: 'bg-orange-500' },
  { key: 'waiting-parts', i18nKey: 'waitingParts', color: 'bg-red-500' },
  { key: 'completed', i18nKey: 'completed', color: 'bg-emerald-500' },
] as const

/**
 * The column a job stands in. A booked job has not been started, so it waits
 * with the pending ones, and an inspection's `in_progress` is the same thing
 * as a work order's `in-progress`.
 */
function columnOf(job: WorkBoardJob): string {
  const status = normalizeStatus(job.status)
  return status === 'scheduled' ? 'pending' : status
}

function KanbanCard({ job, withLabel }: { job: WorkBoardJob; withLabel?: string | null }) {
  const isServiceRecord = job.type === 'serviceRecord'

  return (
    <div
      className={
        // In the row of somebody helping on it, the job is an outline.
        withLabel
          ? 'rounded-lg border border-dashed border-foreground/40 bg-background/80 p-2.5'
          : 'rounded-lg border bg-card p-2.5 shadow-sm'
      }
      data-testid={withLabel ? 'job-shadow' : undefined}
    >
      <div className="flex items-center gap-1.5">
        {isServiceRecord ? (
          <Wrench className="h-4 w-4 shrink-0 text-blue-500" />
        ) : (
          <ClipboardCheck className="h-4 w-4 shrink-0 text-green-500" />
        )}
        <span className="truncate text-sm font-semibold">{job.title}</span>
      </div>
      {job.vehicle && (
        <p className="mt-1 truncate text-sm text-muted-foreground">
          {vehicleName(job.vehicle)}
          {job.vehicle.licensePlate ? ` · ${job.vehicle.licensePlate}` : ''}
        </p>
      )}
      {withLabel && (
        <p className="mt-1 truncate text-xs font-medium text-muted-foreground">{withLabel}</p>
      )}
    </div>
  )
}

export function PresenterKanbanView({
  date,
  technicians,
  assignments,
}: {
  date: string
  technicians: Technician[]
  assignments: WorkBoardJob[]
}) {
  const t = useTranslations('workBoard.presenter')
  const tJob = useTranslations('workBoard.job')
  const tLanes = useTranslations('workBoard.board.lanes')
  // Every job of the day but the cancelled ones, which are nobody's work.
  const dayAssignments = assignments.filter(
    (a) => jobOverlapsDate(a, date) && columnOf(a) !== 'cancelled'
  )
  const nameOf = new Map(technicians.map((tech) => [tech.id, tech.name]))

  // One row a person, with their own jobs and the ones they are helping on:
  // both are what they are doing today. Then the jobs that are booked on a
  // bay but have nobody on them yet, or whose technician has left: counted in
  // the headings above, so they have to be found below.
  const rows: { id: string; name: string; color: string; jobs: WorkBoardJob[] }[] = technicians.map(
    (tech) => ({
      id: tech.id,
      name: tech.name,
      color: tech.color,
      jobs: dayAssignments.filter(
        (a) => a.technicianId === tech.id || a.helperIds.includes(tech.id)
      ),
    })
  )
  const nobodys = dayAssignments.filter((a) => !a.technicianId || !nameOf.has(a.technicianId))
  if (nobodys.length > 0) {
    rows.push({
      id: UNLANED,
      name: tLanes('noTechnician'),
      color: 'var(--muted-foreground)',
      jobs: nobodys,
    })
  }

  if (rows.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <p className="text-lg text-muted-foreground">{t('noTechnicians')}</p>
      </div>
    )
  }

  return (
    <div className="flex-1 overflow-auto">
      <div
        className="grid h-full"
        // Nobody scrolls a wall screen: a row grows to hold all of its jobs,
        // and several stand side by side, rather than hiding behind the first.
        style={{
          gridTemplateColumns: `140px repeat(${STATUS_COLUMNS.length}, minmax(0, 1fr))`,
          gridTemplateRows: `auto repeat(${rows.length}, minmax(min-content, 1fr))`,
        }}
      >
        <div className="border-b p-2" />
        {STATUS_COLUMNS.map((col) => {
          const count = dayAssignments.filter((a) => columnOf(a) === col.key).length
          return (
            <div
              key={col.key}
              className="flex items-center justify-center gap-2 border-b border-l p-2"
            >
              <div className={`h-2.5 w-2.5 rounded-full ${col.color}`} />
              <span className="text-sm font-semibold">{t(`statusLabels.${col.i18nKey}`)}</span>
              <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium">{count}</span>
            </div>
          )
        })}

        {rows.map((row) => {
          return (
            <div key={row.id} className="contents">
              <div className="flex items-center gap-2 border-b p-2">
                <div
                  className="h-3 w-3 shrink-0 rounded-full"
                  style={{ backgroundColor: row.color }}
                />
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">{row.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {row.jobs.length === 1
                      ? t('job', { count: row.jobs.length })
                      : t('jobs', { count: row.jobs.length })}
                  </p>
                </div>
              </div>

              {STATUS_COLUMNS.map((col) => {
                const cellJobs = row.jobs
                  .filter((a) => columnOf(a) === col.key)
                  .sort((a, b) => a.sortOrder - b.sortOrder)
                return (
                  <div
                    key={`${row.id}-${col.key}`}
                    className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] content-start gap-1.5 border-b border-l p-1.5"
                  >
                    {cellJobs.map((job) => {
                      const helping = row.id !== UNLANED && job.technicianId !== row.id
                      const leadName = job.technicianId ? nameOf.get(job.technicianId) : null
                      return (
                        <KanbanCard
                          key={job.id}
                          job={job}
                          withLabel={
                            helping
                              ? leadName
                                ? tJob('with', { name: leadName })
                                : tJob('helping')
                              : null
                          }
                        />
                      )
                    })}
                  </div>
                )
              })}
            </div>
          )
        })}
      </div>
    </div>
  )
}
