'use client'

import { useMemo } from 'react'
import { useTranslations } from 'next-intl'
import type { WorkBoardJob } from '../../Actions/boardActions'
import { MINUTES_IN_DAY, isUnscheduled, resolveJobOnDay } from '../../utils/layout'
import { UnscheduledStrip } from './UnscheduledStrip'

/**
 * The jobs a week cannot draw, above it: those with a lane but no time, and
 * those on weekend days that are not shown. Both layouts have it, or a job
 * would be on the one and missing from the other.
 */
export function OffGridJobs({
  jobs,
  hiddenDays,
  onOpenJob,
  onShowHiddenDays,
}: {
  jobs: WorkBoardJob[]
  /** Days left out of the grid. */
  hiddenDays?: string[]
  onOpenJob: (job: WorkBoardJob) => void
  onShowHiddenDays?: () => void
}) {
  const t = useTranslations('workBoard.week')
  const unscheduled = useMemo(() => jobs.filter(isUnscheduled), [jobs])
  const hiddenCount = useMemo(() => {
    if (!hiddenDays?.length) return 0
    return jobs.filter(
      (job) =>
        !isUnscheduled(job) &&
        hiddenDays.some((day) =>
          resolveJobOnDay(job, day, { startMins: 0, endMins: MINUTES_IN_DAY })
        )
    ).length
  }, [jobs, hiddenDays])

  return (
    <>
      <UnscheduledStrip jobs={unscheduled} onOpenJob={onOpenJob} />
      {hiddenCount > 0 && (
        <button
          type="button"
          onClick={onShowHiddenDays}
          className="self-start rounded-md border border-dashed px-2 py-1 text-[11px] text-muted-foreground hover:bg-muted"
        >
          {t('hiddenDays', { count: hiddenCount })}
        </button>
      )}
    </>
  )
}
