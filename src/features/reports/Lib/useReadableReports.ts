import { useMemo } from 'react'
import { useLocale } from 'next-intl'
import { useDateSettings } from '@/components/date-settings-context'
import { useServiceLabels } from '@/features/vehicles/Lib/useServiceLabels'
import type {
  JobAnalyticsReport,
  RevenueReport,
  ServiceReport,
  VehicleReportData,
} from '../Schema/reportTypes'

const ENGLISH_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/**
 * The reports with statuses, job types and weekdays in the reader's words.
 *
 * They come from the server as stored ("in-progress", "Monday"). Each table
 * and chart used to translate them on its own, and those that forgot, with
 * the PDF and the CSV file, showed the stored value. Done once here, the
 * screen, the PDF and the file all say the same. The week starts on the day
 * the workshop has set.
 */
export function useReadableReports({
  revenue,
  service,
  jobAnalytics,
  vehicle,
}: {
  revenue: RevenueReport | null
  service: ServiceReport | null
  jobAnalytics: JobAnalyticsReport | null
  vehicle: VehicleReportData | null
}) {
  const label = useServiceLabels()
  const locale = useLocale()
  const { weekStartDay } = useDateSettings()

  return {
    revenueData: useMemo(
      () =>
        revenue && {
          ...revenue,
          byType: revenue.byType.map((row) => ({ ...row, type: label.type(row.type) })),
        },
      [revenue, label]
    ),
    serviceData: useMemo(
      () =>
        service && {
          ...service,
          // One row a status: some jobs hold an older spelling of the same word.
          byStatus: Object.entries(
            service.byStatus.reduce<Record<string, number>>((counts, row) => {
              const status = label.status(row.status)
              return { ...counts, [status]: (counts[status] ?? 0) + row.count }
            }, {})
          ).map(([status, count]) => ({ status, count })),
          byType: service.byType.map((row) => ({ ...row, type: label.type(row.type) })),
        },
      [service, label]
    ),
    jobAnalyticsData: useMemo(() => {
      if (!jobAnalytics) return null
      const dayName = (day: string, weekday: 'long' | 'short') =>
        // January 4, 1970 was a Sunday.
        new Intl.DateTimeFormat(locale, { weekday, timeZone: 'UTC' }).format(
          Date.UTC(1970, 0, 4 + ENGLISH_DAYS.indexOf(day))
        )
      const order = (day: string) => (ENGLISH_DAYS.indexOf(day) - weekStartDay + 7) % 7
      return {
        ...jobAnalytics,
        topServiceTypes: jobAnalytics.topServiceTypes.map((row) => ({
          ...row,
          type: label.type(row.type),
        })),
        dayOfWeek: [...jobAnalytics.dayOfWeek]
          .sort((a, b) => order(a.day) - order(b.day))
          .map((row) => ({
            ...row,
            day: dayName(row.day, 'long'),
            shortDay: dayName(row.day, 'short'),
          })),
      }
    }, [jobAnalytics, label, locale, weekStartDay]),
    vehicleData: useMemo(
      () =>
        vehicle && {
          ...vehicle,
          serviceTypeBreakdown: vehicle.serviceTypeBreakdown.map((row) => ({
            ...row,
            type: label.type(row.type),
          })),
          serviceHistory: vehicle.serviceHistory.map((row) => ({
            ...row,
            type: label.type(row.type),
            status: label.status(row.status),
          })),
        },
      [vehicle, label]
    ),
  }
}
