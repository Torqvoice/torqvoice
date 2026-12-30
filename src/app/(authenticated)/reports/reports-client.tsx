'use client'

import { taxRateLabel } from '@/features/reports/Lib/taxRateLabel'

import { interactiveRow } from '@/lib/interactive-row'
import { formatQuantity } from '@/lib/format-quantity'
import { useState, useEffect, useCallback, useRef } from 'react'
import { rememberCompletedOnly } from '@/lib/completed-only-preference'
import { useSearchParams, useRouter, usePathname } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'
import { format } from 'date-fns'
import type { DateRange } from 'react-day-picker'
import { AppCard } from '@/components/app-card'
import { Card, CardHeader, CardContent, CardTitle } from '@/components/ui/card'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Loader2,
  BarChart3,
  Package,
  Users,
  DollarSign,
  Download,
  TrendingUp,
  AlertTriangle,
  Wrench,
  Cog,
  CalendarIcon,
  CalendarDays,
  FileText,
  UserCheck,
  Receipt,
  Clock,
  ArrowUpDown,
  Landmark,
  Car,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Timer,
  Gauge,
  CheckCircle2,
  Circle,
} from 'lucide-react'
import {
  getRevenueReport,
  getServiceReport,
  getCustomerReport,
  getInventoryReport,
  getTechnicianReport,
  getPartsUsageReport,
  getJobAnalyticsReport,
  getCustomerRetentionReport,
  getTaxReport,
  getPastDueInvoicesReport,
  getVehicleReport,
  getTechnicianTimeReport,
} from '@/features/reports/Actions/reportActions'
import { useCurrencySettings, useFormatCurrency } from '@/components/currency-settings-context'
import { useDateSettings } from '@/components/date-settings-context'
import { useFormatDate } from '@/lib/use-format-date'
import { dayKeyToLocalDate, workshopTodayKey } from '@/lib/workshop-datetime'
import type {
  RevenueReport,
  ServiceReport,
  CustomerReport,
  InventoryReport,
  TechnicianReport,
  PartsUsageReport,
  JobAnalyticsReport,
  CustomerRetentionReport,
  TaxReport,
  PastDueInvoicesReport,
  VehicleReportData,
  TechnicianTimeReport,
} from '@/features/reports/Schema/reportTypes'
import { RevenueBarChart, RevenueTypeDonut } from '@/features/reports/Components/RevenueCharts'
import { ServiceStatusChart, ServiceTypeDonut } from '@/features/reports/Components/ServiceCharts'
import { TopCustomersChart } from '@/features/reports/Components/CustomerCharts'
import {
  TechnicianBarChart,
  TechnicianTimeChart,
} from '@/features/reports/Components/TechnicianCharts'
import { PartsDonut } from '@/features/reports/Components/PartsCharts'
import {
  DayOfWeekChart,
  ServiceTypeAnalyticsDonut,
  MonthlyTrendChart,
} from '@/features/reports/Components/JobAnalyticsCharts'
import { RetentionBarChart } from '@/features/reports/Components/RetentionCharts'
import { TaxBarChart } from '@/features/reports/Components/TaxCharts'
import { VehicleCostBarChart } from '@/features/reports/Components/VehicleCharts'
import { VehicleCombobox } from '@/features/quotes/Components/VehicleCombobox'
import {
  exportRevenueCsv,
  exportServicesCsv,
  exportCustomersCsv,
  exportInventoryCsv,
  exportTechniciansCsv,
  exportPartsCsv,
  exportJobAnalyticsCsv,
  exportRetentionCsv,
  exportTaxCsv,
  exportPastDueInvoicesCsv,
  exportVehicleReportCsv,
  exportTechnicianTimeCsv,
} from '@/features/reports/Components/csv-export'
import { ReportPDF } from '@/features/reports/Components/ReportPDF'
import { pdf } from '@react-pdf/renderer'
import { useServiceLabels } from '@/features/vehicles/Lib/useServiceLabels'
import { vehicleName } from '@/lib/vehicle-name'

type ReportTab =
  | 'financial'
  | 'services'
  | 'customers'
  | 'inventory'
  | 'technicians'
  | 'parts'
  | 'job-analytics'
  | 'retention'
  | 'vehicles'
type FinancialSubTab = 'revenue' | 'past-due-invoices' | 'tax'
type TechnicianSubTab = 'overview' | 'clocked-time'
type PastDueSortKey = 'customerName' | 'amountDue' | 'daysPastDue'
type PastDueSortDir = 'asc' | 'desc'

interface ReportsClientProps {
  currencyCode: string
  primaryColor: string
  organizationName: string
  /** Whether the "completed only" switch was left on in this browser. */
  initialCompletedOnly?: boolean
}

const PARTS_PAGE_SIZE = 20

const VALID_TABS: ReportTab[] = [
  'financial',
  'services',
  'customers',
  'inventory',
  'technicians',
  'parts',
  'job-analytics',
  'retention',
  'vehicles',
]
const VALID_SUB_TABS: FinancialSubTab[] = ['revenue', 'past-due-invoices', 'tax']
const VALID_TECH_SUB_TABS: TechnicianSubTab[] = ['overview', 'clocked-time']

export default function ReportsClient({
  currencyCode,
  primaryColor,
  organizationName,
  initialCompletedOnly = false,
}: ReportsClientProps) {
  const formatCurrency = useFormatCurrency()
  const { currencyFormat } = useCurrencySettings()
  const t = useTranslations('reports')
  const serviceLabel = useServiceLabels()
  const searchParams = useSearchParams()
  const router = useRouter()
  const pathname = usePathname()
  // The workshop's day, not the viewer's: a London viewer of an Auckland
  // workshop otherwise ends the range on a day the workshop has left behind.
  const { timezone } = useDateSettings()
  // Days in the workshop's date format: the picked range and the day columns.
  const { formatDay } = useFormatDate()
  const workshopToday = dayKeyToLocalDate(workshopTodayKey(timezone))
  const currentYear = workshopToday.getFullYear()

  const initialTab = (
    VALID_TABS.includes(searchParams.get('tab') as ReportTab)
      ? searchParams.get('tab')
      : 'financial'
  ) as ReportTab
  const initialSubTab = (
    VALID_SUB_TABS.includes(searchParams.get('subtab') as FinancialSubTab)
      ? searchParams.get('subtab')
      : 'revenue'
  ) as FinancialSubTab

  const [activeTab, setActiveTab] = useState<ReportTab>(initialTab)
  const [financialSubTab, setFinancialSubTab] = useState<FinancialSubTab>(initialSubTab)
  const initialTechSubTab = (
    VALID_TECH_SUB_TABS.includes(searchParams.get('subtab') as TechnicianSubTab)
      ? searchParams.get('subtab')
      : 'overview'
  ) as TechnicianSubTab
  const [technicianSubTab, setTechnicianSubTab] = useState<TechnicianSubTab>(initialTechSubTab)
  const [technicianTimeData, setTechnicianTimeData] = useState<TechnicianTimeReport | null>(null)

  const updateUrl = useCallback(
    (tab: string, subtab?: string) => {
      const params = new URLSearchParams(searchParams.toString())
      params.set('tab', tab)
      if (subtab) {
        params.set('subtab', subtab)
      } else {
        params.delete('subtab')
      }
      router.replace(`${pathname}?${params.toString()}`, { scroll: false })
    },
    [searchParams, router, pathname]
  )
  const [dateRange, setDateRange] = useState<DateRange>({
    from: new Date(currentYear, 0, 1),
    to: workshopToday,
  })
  const [pendingDateRange, setPendingDateRange] = useState<DateRange>(dateRange)
  const [datePickerOpen, setDatePickerOpen] = useState(false)
  const [completedOnly, setCompletedOnly] = useState(initialCompletedOnly)
  // Read by fetchReport, so a toggle refetches with the new value straight away
  // rather than with the one its callback closed over.
  const completedOnlyRef = useRef(initialCompletedOnly)
  const [loading, setLoading] = useState(false)

  // Past due invoices state
  const [pastDueFilter, setPastDueFilter] = useState<string>('all')
  const [pastDueSortKey, setPastDueSortKey] = useState<PastDueSortKey>('daysPastDue')
  const [pastDueSortDir, setPastDueSortDir] = useState<PastDueSortDir>('desc')

  const [revenueData, setRevenueData] = useState<RevenueReport | null>(null)
  const [serviceData, setServiceData] = useState<ServiceReport | null>(null)
  const [customerData, setCustomerData] = useState<CustomerReport | null>(null)
  const [inventoryData, setInventoryData] = useState<InventoryReport | null>(null)
  const [technicianData, setTechnicianData] = useState<TechnicianReport | null>(null)
  const [partsData, setPartsData] = useState<PartsUsageReport | null>(null)
  const [jobAnalyticsData, setJobAnalyticsData] = useState<JobAnalyticsReport | null>(null)
  const [retentionData, setRetentionData] = useState<CustomerRetentionReport | null>(null)
  const [taxData, setTaxData] = useState<TaxReport | null>(null)
  const [pastDueData, setPastDueData] = useState<PastDueInvoicesReport | null>(null)
  const [vehicleData, setVehicleData] = useState<VehicleReportData | null>(null)
  const [selectedVehicleId, setSelectedVehicleId] = useState<string>('')
  const [historyPage, setHistoryPage] = useState(0)
  const [partsPage, setPartsPage] = useState(0)

  const fmtCurrency = useCallback(
    (value: number) => formatCurrency(value, currencyCode),
    [currencyCode]
  )

  // The reports hold the stored words ("in-progress", "repair", "Monday").
  // Screen, PDF and CSV all draw from these, in the reader's words.
  const wordedType = <T extends { type: string }>(row: T): T => ({
    ...row,
    type: serviceLabel.type(row.type),
  })
  const worded = {
    revenue: revenueData && { ...revenueData, byType: revenueData.byType.map(wordedType) },
    services: serviceData && {
      ...serviceData,
      byType: serviceData.byType.map(wordedType),
      // One row a status: some jobs hold an older spelling of the same word.
      byStatus: Object.entries(
        serviceData.byStatus.reduce<Record<string, number>>((counts, row) => {
          const status = serviceLabel.status(row.status)
          return { ...counts, [status]: (counts[status] ?? 0) + row.count }
        }, {})
      ).map(([status, count]) => ({ status, count })),
    },
    jobAnalytics: jobAnalyticsData && {
      ...jobAnalyticsData,
      topServiceTypes: jobAnalyticsData.topServiceTypes.map(wordedType),
      dayOfWeek: jobAnalyticsData.dayOfWeek.map((row) => ({
        ...row,
        day: t(`days.${row.day.toLowerCase()}`),
      })),
    },
    vehicle: vehicleData && {
      ...vehicleData,
      serviceTypeBreakdown: vehicleData.serviceTypeBreakdown.map(wordedType),
      serviceHistory: vehicleData.serviceHistory.map((row) => ({
        ...wordedType(row),
        status: serviceLabel.status(row.status),
      })),
    },
  }

  type FetchableReport = ReportTab | FinancialSubTab | 'clocked-time'
  // The technicians tab fetches one of two reports depending on its sub-tab.
  const technicianFetchKey = (sub: TechnicianSubTab): FetchableReport =>
    sub === 'clocked-time' ? 'clocked-time' : 'technicians'

  // The newest request for each report. An older one that answers late is
  // dropped, so a slow report for last year never lands under this month.
  const latestRequest = useRef<Partial<Record<FetchableReport, number>>>({})
  const requestCount = useRef(0)
  const inFlight = useRef(0)

  /** Every report counted over the period goes when the period does; its tab reads it again. */
  const clearPeriodReports = () => {
    latestRequest.current = {}
    setRevenueData(null)
    setTaxData(null)
    setServiceData(null)
    setCustomerData(null)
    setTechnicianData(null)
    setTechnicianTimeData(null)
    setPartsData(null)
    setPartsPage(0)
    setJobAnalyticsData(null)
    setRetentionData(null)
    setVehicleData(null)
  }

  const fetchReport = useCallback(
    async (type: FetchableReport, overrideDateRange?: DateRange, overrideVehicleId?: string) => {
      const range = overrideDateRange ?? dateRange
      const request = ++requestCount.current
      latestRequest.current[type] = request
      const keep = <T,>(result: { success: boolean; data?: T }, set: (data: T) => void) => {
        if (latestRequest.current[type] !== request) return
        if (result.success && result.data) set(result.data)
      }
      inFlight.current += 1
      setLoading(true)
      try {
        const dateParams = {
          startDate: range.from ? format(range.from, 'yyyy-MM-dd') : '',
          endDate: range.to ? format(range.to, 'yyyy-MM-dd') : '',
          completedOnly: completedOnlyRef.current,
        }
        switch (type) {
          case 'revenue': {
            keep(await getRevenueReport(dateParams), setRevenueData)
            break
          }
          case 'past-due-invoices': {
            keep(await getPastDueInvoicesReport(), setPastDueData)
            break
          }
          case 'tax': {
            keep(await getTaxReport(dateParams), setTaxData)
            break
          }
          case 'services': {
            keep(await getServiceReport(dateParams), setServiceData)
            break
          }
          case 'customers': {
            keep(await getCustomerReport(dateParams), setCustomerData)
            break
          }
          case 'inventory': {
            keep(await getInventoryReport(), setInventoryData)
            break
          }
          case 'technicians': {
            keep(await getTechnicianReport(dateParams), setTechnicianData)
            break
          }
          case 'clocked-time': {
            keep(await getTechnicianTimeReport(dateParams), setTechnicianTimeData)
            break
          }
          case 'parts': {
            keep(await getPartsUsageReport(dateParams), setPartsData)
            break
          }
          case 'job-analytics': {
            keep(await getJobAnalyticsReport(dateParams), setJobAnalyticsData)
            break
          }
          case 'retention': {
            keep(await getCustomerRetentionReport(dateParams), setRetentionData)
            break
          }
          case 'vehicles': {
            const vid = overrideVehicleId ?? selectedVehicleId
            if (!vid) break
            keep(await getVehicleReport({ ...dateParams, vehicleId: vid }), setVehicleData)
            break
          }
        }
      } catch (error) {
        console.error('Failed to fetch report:', error)
      } finally {
        inFlight.current -= 1
        setLoading(inFlight.current > 0)
      }
    },
    [dateRange, selectedVehicleId]
  )

  // Auto-fetch current tab on mount
  useEffect(() => {
    if (activeTab === 'financial') {
      fetchReport(financialSubTab)
    } else if (activeTab === 'technicians') {
      fetchReport(technicianFetchKey(technicianSubTab))
    } else {
      fetchReport(activeTab)
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const handleCompletedToggle = () => {
    const next = !completedOnly
    completedOnlyRef.current = next
    setCompletedOnly(next)
    rememberCompletedOnly('reports', next)
    clearPeriodReports()
    if (activeTab === 'financial') fetchReport(financialSubTab)
    else if (activeTab === 'technicians') fetchReport(technicianFetchKey(technicianSubTab))
    else fetchReport(activeTab)
  }

  const handleTabChange = (value: string) => {
    const tab = value as ReportTab
    setActiveTab(tab)
    updateUrl(
      tab,
      tab === 'financial' ? financialSubTab : tab === 'technicians' ? technicianSubTab : undefined
    )
    if (tab === 'financial') {
      const subDataMap: Record<FinancialSubTab, unknown> = {
        revenue: revenueData,
        'past-due-invoices': pastDueData,
        tax: taxData,
      }
      if (!subDataMap[financialSubTab]) {
        fetchReport(financialSubTab)
      }
    } else if (tab === 'technicians') {
      const has = technicianSubTab === 'clocked-time' ? technicianTimeData : technicianData
      if (!has) fetchReport(technicianFetchKey(technicianSubTab))
    } else {
      const dataMap: Record<string, unknown> = {
        services: serviceData,
        customers: customerData,
        inventory: inventoryData,
        technicians: technicianData,
        parts: partsData,
        'job-analytics': jobAnalyticsData,
        retention: retentionData,
        vehicles: vehicleData,
      }
      if (!dataMap[tab]) {
        if (tab === 'vehicles') {
          if (selectedVehicleId) fetchReport(tab)
        } else {
          fetchReport(tab)
        }
      }
    }
  }

  const handleFinancialSubTabChange = (value: string) => {
    const subTab = value as FinancialSubTab
    setFinancialSubTab(subTab)
    updateUrl('financial', subTab)
    const subDataMap: Record<FinancialSubTab, unknown> = {
      revenue: revenueData,
      'past-due-invoices': pastDueData,
      tax: taxData,
    }
    if (!subDataMap[subTab]) {
      fetchReport(subTab)
    }
  }

  const handleTechnicianSubTabChange = (value: string) => {
    const subTab = value as TechnicianSubTab
    setTechnicianSubTab(subTab)
    updateUrl('technicians', subTab)
    const has = subTab === 'clocked-time' ? technicianTimeData : technicianData
    if (!has) fetchReport(technicianFetchKey(subTab))
  }

  const handleRefresh = () => {
    if (activeTab === 'financial') {
      fetchReport(financialSubTab)
    } else if (activeTab === 'technicians') {
      fetchReport(technicianFetchKey(technicianSubTab))
    } else if (activeTab === 'vehicles') {
      if (selectedVehicleId) fetchReport('vehicles')
    } else {
      fetchReport(activeTab)
    }
  }

  const handleExport = () => {
    const h = (key: string) => t(`csvHeaders.${key}`)
    if (activeTab === 'financial') {
      switch (financialSubTab) {
        case 'revenue':
          if (revenueData)
            exportRevenueCsv(revenueData, [
              h('month'),
              h('revenue'),
              h('collected'),
              h('count'),
              h('partsCost'),
              h('partsNetProfit'),
              h('laborRevenue'),
              h('netProfit'),
            ])
          break
        case 'past-due-invoices':
          if (pastDueData)
            exportPastDueInvoicesCsv({ ...pastDueData, invoices: sortedFilteredPastDue }, [
              h('customer'),
              h('company'),
              h('invoiceNumber'),
              h('totalAmount'),
              h('amountPaid'),
              h('amountDue'),
              h('dueDate'),
              h('daysPastDue'),
            ])
          break
        case 'tax':
          if (taxData)
            exportTaxCsv(taxData, [
              h('month'),
              h('taxCollected'),
              h('taxableAmount'),
              h('invoiceCount'),
            ])
          break
      }
    } else {
      switch (activeTab) {
        case 'services':
          if (worded.services)
            exportServicesCsv(worded.services, [h('category'), h('label'), h('count')], {
              status: h('status'),
              type: h('type'),
            })
          break
        case 'customers':
          if (customerData)
            exportCustomersCsv(customerData, [
              h('name'),
              h('company'),
              h('services'),
              h('totalSpent'),
            ])
          break
        case 'inventory':
          if (inventoryData)
            exportInventoryCsv(inventoryData, [
              h('name'),
              h('partNumber'),
              h('quantity'),
              h('minQuantity'),
              h('unitCost'),
            ])
          break
        case 'technicians':
          if (technicianSubTab === 'clocked-time') {
            if (technicianTimeData)
              exportTechnicianTimeCsv(technicianTimeData, [
                h('technician'),
                h('clockedHours'),
                h('billedHours'),
                h('efficiency'),
                h('jobsClocked'),
              ])
            break
          }
          if (technicianData)
            exportTechniciansCsv(technicianData, [
              h('technician'),
              h('jobs'),
              h('totalRevenue'),
              h('avgRevenue'),
              h('totalHours'),
              h('avgHours'),
            ])
          break
        case 'parts':
          if (partsData)
            exportPartsCsv(partsData, [
              h('partName'),
              h('partNumber'),
              h('usageCount'),
              h('totalQty'),
              h('totalRevenue'),
              h('partsCost'),
              h('netProfit'),
            ])
          break
        case 'job-analytics':
          if (worded.jobAnalytics)
            exportJobAnalyticsCsv(worded.jobAnalytics, [
              h('serviceType'),
              h('count'),
              h('avgValue'),
              h('avgHours'),
            ])
          break
        case 'retention':
          if (retentionData)
            exportRetentionCsv(retentionData, [
              h('customer'),
              h('company'),
              h('visits'),
              h('totalSpent'),
              h('avgDaysBetweenVisits'),
            ])
          break
        case 'vehicles':
          if (worded.vehicle)
            exportVehicleReportCsv(worded.vehicle, [
              h('date'),
              h('title'),
              h('type'),
              h('status'),
              h('totalAmount'),
              h('partsUsed'),
              h('laborHours'),
            ])
          break
      }
    }
  }

  const [pdfLoading, setPdfLoading] = useState(false)

  const handlePdfExport = async () => {
    setPdfLoading(true)
    try {
      const from = dateRange.from ? formatDay(dateRange.from) : ''
      const to = dateRange.to ? formatDay(dateRange.to) : ''
      const period = from && to ? `${from} – ${to}` : from || to
      // Stock and overdue invoices are as they stand now, not over the period.
      const dateRangeStr = showDateRange ? period : formatDay(workshopToday)

      const labels: Record<string, string> = {
        reportTitle: t('pdf.reportTitle'),
        revenueSection: t('pdf.revenueSection'),
        taxSection: t('pdf.taxSection'),
        // A list cut to one age says so, or it reads as everything overdue.
        pastDueSection:
          pastDueFilter === 'all'
            ? t('pdf.pastDueSection')
            : `${t('pdf.pastDueSection')} · ${t(`pastDueInvoices.${pastDueFilter}plus`)}`,
        servicesSection: t('pdf.servicesSection'),
        customersSection: t('pdf.customersSection'),
        techniciansSection: t('pdf.techniciansSection'),
        partsSection: t('pdf.partsSection'),
        jobAnalyticsSection: t('pdf.jobAnalyticsSection'),
        retentionSection: t('pdf.retentionSection'),
        inventorySection: t('pdf.inventorySection'),
        monthlyBreakdown: t('pdf.monthlyBreakdown'),
        revenueByType: t('pdf.revenueByType'),
        taxByRate: t('pdf.taxByRate'),
        servicesByStatus: t('pdf.servicesByStatus'),
        servicesByType: t('pdf.servicesByType'),
        topCustomers: t('pdf.topCustomers'),
        topServiceTypes: t('pdf.topServiceTypes'),
        topReturning: t('pdf.topReturning'),
        dayOfWeek: t('pdf.dayOfWeek'),
        monthlyTrend: t('pdf.monthlyTrend'),
        lowStock: t('pdf.lowStock'),
        // common labels
        revenue: t('pdf.revenue'),
        collected: t('pdf.collected'),
        outstanding: t('pdf.outstanding'),
        services: t('pdf.services'),
        partsCost: t('pdf.partsCost'),
        partsNetProfit: t('pdf.partsNetProfit'),
        laborRevenue: t('pdf.laborRevenue'),
        netProfit: t('pdf.netProfit'),
        month: t('pdf.month'),
        count: t('pdf.count'),
        type: t('pdf.type'),
        status: t('pdf.status'),
        name: t('pdf.name'),
        company: t('pdf.company'),
        totalSpent: t('pdf.totalSpent'),
        customer: t('pdf.customer'),
        invoiceNumber: t('pdf.invoiceNumber'),
        totalAmount: t('pdf.totalAmount'),
        amountDue: t('pdf.amountDue'),
        dueDate: t('pdf.dueDate'),
        daysPastDue: t('pdf.daysPastDue'),
        totalPastDue: t('pdf.totalPastDue'),
        totalAmountDue: t('pdf.totalAmountDue'),
        over30: t('pdf.over30'),
        over60: t('pdf.over60'),
        over90: t('pdf.over90'),
        taxCollected: t('pdf.taxCollected'),
        purchaseTaxOnParts: t('tax.purchaseTaxOnParts'),
        purchaseTaxNote,
        taxableAmount: t('pdf.taxableAmount'),
        taxRate: t('pdf.taxRate'),
        invoiceCount: t('pdf.invoiceCount'),
        invoices: t('pdf.invoices'),
        totalServices: t('pdf.totalServices'),
        totalCustomers: t('pdf.totalCustomers'),
        activeCustomers: t('pdf.activeCustomers'),
        technician: t('pdf.technician'),
        jobs: t('pdf.jobs'),
        totalRevenue: t('pdf.totalRevenue'),
        avgRevenue: t('pdf.avgRevenue'),
        totalHours: t('pdf.totalHours'),
        avgHours: t('pdf.avgHours'),
        totalJobs: t('pdf.totalJobs'),
        clockedTimeSection: t('tabs.clockedTime'),
        clockedTimeTable: t('technicians.time.tableTitle'),
        clockedTimeHint: t('technicians.time.hint'),
        clockedHours: t('technicians.time.clockedHours'),
        billedHours: t('technicians.time.billedHours'),
        techniciansClocked: t('technicians.time.techniciansClocked'),
        clocked: t('technicians.time.clocked'),
        billed: t('technicians.time.billed'),
        efficiency: t('technicians.time.efficiency'),
        jobsClocked: t('technicians.time.jobsClocked'),
        noClock: t('technicians.time.noClock'),
        partName: t('pdf.partName'),
        partNumber: t('pdf.partNumber'),
        usageCount: t('pdf.usageCount'),
        totalQty: t('pdf.totalQty'),
        totalPartsRevenue: t('pdf.totalPartsRevenue'),
        totalPartsCost: t('pdf.totalPartsCost'),
        totalPartsNetProfit: t('pdf.totalPartsNetProfit'),
        totalPartsUsed: t('pdf.totalPartsUsed'),
        cancelledPartsNote: t('parts.cancelledNote'),
        serviceType: t('pdf.serviceType'),
        avgValue: t('pdf.avgValue'),
        avgJobValue: t('pdf.avgJobValue'),
        returningCustomers: t('pdf.returningCustomers'),
        newCustomers: t('pdf.newCustomers'),
        totalActive: t('pdf.totalActive'),
        avgTimeBetweenVisits: t('pdf.avgTimeBetweenVisits'),
        avgDaysBetweenVisits: t('pdf.avgDaysBetweenVisits'),
        visits: t('pdf.visits'),
        days: t('pdf.days'),
        totalParts: t('pdf.totalParts'),
        totalItems: t('pdf.totalItems'),
        totalValue: t('pdf.totalValue'),
        totalSellValue: t('pdf.totalSellValue'),
        quantity: t('pdf.quantity'),
        minQuantity: t('pdf.minQuantity'),
        unitCost: t('pdf.unitCost'),
        vehiclesSection: t('pdf.vehiclesSection'),
        vehicleLabel: t('pdf.vehicleLabel'),
        totalCost: t('pdf.totalCost'),
        partsCostLabel: t('pdf.partsCostLabel'),
        laborCostLabel: t('pdf.laborCostLabel'),
        date: t('pdf.date'),
        title: t('pdf.title'),
        day: t('pdf.day'),
        repairs: t('vehicles.repairs'),
        maintenance: t('vehicles.maintenance'),
        upgrades: t('vehicles.upgrades'),
        inspections: t('vehicles.inspections'),
        totalLaborHours: t('vehicles.totalLaborHours'),
        serviceHistory: t('vehicles.serviceHistory'),
        serviceTypeBreakdown: t('vehicles.serviceTypeBreakdown'),
      }

      // Only include data for the current tab
      const pdfProps: Record<string, unknown> = {}
      let filename = 'report'
      if (activeTab === 'financial') {
        if (financialSubTab === 'revenue') {
          pdfProps.revenueData = worded.revenue
          filename = 'revenue-report'
        } else if (financialSubTab === 'tax') {
          pdfProps.taxData = taxData
          filename = 'tax-report'
        } else if (financialSubTab === 'past-due-invoices') {
          pdfProps.pastDueData = pastDueData && {
            ...pastDueData,
            invoices: sortedFilteredPastDue.map((inv) => ({
              ...inv,
              dueDate: formatDay(inv.dueDate),
            })),
          }
          filename = 'past-due-invoices-report'
        }
      } else if (activeTab === 'technicians' && technicianSubTab === 'clocked-time') {
        pdfProps.technicianTimeData = technicianTimeData
        filename = 'technician-time-report'
      } else {
        filename = `${activeTab}-report`
        const dataMap: Record<string, [string, unknown]> = {
          services: ['serviceData', worded.services],
          customers: ['customerData', customerData],
          inventory: ['inventoryData', inventoryData],
          technicians: ['technicianData', technicianData],
          parts: ['partsData', partsData],
          'job-analytics': ['jobAnalyticsData', worded.jobAnalytics],
          retention: ['retentionData', retentionData],
          vehicles: ['vehicleData', worded.vehicle],
        }
        const entry = dataMap[activeTab]
        if (entry) pdfProps[entry[0] as string] = entry[1]
        if (activeTab === 'vehicles' && worded.vehicle) {
          pdfProps.vehicleData = {
            ...worded.vehicle,
            serviceHistory: worded.vehicle.serviceHistory.map((row) => ({
              ...row,
              date: formatDay(row.date),
            })),
          }
        }
      }

      const blob = await pdf(
        <ReportPDF
          dateRange={dateRangeStr}
          currencyCode={currencyCode}
          currencyFormat={currencyFormat}
          primaryColor={primaryColor}
          organizationName={organizationName}
          labels={labels}
          {...pdfProps}
        />
      ).toBlob()

      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${filename}-${workshopTodayKey(timezone)}.pdf`
      a.click()
      URL.revokeObjectURL(url)
    } catch (error) {
      console.error('Failed to generate PDF:', error)
    } finally {
      setPdfLoading(false)
    }
  }

  // Only for a workshop that pays purchase tax: one that reclaims it has none
  // on its part lines, and a zero here would only raise a question.
  const showPurchaseTax = (taxData?.summary.purchaseTaxOnParts ?? 0) > 0
  const linesWithoutTax = taxData?.summary.partLinesWithoutPurchaseTax ?? 0
  const purchaseTaxNote = [
    t('tax.purchaseTaxHint'),
    linesWithoutTax > 0 ? t('tax.purchaseTaxUnknown', { count: linesWithoutTax }) : '',
  ]
    .filter(Boolean)
    .join(' ')

  // Determine if we have data for the current view
  const hasData = (() => {
    if (activeTab === 'financial') {
      const subDataMap: Record<FinancialSubTab, unknown> = {
        revenue: revenueData,
        'past-due-invoices': pastDueData,
        tax: taxData,
      }
      return !!subDataMap[financialSubTab]
    }
    const dataMap: Record<string, unknown> = {
      services: serviceData,
      customers: customerData,
      inventory: inventoryData,
      technicians: technicianSubTab === 'clocked-time' ? technicianTimeData : technicianData,
      parts: partsData,
      'job-analytics': jobAnalyticsData,
      retention: retentionData,
      vehicles: vehicleData,
    }
    return !!dataMap[activeTab]
  })()

  // Every part used, a page at a time. A refresh may bring fewer of them.
  const partsShownPage = Math.min(
    partsPage,
    Math.max(0, Math.ceil((partsData?.parts.length ?? 0) / PARTS_PAGE_SIZE) - 1)
  )
  const partsShown =
    partsData?.parts.slice(
      partsShownPage * PARTS_PAGE_SIZE,
      (partsShownPage + 1) * PARTS_PAGE_SIZE
    ) ?? []

  const showDateRange =
    activeTab !== 'inventory' &&
    !(activeTab === 'financial' && financialSubTab === 'past-due-invoices')

  // Past due invoice sorting and filtering
  const sortedFilteredPastDue = pastDueData
    ? (() => {
        let filtered = pastDueData.invoices
        if (pastDueFilter === '30') filtered = filtered.filter((inv) => inv.daysPastDue > 30)
        else if (pastDueFilter === '60') filtered = filtered.filter((inv) => inv.daysPastDue > 60)
        else if (pastDueFilter === '90') filtered = filtered.filter((inv) => inv.daysPastDue > 90)

        return [...filtered].sort((a, b) => {
          let cmp = 0
          if (pastDueSortKey === 'customerName') cmp = a.customerName.localeCompare(b.customerName)
          else if (pastDueSortKey === 'amountDue') cmp = a.amountDue - b.amountDue
          else if (pastDueSortKey === 'daysPastDue') cmp = a.daysPastDue - b.daysPastDue
          return pastDueSortDir === 'asc' ? cmp : -cmp
        })
      })()
    : []

  const toggleSort = (key: PastDueSortKey) => {
    if (pastDueSortKey === key) {
      setPastDueSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    } else {
      setPastDueSortKey(key)
      setPastDueSortDir('desc')
    }
  }

  return (
    <Tabs value={activeTab} onValueChange={handleTabChange} className="space-y-4">
      {/* Tab bar */}
      <div className="space-y-3">
        <TabsList className="h-auto max-w-full justify-start overflow-x-auto md:flex-wrap">
          <TabsTrigger value="financial" className="gap-1.5">
            <Landmark className="h-4 w-4" />
            {t('tabs.financial')}
          </TabsTrigger>
          <TabsTrigger value="services" className="gap-1.5">
            <BarChart3 className="h-4 w-4" />
            {t('tabs.services')}
          </TabsTrigger>
          <TabsTrigger value="vehicles" className="gap-1.5">
            <Car className="h-4 w-4" />
            {t('tabs.vehicles')}
          </TabsTrigger>
          <TabsTrigger value="customers" className="gap-1.5">
            <Users className="h-4 w-4" />
            {t('tabs.customers')}
          </TabsTrigger>
          <TabsTrigger value="inventory" className="gap-1.5">
            <Package className="h-4 w-4" />
            {t('tabs.inventory')}
          </TabsTrigger>
          <TabsTrigger value="technicians" className="gap-1.5">
            <Wrench className="h-4 w-4" />
            {t('tabs.technicians')}
          </TabsTrigger>
          <TabsTrigger value="parts" className="gap-1.5">
            <Cog className="h-4 w-4" />
            {t('tabs.parts')}
          </TabsTrigger>
          <TabsTrigger value="job-analytics" className="gap-1.5">
            <CalendarDays className="h-4 w-4" />
            {t('tabs.jobAnalytics')}
          </TabsTrigger>
          <TabsTrigger value="retention" className="gap-1.5">
            <UserCheck className="h-4 w-4" />
            {t('tabs.retention')}
          </TabsTrigger>
        </TabsList>

        {/* Date range and actions */}
        <div className="flex items-center gap-2 flex-wrap justify-end">
          {showDateRange && (
            <Button
              variant={completedOnly ? 'default' : 'outline'}
              size="sm"
              className="h-9 text-xs md:h-8 md:text-sm"
              onClick={handleCompletedToggle}
              aria-pressed={completedOnly}
              title={t('completedOnlyHint')}
            >
              {/* A filled check only while it is on, an empty ring while off,
                  so the button never reads as switched on when it is not. */}
              {completedOnly ? (
                <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Circle className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              )}
              {t('completedOnly')}
            </Button>
          )}
          {showDateRange && (
            <Popover
              open={datePickerOpen}
              onOpenChange={(open) => {
                setDatePickerOpen(open)
                if (open) setPendingDateRange(dateRange)
              }}
            >
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  className={cn(
                    'h-9 justify-start text-left text-xs font-normal md:h-8 md:text-sm',
                    !dateRange.from && 'text-muted-foreground'
                  )}
                >
                  <CalendarIcon className="mr-2 h-3.5 w-3.5" />
                  {dateRange.from ? (
                    dateRange.to ? (
                      <>
                        {formatDay(dateRange.from)} – {formatDay(dateRange.to)}
                      </>
                    ) : (
                      formatDay(dateRange.from)
                    )
                  ) : (
                    <span>{t('dateRange.pickDate')}</span>
                  )}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0" align="end">
                <div className="flex">
                  <Calendar
                    mode="range"
                    defaultMonth={
                      dateRange.to
                        ? new Date(dateRange.to.getFullYear(), dateRange.to.getMonth() - 1)
                        : dateRange.from
                    }
                    selected={pendingDateRange}
                    onSelect={(range) => range && setPendingDateRange(range)}
                    numberOfMonths={2}
                    // Month and year as dropdowns: reports often span a
                    // financial year, and stepping back to last July one
                    // arrow click at a time is what people rage-clicked.
                    captionLayout="dropdown"
                    startMonth={new Date(2000, 0)}
                    endMonth={new Date(currentYear, workshopToday.getMonth())}
                  />
                  <div className="border-l p-2 flex flex-col gap-0.5 min-w-[130px]">
                    {(() => {
                      const now = workshopToday
                      const today = workshopToday
                      const presets: { label: string; from: Date; to: Date }[] = [
                        { label: t('dateRange.presets.today'), from: today, to: today },
                        {
                          label: t('dateRange.presets.yesterday'),
                          from: new Date(
                            today.getFullYear(),
                            today.getMonth(),
                            today.getDate() - 1
                          ),
                          to: new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1),
                        },
                        {
                          label: t('dateRange.presets.last7'),
                          from: new Date(
                            today.getFullYear(),
                            today.getMonth(),
                            today.getDate() - 6
                          ),
                          to: today,
                        },
                        {
                          label: t('dateRange.presets.last30'),
                          from: new Date(
                            today.getFullYear(),
                            today.getMonth(),
                            today.getDate() - 29
                          ),
                          to: today,
                        },
                        {
                          label: t('dateRange.presets.last90'),
                          from: new Date(
                            today.getFullYear(),
                            today.getMonth(),
                            today.getDate() - 89
                          ),
                          to: today,
                        },
                        {
                          label: t('dateRange.presets.thisMonth'),
                          from: new Date(now.getFullYear(), now.getMonth(), 1),
                          to: today,
                        },
                        {
                          label: t('dateRange.presets.lastMonth'),
                          from: new Date(now.getFullYear(), now.getMonth() - 1, 1),
                          to: new Date(now.getFullYear(), now.getMonth(), 0),
                        },
                        {
                          label: t('dateRange.presets.thisQuarter'),
                          from: new Date(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3, 1),
                          to: today,
                        },
                        {
                          label: t('dateRange.presets.thisYear'),
                          from: new Date(now.getFullYear(), 0, 1),
                          to: today,
                        },
                        {
                          label: t('dateRange.presets.lastYear'),
                          from: new Date(now.getFullYear() - 1, 0, 1),
                          to: new Date(now.getFullYear() - 1, 11, 31),
                        },
                        {
                          label: t('dateRange.presets.allTime'),
                          from: new Date(2000, 0, 1),
                          to: today,
                        },
                      ]
                      return presets.map((p) => (
                        <Button
                          key={p.label}
                          variant="ghost"
                          size="sm"
                          className="justify-start text-xs h-7 px-2"
                          onClick={() => {
                            const range = { from: p.from, to: p.to }
                            setDateRange(range)
                            clearPeriodReports()
                            setDatePickerOpen(false)
                            if (activeTab === 'financial') {
                              fetchReport(financialSubTab, range)
                            } else if (activeTab === 'technicians') {
                              fetchReport(technicianFetchKey(technicianSubTab), range)
                            } else {
                              fetchReport(activeTab, range)
                            }
                          }}
                        >
                          {p.label}
                        </Button>
                      ))
                    })()}
                  </div>
                </div>
                <div className="border-t p-3 flex justify-end">
                  <Button
                    size="sm"
                    disabled={!pendingDateRange.from || !pendingDateRange.to}
                    onClick={() => {
                      setDateRange(pendingDateRange)
                      clearPeriodReports()
                      setDatePickerOpen(false)
                      if (activeTab === 'financial') {
                        fetchReport(financialSubTab, pendingDateRange)
                      } else if (activeTab === 'technicians') {
                        fetchReport(technicianFetchKey(technicianSubTab), pendingDateRange)
                      } else {
                        fetchReport(activeTab, pendingDateRange)
                      }
                    }}
                  >
                    {t('dateRange.apply')}
                  </Button>
                </div>
              </PopoverContent>
            </Popover>
          )}
          <Button
            size="sm"
            variant="outline"
            onClick={handleRefresh}
            disabled={loading}
            aria-label={t('actions.refresh')}
            title={t('actions.refresh')}
            className="h-9 w-9 p-0 md:h-8 md:w-auto md:px-3"
          >
            {loading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <>
                <RefreshCw className="h-4 w-4 md:hidden" />
                <span className="hidden md:inline">{t('actions.refresh')}</span>
              </>
            )}
          </Button>
          {hasData && (
            <>
              <Button
                size="sm"
                variant="outline"
                onClick={handleExport}
                aria-label={t('actions.csv')}
                title={t('actions.csv')}
                className="h-9 w-9 p-0 md:h-8 md:w-auto md:px-3"
              >
                <Download className="h-4 w-4 md:mr-1.5 md:h-3.5 md:w-3.5" />
                <span className="hidden md:inline">{t('actions.csv')}</span>
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={handlePdfExport}
                disabled={pdfLoading}
                aria-label={t('actions.pdf')}
                title={t('actions.pdf')}
                className="h-9 w-9 p-0 md:h-8 md:w-auto md:px-3"
              >
                {pdfLoading ? (
                  <Loader2 className="h-4 w-4 animate-spin md:mr-1.5 md:h-3.5 md:w-3.5" />
                ) : (
                  <FileText className="h-4 w-4 md:mr-1.5 md:h-3.5 md:w-3.5" />
                )}
                <span className="hidden md:inline">{t('actions.pdf')}</span>
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Loading skeleton (hidden on vehicles tab — it handles its own) */}
      {loading && activeTab !== 'vehicles' && (
        <div className="space-y-4">
          <div className="grid gap-2 grid-cols-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} className="h-16 rounded-lg" />
            ))}
          </div>
          <div className="grid gap-4 lg:grid-cols-5">
            <Skeleton className="h-[300px] rounded-lg lg:col-span-3" />
            <Skeleton className="h-[300px] rounded-lg lg:col-span-2" />
          </div>
          <Skeleton className="h-48 rounded-lg" />
        </div>
      )}

      {/* Financial Reports Tab */}
      <TabsContent value="financial">
        <Tabs
          value={financialSubTab}
          onValueChange={handleFinancialSubTabChange}
          className="space-y-4"
        >
          <TabsList variant="line">
            <TabsTrigger value="revenue" className="gap-1.5">
              <DollarSign className="h-4 w-4" />
              {t('tabs.revenue')}
            </TabsTrigger>
            <TabsTrigger value="past-due-invoices" className="gap-1.5">
              <Clock className="h-4 w-4" />
              {t('tabs.pastDueInvoices')}
            </TabsTrigger>
            <TabsTrigger value="tax" className="gap-1.5">
              <Receipt className="h-4 w-4" />
              {t('tabs.tax')}
            </TabsTrigger>
          </TabsList>

          {/* Revenue Sub-Tab */}
          <TabsContent value="revenue">
            {!loading && revenueData && (
              <div className="space-y-4">
                {/* Top-line metrics */}
                <div className="grid gap-2 grid-cols-3">
                  <Card>
                    <CardContent className="px-3 py-1.5">
                      <p className="text-[11px] text-muted-foreground">{t('revenue.revenue')}</p>
                      <p className="text-base font-semibold truncate">
                        {fmtCurrency(revenueData.summary.totalRevenue)}
                      </p>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardContent className="px-3 py-1.5">
                      <p className="text-[11px] text-muted-foreground">{t('revenue.collected')}</p>
                      <p className="text-base font-semibold truncate">
                        {fmtCurrency(revenueData.summary.totalCollected)}
                      </p>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardContent className="px-3 py-1.5">
                      <p className="text-[11px] text-muted-foreground">
                        {t('revenue.outstanding')}
                      </p>
                      <p className="text-base font-semibold truncate">
                        {fmtCurrency(revenueData.summary.outstanding)}
                      </p>
                    </CardContent>
                  </Card>
                </div>
                <p className="text-xs text-muted-foreground">{t('revenue.dateBasisHint')}</p>

                {/* Net Profit breakdown */}
                <AppCard title={t('revenue.netProfit')}>
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <div className="h-2 w-2 rounded-full bg-green-500" />
                        <span className="text-sm text-muted-foreground">
                          {t('revenue.partsNetProfit')}
                        </span>
                      </div>
                      <span className="text-sm font-medium tabular-nums">
                        {fmtCurrency(revenueData.summary.totalPartsNetProfit)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <div className="h-2 w-2 rounded-full bg-blue-500" />
                        <span className="text-sm text-muted-foreground">
                          {t('revenue.laborRevenue')}
                        </span>
                      </div>
                      <span className="text-sm font-medium tabular-nums">
                        {fmtCurrency(revenueData.summary.totalLaborRevenue)}
                      </span>
                    </div>
                    <div className="border-t pt-3 flex items-center justify-between">
                      <span className="text-sm font-medium">{t('revenue.netProfit')}</span>
                      <span className="text-base font-semibold tabular-nums">
                        {fmtCurrency(revenueData.summary.netProfit)}
                      </span>
                    </div>
                  </div>
                </AppCard>

                <div className="grid gap-4 lg:grid-cols-5">
                  <AppCard title={t('revenue.monthlyRevenue')} className="lg:col-span-3">
                    <RevenueBarChart
                      data={revenueData.monthly}
                      formatCurrency={fmtCurrency}
                      labels={{
                        revenue: t('charts.revenue'),
                        collected: t('charts.collected'),
                        netProfit: t('revenue.netProfit'),
                      }}
                    />
                  </AppCard>
                  <AppCard title={t('revenue.revenueByType')} className="lg:col-span-2">
                    <RevenueTypeDonut
                      data={worded.revenue?.byType ?? []}
                      formatCurrency={fmtCurrency}
                    />
                  </AppCard>
                </div>

                {revenueData.monthly.length > 0 && (
                  <AppCard title={t('revenue.monthlyBreakdown')}>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>{t('revenue.tableHeaders.month')}</TableHead>
                          <TableHead className="text-right">
                            {t('revenue.tableHeaders.revenue')}
                          </TableHead>
                          <TableHead className="text-right">
                            {t('revenue.tableHeaders.collected')}
                          </TableHead>
                          <TableHead className="text-right">
                            {t('revenue.tableHeaders.partsCost')}
                          </TableHead>
                          <TableHead className="text-right">
                            {t('revenue.tableHeaders.partsNetProfit')}
                          </TableHead>
                          <TableHead className="text-right">
                            {t('revenue.tableHeaders.laborRevenue')}
                          </TableHead>
                          <TableHead className="text-right">
                            {t('revenue.tableHeaders.netProfit')}
                          </TableHead>
                          <TableHead className="text-right">
                            {t('revenue.tableHeaders.count')}
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {revenueData.monthly.map((row) => (
                          <TableRow key={row.month}>
                            <TableCell className="text-sm">{row.month}</TableCell>
                            <TableCell className="text-right text-sm">
                              {fmtCurrency(row.revenue)}
                            </TableCell>
                            <TableCell className="text-right text-sm">
                              {fmtCurrency(row.collected)}
                            </TableCell>
                            <TableCell className="text-right text-sm">
                              {fmtCurrency(row.partsCost)}
                            </TableCell>
                            <TableCell className="text-right text-sm">
                              {fmtCurrency(row.partsNetProfit)}
                            </TableCell>
                            <TableCell className="text-right text-sm">
                              {fmtCurrency(row.laborRevenue)}
                            </TableCell>
                            <TableCell className="text-right text-sm">
                              {fmtCurrency(row.netProfit)}
                            </TableCell>
                            <TableCell className="text-right text-sm">{row.count}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </AppCard>
                )}
              </div>
            )}
            {!loading && !revenueData && <EmptyState message={t('empty')} />}
          </TabsContent>

          {/* Past Due Invoices Sub-Tab */}
          <TabsContent value="past-due-invoices">
            {!loading && pastDueData && (
              <div className="space-y-4">
                {/* Summary cards */}
                <div className="grid gap-3 grid-cols-2 lg:grid-cols-3">
                  <Card>
                    <CardContent className="flex items-center gap-3 p-4">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-red-500/10">
                        <AlertTriangle className="h-4 w-4 text-red-500" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs text-muted-foreground">
                          {t('pastDueInvoices.totalPastDue')}
                        </p>
                        <p className="text-lg font-semibold">{pastDueData.summary.totalPastDue}</p>
                        <p className="text-[10px] leading-tight text-muted-foreground/70">
                          {t('pastDueInvoices.totalPastDueDesc')}
                        </p>
                      </div>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardContent className="flex items-center gap-3 p-4">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-amber-500/10">
                        <DollarSign className="h-4 w-4 text-amber-500" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs text-muted-foreground">
                          {t('pastDueInvoices.totalAmountDue')}
                        </p>
                        <p className="text-lg font-semibold truncate">
                          {fmtCurrency(pastDueData.summary.totalAmountDue)}
                        </p>
                        <p className="text-[10px] leading-tight text-muted-foreground/70">
                          {t('pastDueInvoices.totalAmountDueDesc')}
                        </p>
                      </div>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardContent className="flex items-center gap-3 p-4">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-orange-500/10">
                        <Clock className="h-4 w-4 text-orange-500" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs text-muted-foreground">
                          {t('pastDueInvoices.over30Days')}
                        </p>
                        <p className="text-lg font-semibold">{pastDueData.summary.over30}</p>
                      </div>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardContent className="flex items-center gap-3 p-4">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-red-500/10">
                        <Clock className="h-4 w-4 text-red-500" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs text-muted-foreground">
                          {t('pastDueInvoices.over60Days')}
                        </p>
                        <p className="text-lg font-semibold">{pastDueData.summary.over60}</p>
                      </div>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardContent className="flex items-center gap-3 p-4">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-red-600/10">
                        <Clock className="h-4 w-4 text-red-600" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs text-muted-foreground">
                          {t('pastDueInvoices.over90Days')}
                        </p>
                        <p className="text-lg font-semibold">{pastDueData.summary.over90}</p>
                      </div>
                    </CardContent>
                  </Card>
                </div>

                {/* Filter and table */}
                <Card>
                  <CardHeader className="pb-2">
                    <div className="flex items-center justify-between">
                      <CardTitle className="text-sm font-medium">
                        {t('pastDueInvoices.pastDueInvoicesList')}
                      </CardTitle>
                      <Select value={pastDueFilter} onValueChange={setPastDueFilter}>
                        <SelectTrigger className="w-[160px] h-8 text-sm">
                          <SelectValue placeholder={t('pastDueInvoices.filterByAge')} />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">{t('pastDueInvoices.allPastDue')}</SelectItem>
                          <SelectItem value="30">{t('pastDueInvoices.30plus')}</SelectItem>
                          <SelectItem value="60">{t('pastDueInvoices.60plus')}</SelectItem>
                          <SelectItem value="90">{t('pastDueInvoices.90plus')}</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </CardHeader>
                  <CardContent>
                    {sortedFilteredPastDue.length > 0 ? (
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>
                              <button
                                type="button"
                                className="flex items-center gap-1 hover:text-foreground"
                                onClick={() => toggleSort('customerName')}
                              >
                                {t('pastDueInvoices.tableHeaders.customer')}
                                <ArrowUpDown className="h-3 w-3" />
                              </button>
                            </TableHead>
                            <TableHead className="hidden md:table-cell">
                              {t('pastDueInvoices.tableHeaders.company')}
                            </TableHead>
                            <TableHead className="hidden lg:table-cell">
                              {t('pastDueInvoices.tableHeaders.invoiceNumber')}
                            </TableHead>
                            <TableHead className="hidden lg:table-cell">
                              {t('pastDueInvoices.tableHeaders.vehicle')}
                            </TableHead>
                            <TableHead className="text-right">
                              <button
                                type="button"
                                className="flex items-center gap-1 ml-auto hover:text-foreground"
                                onClick={() => toggleSort('amountDue')}
                              >
                                {t('pastDueInvoices.tableHeaders.amountDue')}
                                <ArrowUpDown className="h-3 w-3" />
                              </button>
                            </TableHead>
                            <TableHead className="text-right hidden sm:table-cell">
                              {t('pastDueInvoices.tableHeaders.totalAmount')}
                            </TableHead>
                            <TableHead className="text-right hidden sm:table-cell">
                              {t('pastDueInvoices.tableHeaders.amountPaid')}
                            </TableHead>
                            <TableHead className="text-right hidden md:table-cell">
                              {t('pastDueInvoices.tableHeaders.dueDate')}
                            </TableHead>
                            <TableHead className="text-right">
                              <button
                                type="button"
                                className="flex items-center gap-1 ml-auto hover:text-foreground"
                                onClick={() => toggleSort('daysPastDue')}
                              >
                                {t('pastDueInvoices.tableHeaders.daysPastDue')}
                                <ArrowUpDown className="h-3 w-3" />
                              </button>
                            </TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {sortedFilteredPastDue.map((inv) => (
                            <TableRow key={inv.id}>
                              <TableCell className="text-sm font-medium">
                                {inv.customerName}
                              </TableCell>
                              <TableCell className="text-sm hidden md:table-cell">
                                {inv.customerCompany ?? '-'}
                              </TableCell>
                              <TableCell className="text-sm hidden lg:table-cell">
                                {inv.invoiceNumber ?? '-'}
                              </TableCell>
                              <TableCell className="text-sm hidden lg:table-cell">
                                {inv.vehicleInfo}
                              </TableCell>
                              <TableCell className="text-right text-sm font-medium text-red-600 dark:text-red-400">
                                {fmtCurrency(inv.amountDue)}
                              </TableCell>
                              <TableCell className="text-right text-sm hidden sm:table-cell">
                                {fmtCurrency(inv.totalAmount)}
                              </TableCell>
                              <TableCell className="text-right text-sm hidden sm:table-cell">
                                {fmtCurrency(inv.amountPaid)}
                              </TableCell>
                              <TableCell className="text-right text-sm hidden md:table-cell">
                                {formatDay(inv.dueDate)}
                              </TableCell>
                              <TableCell className="text-right">
                                <Badge
                                  variant={
                                    inv.daysPastDue > 90
                                      ? 'destructive'
                                      : inv.daysPastDue > 60
                                        ? 'destructive'
                                        : inv.daysPastDue > 30
                                          ? 'outline'
                                          : 'secondary'
                                  }
                                  className={
                                    inv.daysPastDue > 60
                                      ? ''
                                      : inv.daysPastDue > 30
                                        ? 'border-amber-500 text-amber-600 dark:text-amber-400'
                                        : ''
                                  }
                                >
                                  {inv.daysPastDue}d
                                </Badge>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    ) : (
                      <p className="text-sm text-muted-foreground text-center py-8">
                        {t('pastDueInvoices.noInvoices')}
                      </p>
                    )}
                  </CardContent>
                </Card>
              </div>
            )}
            {!loading && !pastDueData && <EmptyState message={t('empty')} />}
          </TabsContent>

          {/* Tax Sub-Tab */}
          <TabsContent value="tax">
            {!loading && taxData && (
              <div className="space-y-4">
                <div
                  className={cn(
                    'grid gap-3 grid-cols-1',
                    showPurchaseTax ? 'sm:grid-cols-2 lg:grid-cols-4' : 'sm:grid-cols-3'
                  )}
                >
                  <Card>
                    <CardContent className="flex items-center gap-3 p-4">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-amber-500/10">
                        <Receipt className="h-4 w-4 text-amber-500" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs text-muted-foreground">
                          {t('tax.totalTaxCollected')}
                        </p>
                        <p className="text-lg font-semibold truncate">
                          {fmtCurrency(taxData.summary.totalTaxCollected)}
                        </p>
                      </div>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardContent className="flex items-center gap-3 p-4">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-blue-500/10">
                        <DollarSign className="h-4 w-4 text-blue-500" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs text-muted-foreground">{t('tax.taxableRevenue')}</p>
                        <p className="text-lg font-semibold truncate">
                          {fmtCurrency(taxData.summary.totalTaxableAmount)}
                        </p>
                      </div>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardContent className="flex items-center gap-3 p-4">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-violet-500/10">
                        <BarChart3 className="h-4 w-4 text-violet-500" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs text-muted-foreground">{t('tax.invoicesWithTax')}</p>
                        <p className="text-lg font-semibold">{taxData.summary.totalInvoices}</p>
                      </div>
                    </CardContent>
                  </Card>
                  {showPurchaseTax && (
                    <Card>
                      <CardContent className="flex items-center gap-3 p-4">
                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-orange-500/10">
                          <Package className="h-4 w-4 text-orange-500" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs text-muted-foreground">
                            {t('tax.purchaseTaxOnParts')}
                          </p>
                          <p className="text-lg font-semibold truncate">
                            {fmtCurrency(taxData.summary.purchaseTaxOnParts)}
                          </p>
                        </div>
                      </CardContent>
                    </Card>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">{t('revenue.dateBasisHint')}</p>
                {showPurchaseTax && (
                  <p className="text-xs text-muted-foreground">{purchaseTaxNote}</p>
                )}

                {taxData.monthly.length > 0 && (
                  <AppCard title={t('tax.monthlyTaxCollected')}>
                    <TaxBarChart
                      data={taxData.monthly}
                      formatCurrency={fmtCurrency}
                      labels={{ taxCollected: t('charts.taxCollected') }}
                    />
                  </AppCard>
                )}

                {taxData.byRate.length > 0 && (
                  <AppCard title={t('tax.taxByRate')}>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>{t('tax.tableHeaders.taxRate')}</TableHead>
                          <TableHead className="text-right">
                            {t('tax.tableHeaders.taxCollected')}
                          </TableHead>
                          <TableHead className="text-right">
                            {t('tax.tableHeaders.invoices')}
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {taxData.byRate.map((row) => (
                          <TableRow key={`${row.name ?? ''}|${row.taxRate}`}>
                            <TableCell className="text-sm font-medium">
                              {taxRateLabel(row)}
                            </TableCell>
                            <TableCell className="text-right text-sm">
                              {fmtCurrency(row.taxCollected)}
                            </TableCell>
                            <TableCell className="text-right text-sm">{row.invoiceCount}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </AppCard>
                )}

                {taxData.monthly.length > 0 && (
                  <AppCard title={t('tax.monthlyBreakdown')}>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>{t('tax.tableHeaders.month')}</TableHead>
                          <TableHead className="text-right">
                            {t('tax.tableHeaders.taxCollected')}
                          </TableHead>
                          <TableHead className="text-right">
                            {t('tax.tableHeaders.taxableAmount')}
                          </TableHead>
                          <TableHead className="text-right">
                            {t('tax.tableHeaders.invoices')}
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {taxData.monthly.map((row) => (
                          <TableRow key={row.month}>
                            <TableCell className="text-sm">{row.month}</TableCell>
                            <TableCell className="text-right text-sm">
                              {fmtCurrency(row.taxCollected)}
                            </TableCell>
                            <TableCell className="text-right text-sm">
                              {fmtCurrency(row.taxableAmount)}
                            </TableCell>
                            <TableCell className="text-right text-sm">{row.invoiceCount}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </AppCard>
                )}
              </div>
            )}
            {!loading && !taxData && <EmptyState message={t('empty')} />}
          </TabsContent>
        </Tabs>
      </TabsContent>

      {/* Services Tab */}
      <TabsContent value="services">
        {!loading && serviceData && (
          <div className="space-y-4">
            <div className="grid gap-3 grid-cols-1 max-w-xs">
              <Card>
                <CardContent className="flex items-center gap-3 p-4">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-blue-500/10">
                    <BarChart3 className="h-4 w-4 text-blue-500" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground">{t('services.totalServices')}</p>
                    <p className="text-lg font-semibold">{serviceData.totalServices}</p>
                  </div>
                </CardContent>
              </Card>
            </div>
            <div className="grid gap-4 lg:grid-cols-2">
              {serviceData.byStatus.length > 0 && (
                <AppCard title={t('services.byStatus')}>
                  <ServiceStatusChart
                    data={worded.services?.byStatus ?? []}
                    labels={{ count: t('charts.count') }}
                  />
                </AppCard>
              )}
              {serviceData.byType.length > 0 && (
                <AppCard title={t('services.byType')}>
                  <ServiceTypeDonut data={worded.services?.byType ?? []} />
                </AppCard>
              )}
            </div>
          </div>
        )}
        {!loading && !serviceData && <EmptyState message={t('empty')} />}
      </TabsContent>

      {/* Customers Tab */}
      <TabsContent value="customers">
        {!loading && customerData && (
          <div className="space-y-4">
            <div className="grid gap-3 grid-cols-2 max-w-lg">
              <Card>
                <CardContent className="flex items-center gap-3 p-4">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-blue-500/10">
                    <Users className="h-4 w-4 text-blue-500" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground">{t('customers.total')}</p>
                    <p className="text-lg font-semibold">{customerData.totalCustomers}</p>
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="flex items-center gap-3 p-4">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-emerald-500/10">
                    <Users className="h-4 w-4 text-emerald-500" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground">{t('customers.active')}</p>
                    <p className="text-lg font-semibold">{customerData.activeCustomers}</p>
                  </div>
                </CardContent>
              </Card>
            </div>
            {customerData.topCustomers.length > 0 && (
              <AppCard title={t('customers.topCustomersBySpend')}>
                <TopCustomersChart
                  data={customerData.topCustomers}
                  formatCurrency={fmtCurrency}
                  labels={{ totalSpent: t('charts.totalSpent') }}
                />
              </AppCard>
            )}
            {customerData.topCustomers.length > 0 && (
              <AppCard title={t('customers.topCustomers')}>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('customers.tableHeaders.name')}</TableHead>
                      <TableHead>{t('customers.tableHeaders.company')}</TableHead>
                      <TableHead className="text-right">
                        {t('customers.tableHeaders.services')}
                      </TableHead>
                      <TableHead className="text-right">
                        {t('customers.tableHeaders.totalSpent')}
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {customerData.topCustomers.map((row) => (
                      <TableRow key={row.id}>
                        <TableCell className="text-sm font-medium">{row.name}</TableCell>
                        <TableCell className="text-sm">{row.company ?? '-'}</TableCell>
                        <TableCell className="text-right text-sm">{row.serviceCount}</TableCell>
                        <TableCell className="text-right text-sm">
                          {fmtCurrency(row.totalSpent)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </AppCard>
            )}
          </div>
        )}
        {!loading && !customerData && <EmptyState message={t('empty')} />}
      </TabsContent>

      {/* Inventory Tab */}
      <TabsContent value="inventory">
        {!loading && inventoryData && (
          <div className="space-y-4">
            <div className="grid gap-3 grid-cols-2 lg:grid-cols-5">
              <Card>
                <CardContent className="flex items-center gap-3 p-4">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-blue-500/10">
                    <Package className="h-4 w-4 text-blue-500" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground">{t('inventory.parts')}</p>
                    <p className="text-lg font-semibold">{inventoryData.totalParts}</p>
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="flex items-center gap-3 p-4">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-emerald-500/10">
                    <Package className="h-4 w-4 text-emerald-500" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground">{t('inventory.items')}</p>
                    <p className="text-lg font-semibold">{inventoryData.totalItems}</p>
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="flex items-center gap-3 p-4">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-amber-500/10">
                    <DollarSign className="h-4 w-4 text-amber-500" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground">{t('inventory.costValue')}</p>
                    <p className="text-lg font-semibold truncate">
                      {fmtCurrency(inventoryData.totalValue)}
                    </p>
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="flex items-center gap-3 p-4">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-violet-500/10">
                    <DollarSign className="h-4 w-4 text-violet-500" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground">{t('inventory.sellValue')}</p>
                    <p className="text-lg font-semibold truncate">
                      {fmtCurrency(inventoryData.totalSellValue)}
                    </p>
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="flex items-center gap-3 p-4">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-emerald-500/10">
                    <TrendingUp className="h-4 w-4 text-emerald-500" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground">
                      {t('inventory.potentialMargin')}
                    </p>
                    <p className="text-lg font-semibold truncate">
                      {fmtCurrency(inventoryData.totalSellValue - inventoryData.totalValue)}
                    </p>
                  </div>
                </CardContent>
              </Card>
            </div>
            {inventoryData.lowStock.length > 0 && (
              <AppCard title={t('inventory.lowStock')}>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('inventory.tableHeaders.name')}</TableHead>
                      <TableHead>{t('inventory.tableHeaders.partNumber')}</TableHead>
                      <TableHead className="text-right">
                        {t('inventory.tableHeaders.qty')}
                      </TableHead>
                      <TableHead className="text-right">
                        {t('inventory.tableHeaders.minQty')}
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {inventoryData.lowStock.map((row) => (
                      <TableRow key={row.id}>
                        <TableCell className="text-sm font-medium">{row.name}</TableCell>
                        <TableCell className="text-sm">{row.partNumber ?? '-'}</TableCell>
                        <TableCell className="text-right">
                          <Badge
                            variant={
                              row.minQuantity != null && row.quantity <= row.minQuantity
                                ? 'destructive'
                                : 'outline'
                            }
                          >
                            {formatQuantity(row.quantity, row.unit)}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right text-sm">
                          {row.minQuantity != null
                            ? formatQuantity(row.minQuantity, row.unit)
                            : '-'}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </AppCard>
            )}
          </div>
        )}
        {!loading && !inventoryData && <EmptyState message={t('empty')} />}
      </TabsContent>

      {/* Technicians Tab */}
      <TabsContent value="technicians">
        <Tabs
          value={technicianSubTab}
          onValueChange={handleTechnicianSubTabChange}
          className="space-y-4"
        >
          <TabsList variant="line">
            <TabsTrigger value="overview" className="gap-1.5">
              <UserCheck className="h-4 w-4" />
              {t('tabs.techniciansOverview')}
            </TabsTrigger>
            <TabsTrigger value="clocked-time" className="gap-1.5">
              <Timer className="h-4 w-4" />
              {t('tabs.clockedTime')}
            </TabsTrigger>
          </TabsList>

          <TabsContent value="overview">
            {!loading && technicianData && (
              <div className="space-y-4">
                <div className="grid gap-3 grid-cols-2 max-w-lg">
                  <Card>
                    <CardContent className="flex items-center gap-3 p-4">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-violet-500/10">
                        <Wrench className="h-4 w-4 text-violet-500" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs text-muted-foreground">
                          {t('technicians.totalJobs')}
                        </p>
                        <p className="text-lg font-semibold">{technicianData.totalJobs}</p>
                      </div>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardContent className="flex items-center gap-3 p-4">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-emerald-500/10">
                        <DollarSign className="h-4 w-4 text-emerald-500" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs text-muted-foreground">
                          {t('technicians.totalRevenue')}
                        </p>
                        <p className="text-lg font-semibold truncate">
                          {fmtCurrency(technicianData.totalRevenue)}
                        </p>
                      </div>
                    </CardContent>
                  </Card>
                </div>
                {technicianData.technicians.length > 0 && (
                  <AppCard title={t('technicians.revenueByTechnician')}>
                    <TechnicianBarChart
                      data={technicianData.technicians}
                      formatCurrency={fmtCurrency}
                      labels={{ revenue: t('charts.revenue') }}
                    />
                  </AppCard>
                )}
                {technicianData.technicians.length > 0 && (
                  <AppCard title={t('technicians.technicianBreakdown')}>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>{t('technicians.tableHeaders.technician')}</TableHead>
                          <TableHead className="text-right">
                            {t('technicians.tableHeaders.jobs')}
                          </TableHead>
                          <TableHead className="text-right">
                            {t('technicians.tableHeaders.revenue')}
                          </TableHead>
                          <TableHead className="text-right">
                            {t('technicians.tableHeaders.avgRevenue')}
                          </TableHead>
                          <TableHead className="text-right">
                            {t('technicians.tableHeaders.totalHours')}
                          </TableHead>
                          <TableHead className="text-right">
                            {t('technicians.tableHeaders.avgHours')}
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {technicianData.technicians.map((row) => (
                          <TableRow key={row.techName}>
                            <TableCell className="text-sm font-medium">{row.techName}</TableCell>
                            <TableCell className="text-right text-sm">{row.jobCount}</TableCell>
                            <TableCell className="text-right text-sm">
                              {fmtCurrency(row.totalRevenue)}
                            </TableCell>
                            <TableCell className="text-right text-sm">
                              {fmtCurrency(row.avgRevenue)}
                            </TableCell>
                            <TableCell className="text-right text-sm">
                              {row.totalLaborHours.toFixed(1)}
                            </TableCell>
                            <TableCell className="text-right text-sm">
                              {row.avgHours.toFixed(1)}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </AppCard>
                )}
              </div>
            )}
            {!loading && !technicianData && <EmptyState message={t('empty')} />}
          </TabsContent>

          {/* Clocked time sub-tab: what technicians spent against what was billed */}
          <TabsContent value="clocked-time">
            {!loading && technicianTimeData && (
              <div className="space-y-4">
                <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
                  <Card>
                    <CardContent className="flex items-center gap-3 p-4">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary/10">
                        <Timer className="h-4 w-4 text-primary" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs text-muted-foreground">
                          {t('technicians.time.clockedHours')}
                        </p>
                        <p className="text-lg font-semibold">
                          {(technicianTimeData.totalClockedMinutes / 60).toFixed(1)}
                        </p>
                      </div>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardContent className="flex items-center gap-3 p-4">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-violet-500/10">
                        <Wrench className="h-4 w-4 text-violet-500" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs text-muted-foreground">
                          {t('technicians.time.billedHours')}
                        </p>
                        <p className="text-lg font-semibold">
                          {technicianTimeData.totalBilledHours.toFixed(1)}
                        </p>
                      </div>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardContent className="flex items-center gap-3 p-4">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-blue-500/10">
                        <Gauge className="h-4 w-4 text-blue-500" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs text-muted-foreground">
                          {t('technicians.time.efficiency')}
                        </p>
                        <p className="text-lg font-semibold">
                          {technicianTimeData.efficiency === null
                            ? '–'
                            : `${technicianTimeData.efficiency.toFixed(0)}%`}
                        </p>
                      </div>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardContent className="flex items-center gap-3 p-4">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-amber-500/10">
                        <Users className="h-4 w-4 text-amber-500" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs text-muted-foreground">
                          {t('technicians.time.techniciansClocked')}
                        </p>
                        <p className="text-lg font-semibold">
                          {
                            technicianTimeData.technicians.filter((r) => r.clockedMinutes > 0)
                              .length
                          }
                        </p>
                      </div>
                    </CardContent>
                  </Card>
                </div>
                {technicianTimeData.technicians.length > 0 && (
                  <AppCard title={t('technicians.time.chartTitle')}>
                    <TechnicianTimeChart
                      data={technicianTimeData.technicians}
                      labels={{
                        clocked: t('technicians.time.clocked'),
                        billed: t('technicians.time.billed'),
                      }}
                    />
                  </AppCard>
                )}
                {technicianTimeData.technicians.length > 0 && (
                  <AppCard
                    title={t('technicians.time.tableTitle')}
                    description={t('technicians.time.hint')}
                  >
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>{t('technicians.tableHeaders.technician')}</TableHead>
                          <TableHead className="text-right">
                            {t('technicians.time.clocked')}
                          </TableHead>
                          <TableHead className="text-right">
                            {t('technicians.time.billed')}
                          </TableHead>
                          <TableHead className="text-right">
                            {t('technicians.time.efficiency')}
                          </TableHead>
                          <TableHead className="text-right">
                            {t('technicians.time.jobsClocked')}
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {technicianTimeData.technicians.map((row) => (
                          <TableRow key={row.technicianId}>
                            <TableCell className="text-sm font-medium">
                              <span className="flex items-center gap-2">
                                <span
                                  className="size-2 rounded-full"
                                  style={{ backgroundColor: row.color }}
                                />
                                {row.techName}
                              </span>
                            </TableCell>
                            <TableCell className="text-right text-sm tabular-nums">
                              {(row.clockedMinutes / 60).toFixed(1)}
                            </TableCell>
                            <TableCell className="text-right text-sm tabular-nums">
                              {row.billedHours.toFixed(1)}
                            </TableCell>
                            <TableCell className="text-right text-sm tabular-nums">
                              {row.efficiency === null ? (
                                <span className="text-muted-foreground">
                                  {t('technicians.time.noClock')}
                                </span>
                              ) : (
                                `${row.efficiency.toFixed(0)}%`
                              )}
                            </TableCell>
                            <TableCell className="text-right text-sm tabular-nums">
                              {row.jobsClocked}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </AppCard>
                )}
              </div>
            )}
            {!loading && !technicianTimeData && <EmptyState message={t('empty')} />}
          </TabsContent>
        </Tabs>
      </TabsContent>

      {/* Parts Tab */}
      <TabsContent value="parts">
        {!loading && partsData && (
          <div className="space-y-4">
            <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
              <Card>
                <CardContent className="flex items-center gap-3 p-4">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-blue-500/10">
                    <Cog className="h-4 w-4 text-blue-500" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground">{t('parts.partsUsed')}</p>
                    <p className="text-lg font-semibold">
                      {formatQuantity(partsData.totalPartsUsed)}
                    </p>
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="flex items-center gap-3 p-4">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-emerald-500/10">
                    <DollarSign className="h-4 w-4 text-emerald-500" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground">{t('parts.partsRevenue')}</p>
                    <p className="text-lg font-semibold truncate">
                      {fmtCurrency(partsData.totalPartsRevenue)}
                    </p>
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="flex items-center gap-3 p-4">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-orange-500/10">
                    <Package className="h-4 w-4 text-orange-500" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground">{t('parts.partsCost')}</p>
                    <p className="text-lg font-semibold truncate">
                      {fmtCurrency(partsData.totalPartsCost)}
                    </p>
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="flex items-center gap-3 p-4">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-green-500/10">
                    <TrendingUp className="h-4 w-4 text-green-500" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground">{t('parts.netProfit')}</p>
                    <p className="text-lg font-semibold truncate">
                      {fmtCurrency(partsData.totalPartsNetProfit)}
                    </p>
                  </div>
                </CardContent>
              </Card>
            </div>
            {partsData.includesCancelled && (
              <p className="text-xs text-muted-foreground">{t('parts.cancelledNote')}</p>
            )}
            {partsData.parts.length > 0 && (
              <AppCard title={t('parts.topPartsByUsage')}>
                <PartsDonut data={partsData.parts} />
              </AppCard>
            )}
            {partsData.parts.length > 0 && (
              <AppCard
                title={t('parts.partsUsage')}
                action={
                  <Pager
                    page={partsShownPage}
                    pageSize={PARTS_PAGE_SIZE}
                    total={partsData.parts.length}
                    onPage={setPartsPage}
                  />
                }
              >
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('parts.tableHeaders.partName')}</TableHead>
                      <TableHead>{t('parts.tableHeaders.partNumber')}</TableHead>
                      <TableHead className="text-right">
                        {t('parts.tableHeaders.usageCount')}
                      </TableHead>
                      <TableHead className="text-right">
                        {t('parts.tableHeaders.totalQty')}
                      </TableHead>
                      <TableHead className="text-right">
                        {t('parts.tableHeaders.revenue')}
                      </TableHead>
                      <TableHead className="text-right">{t('parts.tableHeaders.cost')}</TableHead>
                      <TableHead className="text-right">
                        {t('parts.tableHeaders.netProfit')}
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {partsShown.map((row) => (
                      <TableRow key={row.name}>
                        <TableCell className="text-sm font-medium">{row.name}</TableCell>
                        <TableCell className="text-sm">{row.partNumber ?? '-'}</TableCell>
                        <TableCell className="text-right text-sm">{row.usageCount}</TableCell>
                        <TableCell className="text-right text-sm">
                          {formatQuantity(row.totalQuantity)}
                        </TableCell>
                        <TableCell className="text-right text-sm">
                          {fmtCurrency(row.totalRevenue)}
                        </TableCell>
                        <TableCell className="text-right text-sm">
                          {fmtCurrency(row.totalCost)}
                        </TableCell>
                        <TableCell className="text-right text-sm">
                          {fmtCurrency(row.netProfit)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </AppCard>
            )}
          </div>
        )}
        {!loading && !partsData && <EmptyState message={t('empty')} />}
      </TabsContent>

      {/* Job Analytics Tab */}
      <TabsContent value="job-analytics">
        {!loading && jobAnalyticsData && (
          <div className="space-y-4">
            <div className="grid gap-3 grid-cols-2 max-w-lg">
              <Card>
                <CardContent className="flex items-center gap-3 p-4">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-blue-500/10">
                    <BarChart3 className="h-4 w-4 text-blue-500" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground">{t('jobAnalytics.totalJobs')}</p>
                    <p className="text-lg font-semibold">{jobAnalyticsData.totalJobs}</p>
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="flex items-center gap-3 p-4">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-emerald-500/10">
                    <DollarSign className="h-4 w-4 text-emerald-500" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground">{t('jobAnalytics.avgJobValue')}</p>
                    <p className="text-lg font-semibold truncate">
                      {fmtCurrency(jobAnalyticsData.avgJobValue)}
                    </p>
                  </div>
                </CardContent>
              </Card>
            </div>
            <div className="grid gap-4 lg:grid-cols-2">
              <AppCard title={t('jobAnalytics.jobsByDayOfWeek')}>
                <DayOfWeekChart
                  data={worded.jobAnalytics?.dayOfWeek ?? []}
                  labels={{ jobs: t('charts.jobs') }}
                />
              </AppCard>
              {jobAnalyticsData.topServiceTypes.length > 0 && (
                <AppCard title={t('jobAnalytics.serviceTypes')}>
                  <ServiceTypeAnalyticsDonut data={worded.jobAnalytics?.topServiceTypes ?? []} />
                </AppCard>
              )}
            </div>
            {jobAnalyticsData.monthlyTrend.length > 0 && (
              <AppCard title={t('jobAnalytics.monthlyTrend')}>
                <MonthlyTrendChart
                  data={jobAnalyticsData.monthlyTrend}
                  formatCurrency={fmtCurrency}
                  labels={{ jobs: t('charts.jobs'), revenue: t('charts.revenue') }}
                />
              </AppCard>
            )}
            {jobAnalyticsData.topServiceTypes.length > 0 && (
              <AppCard title={t('jobAnalytics.serviceTypeBreakdown')}>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('jobAnalytics.tableHeaders.type')}</TableHead>
                      <TableHead className="text-right">
                        {t('jobAnalytics.tableHeaders.count')}
                      </TableHead>
                      <TableHead className="text-right">
                        {t('jobAnalytics.tableHeaders.avgValue')}
                      </TableHead>
                      <TableHead className="text-right">
                        {t('jobAnalytics.tableHeaders.avgHours')}
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {jobAnalyticsData.topServiceTypes.map((row) => (
                      <TableRow key={row.type}>
                        <TableCell className="text-sm font-medium">
                          {serviceLabel.type(row.type)}
                        </TableCell>
                        <TableCell className="text-right text-sm">{row.count}</TableCell>
                        <TableCell className="text-right text-sm">
                          {fmtCurrency(row.avgValue)}
                        </TableCell>
                        <TableCell className="text-right text-sm">
                          {row.avgHours.toFixed(1)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </AppCard>
            )}
          </div>
        )}
        {!loading && !jobAnalyticsData && <EmptyState message={t('empty')} />}
      </TabsContent>

      {/* Retention Tab */}
      <TabsContent value="retention">
        {!loading && retentionData && (
          <div className="space-y-4">
            <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
              <Card>
                <CardContent className="flex items-center gap-3 p-4">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-emerald-500/10">
                    <UserCheck className="h-4 w-4 text-emerald-500" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground">{t('retention.returning')}</p>
                    <p className="text-lg font-semibold">{retentionData.returningCustomers}</p>
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="flex items-center gap-3 p-4">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-blue-500/10">
                    <Users className="h-4 w-4 text-blue-500" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground">{t('retention.new')}</p>
                    <p className="text-lg font-semibold">{retentionData.newCustomers}</p>
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="flex items-center gap-3 p-4">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-violet-500/10">
                    <Users className="h-4 w-4 text-violet-500" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground">{t('retention.totalActive')}</p>
                    <p className="text-lg font-semibold">{retentionData.totalActive}</p>
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="flex items-center gap-3 p-4">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-amber-500/10">
                    <CalendarDays className="h-4 w-4 text-amber-500" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground">{t('retention.avgDaysBetween')}</p>
                    <p className="text-lg font-semibold">
                      {retentionData.avgTimeBetweenVisits ?? '-'}
                    </p>
                  </div>
                </CardContent>
              </Card>
            </div>
            {retentionData.topReturning.length > 0 && (
              <AppCard title={t('retention.topReturningCustomers')}>
                <RetentionBarChart
                  data={retentionData.topReturning}
                  formatCurrency={fmtCurrency}
                  labels={{ visits: t('charts.visits'), totalSpent: t('charts.totalSpent') }}
                />
              </AppCard>
            )}
            {retentionData.topReturning.length > 0 && (
              <AppCard title={t('retention.returningCustomers')}>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('retention.tableHeaders.customer')}</TableHead>
                      <TableHead>{t('retention.tableHeaders.company')}</TableHead>
                      <TableHead className="text-right">
                        {t('retention.tableHeaders.visits')}
                      </TableHead>
                      <TableHead className="text-right">
                        {t('retention.tableHeaders.totalSpent')}
                      </TableHead>
                      <TableHead className="text-right">
                        {t('retention.tableHeaders.avgDaysBetween')}
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {retentionData.topReturning.map((row) => (
                      <TableRow key={row.id}>
                        <TableCell className="text-sm font-medium">{row.name}</TableCell>
                        <TableCell className="text-sm">{row.company ?? '-'}</TableCell>
                        <TableCell className="text-right text-sm">{row.visitCount}</TableCell>
                        <TableCell className="text-right text-sm">
                          {fmtCurrency(row.totalSpent)}
                        </TableCell>
                        <TableCell className="text-right text-sm">
                          {row.avgTimeBetweenVisits ?? '-'}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </AppCard>
            )}
          </div>
        )}
        {!loading && !retentionData && <EmptyState message={t('empty')} />}
      </TabsContent>

      {/* Vehicle Reports Tab */}
      <TabsContent value="vehicles">
        <div className="mb-4 max-w-md">
          <VehicleCombobox
            value={selectedVehicleId}
            onChange={(id) => {
              setSelectedVehicleId(id)
              delete latestRequest.current.vehicles
              setVehicleData(null)
              setHistoryPage(0)
              if (id) {
                fetchReport('vehicles', undefined, id)
              }
            }}
            placeholder={t('vehicles.selectVehicle')}
            noneLabel="—"
          />
        </div>

        {loading && activeTab === 'vehicles' && (
          <div className="space-y-4">
            <Skeleton className="h-[72px] rounded-lg" />
            <div className="grid gap-4 lg:grid-cols-5">
              <Skeleton className="h-[300px] rounded-lg lg:col-span-3" />
              <Skeleton className="h-[300px] rounded-lg lg:col-span-2" />
            </div>
            <div className="grid gap-4 lg:grid-cols-5">
              <Skeleton className="h-48 rounded-lg lg:col-span-2" />
              <Skeleton className="h-48 rounded-lg lg:col-span-3" />
            </div>
          </div>
        )}
        {!loading && vehicleData && (
          <div className="space-y-4">
            {/* Vehicle header with inline stats */}
            <Card>
              <CardContent className="p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-blue-500/10">
                      <Car className="h-4 w-4 text-blue-500" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-base font-semibold">
                        {vehicleName(vehicleData.vehicleInfo)}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {[
                          vehicleData.vehicleInfo.licensePlate,
                          vehicleData.vehicleInfo.vin,
                          vehicleData.vehicleInfo.customerName,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm tabular-nums">
                    <span>
                      <span className="text-muted-foreground">{t('vehicles.totalServices')}:</span>{' '}
                      <span className="font-medium">{vehicleData.summary.totalServices}</span>
                    </span>
                    <span>
                      <span className="text-muted-foreground">{t('vehicles.totalCost')}:</span>{' '}
                      <span className="font-medium">
                        {fmtCurrency(vehicleData.summary.totalCost)}
                      </span>
                    </span>
                    <span>
                      <span className="text-muted-foreground">{t('vehicles.totalPartsUsed')}:</span>{' '}
                      <span className="font-medium">
                        {formatQuantity(vehicleData.summary.totalPartsUsed)}
                      </span>
                    </span>
                    <span>
                      <span className="text-muted-foreground">
                        {t('vehicles.totalLaborHours')}:
                      </span>{' '}
                      <span className="font-medium">
                        {vehicleData.summary.totalLaborHours.toFixed(1)}
                      </span>
                    </span>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Charts row */}
            <div className="grid gap-4 lg:grid-cols-5">
              <AppCard title={t('vehicles.monthlyCosts')} className="lg:col-span-3">
                <VehicleCostBarChart
                  data={vehicleData.monthlyCosts}
                  formatCurrency={fmtCurrency}
                  labels={{ partsCost: t('charts.partsCost'), laborCost: t('charts.laborCost') }}
                />
              </AppCard>
              <AppCard title={t('vehicles.serviceTypeBreakdown')} className="lg:col-span-2">
                <div className="space-y-3">
                  {vehicleData.serviceTypeBreakdown.map((item) => {
                    const pct =
                      vehicleData.summary.totalCost > 0
                        ? (item.totalCost / vehicleData.summary.totalCost) * 100
                        : 0
                    return (
                      <div key={item.type}>
                        <div className="flex items-center justify-between mb-1">
                          <span className="text-sm">{serviceLabel.type(item.type)}</span>
                          <span className="text-sm font-medium tabular-nums">
                            {fmtCurrency(item.totalCost)}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <div className="h-2 flex-1 rounded-full bg-muted overflow-hidden">
                            <div
                              className="h-full rounded-full bg-blue-500"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <span className="text-xs text-muted-foreground tabular-nums w-16 text-right">
                            {item.count} · {pct.toFixed(0)}%
                          </span>
                        </div>
                      </div>
                    )
                  })}
                  {vehicleData.serviceTypeBreakdown.length > 0 && (
                    <div className="border-t pt-3 flex items-center justify-between">
                      <span className="text-sm font-medium">{t('vehicles.totalCost')}</span>
                      <span className="text-sm font-semibold tabular-nums">
                        {fmtCurrency(vehicleData.summary.totalCost)}
                      </span>
                    </div>
                  )}
                </div>
              </AppCard>
            </div>

            {/* Top Parts + Service History side by side on large screens */}
            <div className="grid gap-4 lg:grid-cols-5">
              {vehicleData.topParts.length > 0 && (
                <AppCard title={t('vehicles.topParts')} className="lg:col-span-2">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t('vehicles.tableHeaders.partName')}</TableHead>
                        <TableHead className="text-right">
                          {t('vehicles.tableHeaders.quantity')}
                        </TableHead>
                        <TableHead className="text-right">
                          {t('vehicles.tableHeaders.cost')}
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {vehicleData.topParts.map((part, i) => (
                        <TableRow key={i}>
                          <TableCell className="text-sm">
                            <span className="font-medium">{part.name}</span>
                            {part.partNumber && (
                              <span className="text-muted-foreground ml-1.5 text-xs">
                                #{part.partNumber}
                              </span>
                            )}
                          </TableCell>
                          <TableCell className="text-right text-sm">
                            {formatQuantity(part.quantity, part.unit)}
                          </TableCell>
                          <TableCell className="text-right text-sm">
                            {fmtCurrency(part.totalCost)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </AppCard>
              )}

              {vehicleData.serviceHistory.length > 0 &&
                (() => {
                  const pageSize = 15
                  const totalPages = Math.ceil(vehicleData.serviceHistory.length / pageSize)
                  const page = Math.min(historyPage, totalPages - 1)
                  const paged = vehicleData.serviceHistory.slice(
                    page * pageSize,
                    (page + 1) * pageSize
                  )
                  return (
                    <Card
                      className={cn(
                        '',
                        vehicleData.topParts.length > 0 ? 'lg:col-span-3' : 'lg:col-span-5'
                      )}
                    >
                      <CardHeader className="pb-2">
                        <div className="flex items-center justify-between">
                          <CardTitle className="text-sm font-medium">
                            {t('vehicles.serviceHistory')}
                          </CardTitle>
                          <Pager
                            page={page}
                            pageSize={pageSize}
                            total={vehicleData.serviceHistory.length}
                            onPage={setHistoryPage}
                          />
                        </div>
                      </CardHeader>
                      <CardContent>
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>{t('vehicles.tableHeaders.date')}</TableHead>
                              <TableHead>{t('vehicles.tableHeaders.title')}</TableHead>
                              <TableHead>{t('vehicles.tableHeaders.type')}</TableHead>
                              <TableHead className="text-right">
                                {t('vehicles.tableHeaders.totalAmount')}
                              </TableHead>
                              <TableHead className="text-right hidden sm:table-cell">
                                {t('vehicles.tableHeaders.laborHours')}
                              </TableHead>
                              <TableHead className="hidden md:table-cell">
                                {t('vehicles.tableHeaders.techName')}
                              </TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {paged.map((row) => (
                              <TableRow
                                key={row.id}
                                className="cursor-pointer hover:bg-muted/50"
                                {...interactiveRow(() =>
                                  router.push(
                                    `/vehicles/${vehicleData.vehicleInfo.id}/service/${row.id}`
                                  )
                                )}
                              >
                                <TableCell className="text-sm text-muted-foreground">
                                  {formatDay(row.date)}
                                </TableCell>
                                <TableCell className="text-sm font-medium">{row.title}</TableCell>
                                <TableCell className="text-sm">
                                  <Badge variant="secondary">{serviceLabel.type(row.type)}</Badge>
                                </TableCell>
                                <TableCell className="text-right text-sm">
                                  {fmtCurrency(row.totalAmount)}
                                </TableCell>
                                <TableCell className="text-right text-sm hidden sm:table-cell">
                                  {row.laborHours.toFixed(1)}
                                </TableCell>
                                <TableCell className="text-sm hidden md:table-cell">
                                  {row.techName ?? '-'}
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </CardContent>
                    </Card>
                  )
                })()}
            </div>
          </div>
        )}
        {!loading && !vehicleData && !selectedVehicleId && (
          <EmptyState message={t('vehicles.selectVehiclePrompt')} />
        )}
        {!loading && !vehicleData && selectedVehicleId && <EmptyState message={t('empty')} />}
      </TabsContent>
    </Tabs>
  )
}

/** "1–20 / 57" with a button either way, for a table longer than one page. */
function Pager({
  page,
  pageSize,
  total,
  onPage,
}: {
  page: number
  pageSize: number
  total: number
  onPage: (page: number) => void
}) {
  const t = useTranslations('reports.pagination')
  if (total <= pageSize) return null
  const last = Math.ceil(total / pageSize) - 1
  return (
    <div className="flex items-center gap-1 text-xs text-muted-foreground">
      <span>
        {page * pageSize + 1}–{Math.min((page + 1) * pageSize, total)} / {total}
      </span>
      <Button
        variant="ghost"
        size="icon"
        className="h-6 w-6"
        disabled={page === 0}
        onClick={() => onPage(page - 1)}
        aria-label={t('previousPage')}
      >
        <ChevronLeft className="h-3.5 w-3.5" />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="h-6 w-6"
        disabled={page >= last}
        onClick={() => onPage(page + 1)}
        aria-label={t('nextPage')}
      >
        <ChevronRight className="h-3.5 w-3.5" />
      </Button>
    </div>
  )
}

function EmptyState({ message }: { message: string }) {
  return (
    <Card>
      <CardContent className="flex flex-col items-center justify-center py-12">
        <BarChart3 className="h-12 w-12 text-muted-foreground mb-4" />
        <p className="text-muted-foreground">{message}</p>
      </CardContent>
    </Card>
  )
}
