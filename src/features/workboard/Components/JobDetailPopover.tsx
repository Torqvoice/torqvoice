'use client'

import { useState, useEffect, useCallback } from 'react'
import Link from 'next/link'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Label } from '@/components/ui/label'
import { Wrench, ClipboardCheck, ExternalLink } from 'lucide-react'
import type { WorkBoardJob } from '../Actions/boardActions'
import {
  addJobHelper,
  removeJobHelper,
  updateServiceTimes,
  updateInspectionTimes,
} from '../Actions/boardActions'
import { cn } from '@/lib/utils'
import { useWorkBoardStore } from '../store/workboardStore'
import { DurationPicker } from './DurationSlider'
import { DateTimePicker } from '@/components/ui/datetime-picker'
import { useDateSettings } from '@/components/date-settings-context'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'
import { endForNewStart, getJobDateRange } from '../utils/datetime'
import { vehicleName } from '@/lib/vehicle-name'
import { useServiceLabels } from '@/features/vehicles/Lib/useServiceLabels'

export function JobDetailPopover({
  job,
  open,
  onOpenChange,
  onRemove,
}: {
  job: WorkBoardJob
  open: boolean
  onOpenChange: (open: boolean) => void
  onRemove: () => void
}) {
  const t = useTranslations('workBoard.jobDetail')
  const tJob = useTranslations('workBoard.job')
  const serviceLabel = useServiceLabels()
  // The board's own clock: the workshop's, not the viewer's browser.
  const { timezone } = useDateSettings()
  const store = useWorkBoardStore()

  const liveJob = store.jobs.find((j) => j.id === job.id) ?? job

  const { start: initStart, end: initEnd } = getJobDateRange(liveJob)
  const [startDate, setStartDate] = useState<Date | undefined>(initStart ?? undefined)
  const [endDate, setEndDate] = useState<Date | undefined>(initEnd ?? undefined)

  useEffect(() => {
    const { start, end } = getJobDateRange(liveJob)
    setStartDate(start ?? undefined)
    setEndDate(end ?? undefined)
  }, [liveJob.id, liveJob.startDateTime, liveJob.endDateTime])

  const isServiceRecord = liveJob.type === 'serviceRecord'

  // A counter sale has no vehicle and a page of its own.
  const detailUrl = !isServiceRecord
    ? `/inspections/${liveJob.id}`
    : liveJob.vehicle
      ? `/vehicles/${liveJob.vehicle.id}/service/${liveJob.id}`
      : `/sales/${liveJob.id}`

  const saveTimes = useCallback(
    async (start: Date | undefined, end: Date | undefined) => {
      if (!start || !end) return
      if (end <= start) {
        toast.error(t('endBeforeStart'))
        return
      }

      store.updateServiceTimes(job.id, start.toISOString(), end.toISOString())

      const action = isServiceRecord ? updateServiceTimes : updateInspectionTimes
      const res = await action({
        id: job.id,
        startDateTime: start,
        endDateTime: end,
      })
      if (!res.success) {
        const { start: origStart, end: origEnd } = getJobDateRange(job)
        if (origStart && origEnd) {
          store.updateServiceTimes(job.id, origStart.toISOString(), origEnd.toISOString())
        }
        toast.error(t('failedTimes'))
      }
    },
    [job, store, t, isServiceRecord]
  )

  // Everybody who could also be put on the job: the board's technicians,
  // less the one who has it.
  const others = store.technicians.filter(
    (tech) => tech.isActive && tech.id !== liveJob.technicianId
  )
  const technicianName = store.technicians.find((tech) => tech.id === liveJob.technicianId)?.name

  /** Put somebody on the job beside its technician, or take them off it. */
  const toggleHelper = async (technicianId: string) => {
    const before = liveJob
    const helping = before.helperIds.includes(technicianId)
    store.updateJob({
      ...before,
      helperIds: helping
        ? before.helperIds.filter((id) => id !== technicianId)
        : [...before.helperIds, technicianId],
    })
    const res = await (helping ? removeJobHelper : addJobHelper)({ id: before.id, technicianId })
    if (res.success && res.data) {
      store.updateJob(res.data)
    } else {
      store.updateJob(before)
      toast.error(t('failedHelper'))
    }
  }

  const handleDurationChange = (hours: number) => {
    if (!startDate) return
    const newEnd = new Date(startDate.getTime() + hours * 3600000)
    setEndDate(newEnd)
    saveTimes(startDate, newEnd)
  }

  const currentHours =
    startDate && endDate ? Math.round((endDate.getTime() - startDate.getTime()) / 3600000) : null

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {isServiceRecord ? (
              <Wrench className="h-4 w-4 shrink-0 text-blue-500" />
            ) : (
              <ClipboardCheck className="h-4 w-4 shrink-0 text-green-500" />
            )}
            {liveJob.title}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          {liveJob.vehicle && (
            <p className="text-sm text-muted-foreground">
              {vehicleName(liveJob.vehicle)}
              {liveJob.vehicle.licensePlate ? ` · ${liveJob.vehicle.licensePlate}` : ''}
            </p>
          )}

          {liveJob.status && (
            <Badge variant="secondary">{serviceLabel.status(liveJob.status)}</Badge>
          )}

          {/* Who else is on the job. A work order with a technician only: an
              inspection is one person's work, and nobody can help on a job
              that nobody has. */}
          {isServiceRecord && liveJob.technicianId && others.length > 0 && (
            <div className="space-y-1.5">
              {/* "Also" on a job needs saying who has it. */}
              {technicianName && (
                <p className="text-sm">
                  <span className="text-muted-foreground">{tJob('technician')}: </span>
                  <span className="font-medium">{technicianName}</span>
                </p>
              )}
              <Label className="text-xs">{t('alsoOnJob')}</Label>
              <div className="flex flex-wrap gap-1">
                {others.map((tech) => {
                  const helping = liveJob.helperIds.includes(tech.id)
                  return (
                    <button
                      key={tech.id}
                      type="button"
                      aria-pressed={helping}
                      onClick={() => void toggleHelper(tech.id)}
                      className={cn(
                        'cursor-pointer rounded-md border px-2.5 py-1 text-xs font-medium transition-colors pointer-coarse:min-h-9',
                        helping
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-border bg-background text-foreground hover:bg-muted'
                      )}
                    >
                      {tech.name}
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          <DurationPicker
            value={currentHours}
            onChange={handleDurationChange}
            disabled={!startDate}
          />

          <div className="space-y-1.5">
            <Label className="text-xs">{t('startTime')}</Label>
            <DateTimePicker
              value={startDate}
              onChange={(d) => {
                setStartDate(d)
                const newEnd = d ? endForNewStart(d, startDate, endDate) : endDate
                setEndDate(newEnd)
                saveTimes(d, newEnd)
              }}
              timeZone={timezone}
              granularity="minute"
              hourCycle={24}
              placeholder={t('startTime')}
            />
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">{t('endTime')}</Label>
            <DateTimePicker
              value={endDate}
              onChange={(d) => {
                setEndDate(d)
                saveTimes(startDate, d)
              }}
              timeZone={timezone}
              granularity="minute"
              hourCycle={24}
              placeholder={t('endTime')}
            />
          </div>

          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline" size="sm" className="flex-1">
              <Link href={detailUrl}>
                <ExternalLink className="mr-1.5 h-3.5 w-3.5" />
                {t('viewDetails')}
              </Link>
            </Button>
            <Button variant="outline" size="sm" className="flex-1" onClick={onRemove}>
              {t('remove')}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
