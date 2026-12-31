import type {
  JobAnalyticsReport,
  RevenueReport,
  ServiceReport,
  TaxReport,
  VehicleReportData,
} from '../Schema/reportTypes'

const ENGLISH_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/** A work order's stored status and type, in words. */
export interface ServiceWords {
  status: (value: string) => string
  type: (value: string) => string
}

/*
 * The reports come from the server as stored ("in-progress", "Monday"). Each
 * table and chart used to translate them on its own, and those that forgot,
 * with the PDF, the CSV file and the report sent by email, showed the stored
 * value. Done here, they all say the same.
 */

/** "2026-12" as "Dec 2026". The stored month stays beside it, the CSV file sorts by it. */
const withMonthNames = <T extends { month: string }>(rows: T[], locale: string) => {
  const names = new Intl.DateTimeFormat(locale, {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })
  return rows.map((row) => ({ ...row, monthName: names.format(new Date(`${row.month}-01`)) }))
}

export const readableRevenue = (
  report: RevenueReport,
  words: ServiceWords,
  locale: string
): RevenueReport => ({
  ...report,
  monthly: withMonthNames(report.monthly, locale),
  byType: report.byType.map((row) => ({ ...row, type: words.type(row.type) })),
})

export const readableTax = (report: TaxReport, locale: string): TaxReport => ({
  ...report,
  monthly: withMonthNames(report.monthly, locale),
})

export const readableServices = (report: ServiceReport, words: ServiceWords): ServiceReport => ({
  ...report,
  // One row a status: some jobs hold an older spelling of the same word.
  byStatus: Object.entries(
    report.byStatus.reduce<Record<string, number>>((counts, row) => {
      const status = words.status(row.status)
      return { ...counts, [status]: (counts[status] ?? 0) + row.count }
    }, {})
  ).map(([status, count]) => ({ status, count })),
  byType: report.byType.map((row) => ({ ...row, type: words.type(row.type) })),
})

/** The week starts on the day the workshop has set, 0 for Sunday. */
export function readableJobAnalytics(
  report: JobAnalyticsReport,
  words: ServiceWords,
  locale: string,
  weekStartDay: number
): JobAnalyticsReport {
  const dayName = (day: string, weekday: 'long' | 'short') =>
    // January 4, 1970 was a Sunday.
    new Intl.DateTimeFormat(locale, { weekday, timeZone: 'UTC' }).format(
      Date.UTC(1970, 0, 4 + ENGLISH_DAYS.indexOf(day))
    )
  const order = (day: string) => (ENGLISH_DAYS.indexOf(day) - weekStartDay + 7) % 7
  return {
    ...report,
    topServiceTypes: report.topServiceTypes.map((row) => ({ ...row, type: words.type(row.type) })),
    monthlyTrend: withMonthNames(report.monthlyTrend, locale),
    dayOfWeek: [...report.dayOfWeek]
      .sort((a, b) => order(a.day) - order(b.day))
      .map((row) => ({
        ...row,
        day: dayName(row.day, 'long'),
        shortDay: dayName(row.day, 'short'),
      })),
  }
}

export const readableVehicle = (
  report: VehicleReportData,
  words: ServiceWords,
  locale: string
): VehicleReportData => ({
  ...report,
  monthlyCosts: withMonthNames(report.monthlyCosts, locale),
  serviceTypeBreakdown: report.serviceTypeBreakdown.map((row) => ({
    ...row,
    type: words.type(row.type),
  })),
  serviceHistory: report.serviceHistory.map((row) => ({
    ...row,
    type: words.type(row.type),
    status: words.status(row.status),
  })),
})
