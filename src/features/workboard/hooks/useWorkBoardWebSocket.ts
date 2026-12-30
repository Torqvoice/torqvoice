'use client'

import { useEffect } from 'react'
import { useDateSettings } from '@/components/date-settings-context'
import { useRealtime, useRealtimeState } from '@/features/realtime/RealtimeProvider'
import { createRefreshGovernor } from '@/features/realtime/refresh-governor'
import { useWorkBoardStore } from '../store/workboardStore'
import { getBoardJobs, getUnassignedJobs, type WorkBoardJob } from '../Actions/boardActions'
import { touchesWeek } from '../utils/board-time'

type BoardState = ReturnType<typeof useWorkBoardStore.getState>

/** The jobs of the week on screen, read again. */
async function readJobs() {
  const weekStart = useWorkBoardStore.getState().weekStart
  const res = await getBoardJobs(weekStart)
  const store = useWorkBoardStore.getState()
  // Another week opened meanwhile was read by its own load.
  if (res.success && res.data && store.weekStart === weekStart) {
    store.setJobs(res.data as WorkBoardJob[])
  }
}

/** The jobs nobody has yet, read again. */
async function readPool() {
  const res = await getUnassignedJobs()
  if (!res.success || !res.data) return
  useWorkBoardStore
    .getState()
    .setUnassigned(
      res.data.serviceRecords as Parameters<BoardState['setUnassigned']>[0],
      res.data.inspections as Parameters<BoardState['setUnassigned']>[1]
    )
}

async function readTechnicians() {
  const { getTechnicians } = await import('../Actions/technicianActions')
  const res = await getTechnicians()
  if (res.success && res.data) {
    useWorkBoardStore
      .getState()
      .setTechnicians(res.data as Parameters<BoardState['setTechnicians']>[0])
  }
}

async function readWorkBays() {
  const { getWorkBays } = await import('../Actions/workBayActions')
  const res = await getWorkBays()
  if (res.success && res.data) useWorkBoardStore.getState().setWorkBays(res.data)
}

/**
 * Keeps an open board the same as everybody else's.
 *
 * `showsPool` is false for the wall screen, which has no list of unassigned
 * jobs to keep.
 */
export function useWorkBoardWebSocket({ showsPool = true }: { showsPool?: boolean } = {}) {
  const realtime = useRealtime()
  const { timezone } = useDateSettings()
  const { status } = useRealtimeState()

  // The board's "live" light says what the link is actually doing, not that
  // this hook has mounted.
  useEffect(() => {
    useWorkBoardStore
      .getState()
      .setConnection(
        status === 'ready' ? 'open' : status === 'connecting' ? 'connecting' : 'closed'
      )
    return () => useWorkBoardStore.getState().setConnection('closed')
  }, [status])

  useEffect(() => {
    if (!realtime) return

    // Offline for a moment: the board keeps what it has, and the reconnection
    // reads everything again.
    const quietly = (reading: Promise<unknown>) => void reading.catch(() => undefined)
    const jobs = createRefreshGovernor({ refresh: () => quietly(readJobs()) })
    const pool = createRefreshGovernor({
      refresh: () => {
        if (showsPool) quietly(readPool())
      },
    })
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      jobs.visible()
      pool.visible()
    }
    document.addEventListener('visibilitychange', onVisible)

    /** A job as it now stands: on this board, on another week, or on none. */
    const place = (job: WorkBoardJob) => {
      const store = useWorkBoardStore.getState()
      const onBoard = Boolean(job.technicianId || job.workBayId)
      if (onBoard && touchesWeek(job, store.weekStart, timezone)) store.addJob(job)
      else store.removeJob(job.id)
      if (onBoard) store.removeFromUnassigned(job.id, job.type)
      else pool.request()
    }

    const stopResync = realtime.onResync(() => {
      jobs.request()
      pool.request()
      quietly(readTechnicians())
      quietly(readWorkBays())
    })

    const stopEvents = realtime.onLegacy('workboard', (raw) => {
      const store = useWorkBoardStore.getState()
      // The board's own events, which still travel on the workshop channel
      // (see lib/realtime for the record rooms that will replace them).
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const data = raw as any
      if (!data?.type) return
      switch (data.type) {
        case 'job_assigned':
        case 'job_moved':
        case 'job_scheduled':
          place(data.job as WorkBoardJob)
          break

        case 'job_unassigned':
          store.removeJob(data.jobId)
          pool.request()
          break

        case 'technician_created':
          store.addTechnician(data.technician)
          break

        case 'work_bay_created':
        case 'work_bay_updated':
          store.upsertWorkBay(data.workBay)
          break

        case 'work_bay_removed':
          store.removeWorkBay(data.workBayId as string)
          break

        case 'technician_updated':
        case 'technician_removed':
          // Reload full technician list for updates/removals
          quietly(readTechnicians())
          break

        case 'service_times_updated': {
          const { serviceRecordId, startDateTime, endDateTime } = data
          // Not one of ours: it may have been moved into the week on screen.
          if (!store.jobs.some((j) => j.id === serviceRecordId)) {
            jobs.request()
            break
          }
          const updatedJobs = store.jobs.map((j) =>
            j.type === 'serviceRecord' && j.id === serviceRecordId
              ? { ...j, startDateTime, endDateTime }
              : j
          )
          store.setJobs(updatedJobs)
          store.updateUnassignedTimes(serviceRecordId, startDateTime, endDateTime)
          break
        }

        case 'inspection_times_updated': {
          const { inspectionId, startDateTime, endDateTime } = data
          if (!store.jobs.some((j) => j.id === inspectionId)) {
            jobs.request()
            break
          }
          const updatedJobs = store.jobs.map((j) =>
            j.type === 'inspection' && j.id === inspectionId
              ? { ...j, startDateTime, endDateTime }
              : j
          )
          store.setJobs(updatedJobs)
          store.updateUnassignedTimes(inspectionId, startDateTime, endDateTime)
          break
        }

        case 'job_status_changed': {
          const { serviceRecordId, inspectionId, status } = data

          // Update the status on matching jobs in-place
          const updated = store.jobs.map((j) => {
            if (serviceRecordId && j.type === 'serviceRecord' && j.id === serviceRecordId) {
              return { ...j, status }
            }
            if (inspectionId && j.type === 'inspection' && j.id === inspectionId) {
              return { ...j, status }
            }
            return j
          })
          store.setJobs(updated)

          // A job on the board stays there whatever its status. Any other is
          // either nobody's or on a week that is not on screen, and only the
          // server knows which, so the list is read rather than guessed at.
          if (!store.jobs.some((j) => j.id === (serviceRecordId ?? inspectionId))) pool.request()
          break
        }
      }
    })

    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      stopResync()
      stopEvents()
      jobs.dispose()
      pool.dispose()
    }
  }, [realtime, timezone, showsPool])
}
