import { useMemo } from 'react'
import { useLocale } from 'next-intl'
import { useDateSettings } from '@/components/date-settings-context'
import { useServiceLabels } from '@/features/vehicles/Lib/useServiceLabels'
import {
  readableJobAnalytics,
  readableRevenue,
  readableServices,
  readableTax,
  readableVehicle,
} from './readableReports'
import type {
  JobAnalyticsReport,
  RevenueReport,
  ServiceReport,
  TaxReport,
  VehicleReportData,
} from '../Schema/reportTypes'

/** The reports on screen with statuses, job types, weekdays and months in the reader's words. */
export function useReadableReports({
  revenue,
  tax,
  service,
  jobAnalytics,
  vehicle,
}: {
  revenue: RevenueReport | null
  tax: TaxReport | null
  service: ServiceReport | null
  jobAnalytics: JobAnalyticsReport | null
  vehicle: VehicleReportData | null
}) {
  const words = useServiceLabels()
  const locale = useLocale()
  const { weekStartDay } = useDateSettings()

  return {
    revenueData: useMemo(
      () => revenue && readableRevenue(revenue, words, locale),
      [revenue, words, locale]
    ),
    taxData: useMemo(() => tax && readableTax(tax, locale), [tax, locale]),
    serviceData: useMemo(() => service && readableServices(service, words), [service, words]),
    jobAnalyticsData: useMemo(
      () => jobAnalytics && readableJobAnalytics(jobAnalytics, words, locale, weekStartDay),
      [jobAnalytics, words, locale, weekStartDay]
    ),
    vehicleData: useMemo(
      () => vehicle && readableVehicle(vehicle, words, locale),
      [vehicle, words, locale]
    ),
  }
}
