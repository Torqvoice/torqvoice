import { resolveCurrencyCode, resolveCurrencyFormat } from '@/lib/currencies'
import { CronJob } from 'cron'
import { createTranslator } from 'next-intl'
import { db } from '@/lib/db'
import { DEFAULT_DATE_FORMAT, formatDate, formatDayKey } from '@/lib/format'
import { renderToBuffer } from '@react-pdf/renderer'
import { pdfFontsReady } from '@/features/vehicles/Components/invoice-pdf/fonts'
import React from 'react'
import { sendOrgMail, getOrgFromAddress } from '@/lib/email'
import { ReportPDF } from '@/features/reports/Components/ReportPDF'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'
import { balanceAfterPayments } from '@/lib/money'
import { earnedLineTotal } from '@/lib/tax'
import { daysBetween } from '@/features/billing/Lib/billingReportModel'
import { computeRevenue, computeTax } from '@/features/reports/Lib/financialReports'
import { workDateIn, workDateOf } from '@/features/reports/Lib/reportDates'
import {
  addZonedDays,
  atZonedTime,
  startOfZonedDay,
  zonedDate,
  zonedDayKey,
  zonedParts,
} from '@/lib/timezone'
import { shiftWorkshopTime, workshopMonthKey } from '@/lib/workshop-datetime'
import { lowStockForReport } from '@/features/inventory/Lib/lowStockReport.server'
import { isShopFeeLine } from '@/features/settings/Lib/shopFee'
import { workshopTimeZone } from '@/lib/workshop-timezone'
import { isRestoring } from '@/lib/backup/freeze'
import { WENT_OUT_WHERE } from '@/features/invoices/Lib/issuedInvoice'
import { createLogger } from '@/lib/logger'
import { escapeHtml } from '@/lib/account-mail'
import { resolveDocumentLocale } from '@/i18n/locale-from-request'
import { serviceWords } from '@/features/vehicles/Lib/serviceWords'
import {
  readableJobAnalytics,
  readableRevenue,
  readableServices,
  readableTax,
} from '@/features/reports/Lib/readableReports'
import {
  purchaseTaxNote,
  reportPdfLabels,
  type ReportsTranslator,
} from '@/features/reports/Lib/reportPdfLabels'
import { createTickSummary } from './tick-summary'

const log = createLogger('cron')

// --------------- date helpers ---------------
// All in the workshop's zone: the server runs in UTC and its clock says
// nothing about which day a report window or a run time falls on.

/**
 * The next run is 08:00 on the workshop's clock, one period on from `current`.
 * A schedule made on the 29th to the 31st runs on the last day of a shorter
 * month, and goes back to its own day after it: `startedOn` is when it was made.
 */
function calculateNextRunDate(
  current: Date,
  frequency: string,
  timeZone: string,
  startedOn?: Date
): Date {
  let next = current
  switch (frequency) {
    case 'daily':
      next = shiftWorkshopTime(current, { days: 1 }, timeZone)
      break
    case 'weekly':
      next = shiftWorkshopTime(current, { days: 7 }, timeZone)
      break
    case 'biweekly':
      next = shiftWorkshopTime(current, { days: 14 }, timeZone)
      break
    case 'monthly':
      next = shiftWorkshopTime(current, { months: 1 }, timeZone)
      break
    case 'bimonthly':
      next = shiftWorkshopTime(current, { months: 2 }, timeZone)
      break
    case 'quarterly':
      next = shiftWorkshopTime(current, { months: 3 }, timeZone)
      break
    case 'semiannually':
      next = shiftWorkshopTime(current, { months: 6 }, timeZone)
      break
    case 'yearly':
      next = shiftWorkshopTime(current, { years: 1 }, timeZone)
      break
  }
  const run = zonedParts(current, timeZone)
  const startDay = startedOn ? zonedParts(startedOn, timeZone).day : 0
  if (
    !['daily', 'weekly', 'biweekly'].includes(frequency) &&
    startDay > run.day &&
    run.day === lastDayOfMonth(run.year, run.month)
  ) {
    const { year, month } = zonedParts(next, timeZone)
    next = zonedDate(year, month, Math.min(startDay, lastDayOfMonth(year, month)), 0, 0, timeZone)
  }
  return atZonedTime(next, '08:00', timeZone)
}

function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

/**
 * Whole workshop days, from the start of the period to the end of today.
 * `end` is exclusive, the start of tomorrow: query with `lt`.
 */
function getDateRange(dateRange: string, now: Date, timeZone: string): { start: Date; end: Date } {
  const today = startOfZonedDay(now, timeZone)
  const end = addZonedDays(today, 1, timeZone)
  let start: Date

  switch (dateRange) {
    case 'last1d':
      start = addZonedDays(today, -1, timeZone)
      break
    case 'last7d':
      start = addZonedDays(today, -7, timeZone)
      break
    case 'last14d':
      start = addZonedDays(today, -14, timeZone)
      break
    case 'last60d':
      start = shiftWorkshopTime(today, { months: -2 }, timeZone)
      break
    case 'last90d':
      start = shiftWorkshopTime(today, { months: -3 }, timeZone)
      break
    case 'last6m':
      start = shiftWorkshopTime(today, { months: -6 }, timeZone)
      break
    case 'last12m':
      start = shiftWorkshopTime(today, { years: -1 }, timeZone)
      break
    case 'ytd':
      start = zonedDate(zonedParts(now, timeZone).year, 1, 1, 0, 0, timeZone)
      break
    case 'allTime':
      start = zonedDate(2000, 1, 1, 0, 0, timeZone)
      break
    case 'last30d':
    default:
      start = shiftWorkshopTime(today, { months: -1 }, timeZone)
      break
  }
  return { start, end }
}

/** The period as the email reads it; `end` is exclusive, so the last day shown is the one before. */
function formatDateRange(start: Date, end: Date, timeZone: string, dateFormat: string): string {
  const fmt = (d: Date) => formatDate(d, dateFormat, timeZone)
  return `${fmt(start)} – ${fmt(new Date(end.getTime() - 1))}`
}

// --------------- internal report fetchers ---------------
// Revenue and tax are the reports screen's own (Lib/financialReports.ts).
// The rest replicate the logic from reportActions.ts but accept orgId directly.

/**
 * The jobs a report counts, as on screen: a cancelled one was never charged.
 * The parts report keeps them, since the parts were taken from stock whatever
 * became of the invoice.
 */
const NOT_CANCELLED = { status: { not: 'cancelled' } }

async function fetchServices(orgId: string, start: Date, end: Date) {
  const records = await db.serviceRecord.findMany({
    where: {
      organizationId: orgId,
      AND: [workDateIn({ gte: start, lt: end })],
      ...NOT_CANCELLED,
    },
    select: { type: true, status: true },
  })
  const byStatus: Record<string, number> = {}
  const byType: Record<string, number> = {}
  for (const r of records) {
    byStatus[r.status] = (byStatus[r.status] || 0) + 1
    byType[r.type] = (byType[r.type] || 0) + 1
  }
  return {
    totalServices: records.length,
    byStatus: Object.entries(byStatus).map(([status, count]) => ({ status, count })),
    byType: Object.entries(byType).map(([type, count]) => ({ type, count })),
  }
}

async function fetchCustomers(orgId: string, start: Date, end: Date) {
  const customers = await db.customer.findMany({
    where: { organizationId: orgId },
    select: {
      id: true,
      name: true,
      company: true,
      vehicles: {
        select: {
          serviceRecords: {
            where: { AND: [workDateIn({ gte: start, lt: end })], ...NOT_CANCELLED },
            select: { totalAmount: true, cost: true },
          },
        },
      },
    },
  })
  const ranked = customers
    .map((c) => {
      let totalSpent = 0,
        serviceCount = 0
      for (const v of c.vehicles)
        for (const sr of v.serviceRecords) {
          totalSpent += sr.totalAmount > 0 ? sr.totalAmount : sr.cost
          serviceCount++
        }
      return { id: c.id, name: c.name, company: c.company, totalSpent, serviceCount }
    })
    .filter((c) => c.serviceCount > 0)
    .sort((a, b) => b.totalSpent - a.totalSpent)
  return {
    totalCustomers: customers.length,
    activeCustomers: ranked.length,
    topCustomers: ranked.slice(0, 20),
  }
}

async function fetchTechnicians(orgId: string, start: Date, end: Date) {
  const records = await db.serviceRecord.findMany({
    where: {
      organizationId: orgId,
      AND: [workDateIn({ gte: start, lt: end })],
      ...NOT_CANCELLED,
      OR: [{ technicianId: { not: null } }, { techName: { not: null } }],
    },
    select: {
      techName: true,
      technicianId: true,
      technician: { select: { name: true } },
      totalAmount: true,
      cost: true,
      laborItems: { select: { hours: true, pricingType: true } },
    },
  })
  const byTech: Record<
    string,
    { techName: string; jobCount: number; totalRevenue: number; totalLaborHours: number }
  > = {}
  for (const r of records) {
    const key = r.technicianId || `name:${r.techName}`
    const name = r.technician?.name || r.techName || 'Unassigned'
    if (!byTech[key])
      byTech[key] = { techName: name, jobCount: 0, totalRevenue: 0, totalLaborHours: 0 }
    byTech[key].jobCount += 1
    byTech[key].totalRevenue += r.totalAmount > 0 ? r.totalAmount : r.cost
    byTech[key].totalLaborHours += r.laborItems.reduce(
      (s, l) => s + (isShopFeeLine(l) ? 0 : l.hours),
      0
    )
  }
  const technicians = Object.values(byTech)
    .map((d) => ({
      techName: d.techName,
      jobCount: d.jobCount,
      totalRevenue: d.totalRevenue,
      avgRevenue: d.jobCount > 0 ? d.totalRevenue / d.jobCount : 0,
      totalLaborHours: d.totalLaborHours,
      avgHours: d.jobCount > 0 ? d.totalLaborHours / d.jobCount : 0,
    }))
    .sort((a, b) => b.totalRevenue - a.totalRevenue)
  return {
    technicians,
    totalJobs: records.length,
    totalRevenue: technicians.reduce((s, t) => s + t.totalRevenue, 0),
  }
}

async function fetchParts(orgId: string, start: Date, end: Date) {
  const parts = await db.servicePart.findMany({
    where: { serviceRecord: { organizationId: orgId, AND: [workDateIn({ gte: start, lt: end })] } },
    select: {
      name: true,
      partNumber: true,
      quantity: true,
      total: true,
      taxable: true,
      unitCost: true,
      serviceRecord: {
        select: { taxRate: true, taxInclusive: true, subtotal: true, discountAmount: true },
      },
    },
  })
  const partWithNet = parts.map((p) => ({
    ...p,
    netTotal: earnedLineTotal(p.total, p.serviceRecord, p.taxable),
  }))
  const byPart: Record<
    string,
    {
      name: string
      partNumber: string | null
      usageCount: number
      totalQuantity: number
      totalRevenue: number
      totalCost: number
    }
  > = {}
  for (const p of partWithNet) {
    const key = p.name.toLowerCase()
    if (!byPart[key])
      byPart[key] = {
        name: p.name,
        partNumber: p.partNumber,
        usageCount: 0,
        totalQuantity: 0,
        totalRevenue: 0,
        totalCost: 0,
      }
    byPart[key].usageCount += 1
    byPart[key].totalQuantity += p.quantity
    byPart[key].totalRevenue += p.netTotal
    byPart[key].totalCost += p.unitCost * p.quantity
    if (p.partNumber && !byPart[key].partNumber) byPart[key].partNumber = p.partNumber
  }
  const result = Object.values(byPart)
    .map((d) => ({ ...d, netProfit: d.totalRevenue - d.totalCost }))
    .sort((a, b) => b.usageCount - a.usageCount)
    .slice(0, 20)
  const totalPartsRevenue = partWithNet.reduce((s, p) => s + p.netTotal, 0)
  const totalPartsCost = parts.reduce((s, p) => s + p.unitCost * p.quantity, 0)
  return {
    parts: result,
    totalPartsRevenue,
    totalPartsCost,
    totalPartsNetProfit: totalPartsRevenue - totalPartsCost,
    totalPartsUsed: parts.reduce((s, p) => s + p.quantity, 0),
  }
}

async function fetchJobAnalytics(orgId: string, start: Date, end: Date, timeZone: string) {
  const records = await db.serviceRecord.findMany({
    where: {
      organizationId: orgId,
      AND: [workDateIn({ gte: start, lt: end })],
      ...NOT_CANCELLED,
    },
    select: {
      type: true,
      totalAmount: true,
      cost: true,
      serviceDate: true,
      startDateTime: true,
      laborItems: { select: { hours: true, pricingType: true } },
    },
  })
  const totalValue = records.reduce((s, r) => s + (r.totalAmount > 0 ? r.totalAmount : r.cost), 0)
  const byType: Record<string, { count: number; totalValue: number; totalHours: number }> = {}
  const dayCount = [0, 0, 0, 0, 0, 0, 0]
  const monthly: Record<string, { count: number; revenue: number }> = {}
  for (const r of records) {
    if (!byType[r.type]) byType[r.type] = { count: 0, totalValue: 0, totalHours: 0 }
    byType[r.type].count += 1
    byType[r.type].totalValue += r.totalAmount > 0 ? r.totalAmount : r.cost
    byType[r.type].totalHours += r.laborItems.reduce(
      (s, l) => s + (isShopFeeLine(l) ? 0 : l.hours),
      0
    )
    const _d = workDateOf(r)
    dayCount[zonedParts(_d, timeZone).weekday] += 1
    const month = workshopMonthKey(_d, timeZone)
    if (!monthly[month]) monthly[month] = { count: 0, revenue: 0 }
    monthly[month].count += 1
    monthly[month].revenue += r.totalAmount > 0 ? r.totalAmount : r.cost
  }
  const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
  return {
    avgJobValue: records.length > 0 ? totalValue / records.length : 0,
    totalJobs: records.length,
    topServiceTypes: Object.entries(byType)
      .map(([type, d]) => ({
        type,
        count: d.count,
        avgValue: d.count > 0 ? d.totalValue / d.count : 0,
        avgHours: d.count > 0 ? d.totalHours / d.count : 0,
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10),
    dayOfWeek: dayNames.map((day, i) => ({ day, count: dayCount[i] })),
    monthlyTrend: Object.entries(monthly)
      .map(([month, d]) => ({ month, ...d }))
      .sort((a, b) => a.month.localeCompare(b.month)),
  }
}

async function fetchRetention(orgId: string, start: Date, end: Date) {
  const customers = await db.customer.findMany({
    where: { organizationId: orgId },
    select: {
      id: true,
      name: true,
      company: true,
      vehicles: {
        select: {
          serviceRecords: {
            where: { AND: [workDateIn({ gte: start, lt: end })], ...NOT_CANCELLED },
            select: { serviceDate: true, startDateTime: true, totalAmount: true, cost: true },
            orderBy: [{ startDateTime: { sort: 'asc', nulls: 'last' } }, { serviceDate: 'asc' }],
          },
        },
      },
    },
  })
  let returning = 0,
    newC = 0
  const allGaps: number[] = []
  const top: {
    id: string
    name: string
    company: string | null
    visitCount: number
    totalSpent: number
    avgTimeBetweenVisits: number | null
  }[] = []
  for (const c of customers) {
    const visits: { date: Date; amount: number }[] = []
    for (const v of c.vehicles)
      for (const sr of v.serviceRecords)
        visits.push({
          date: workDateOf(sr),
          amount: sr.totalAmount > 0 ? sr.totalAmount : sr.cost,
        })
    if (visits.length === 0) continue
    visits.sort((a, b) => a.date.getTime() - b.date.getTime())
    if (visits.length > 1) {
      returning++
      const gaps: number[] = []
      for (let i = 1; i < visits.length; i++)
        gaps.push((visits[i].date.getTime() - visits[i - 1].date.getTime()) / 86400000)
      const avg = gaps.reduce((s, g) => s + g, 0) / gaps.length
      allGaps.push(avg)
      top.push({
        id: c.id,
        name: c.name,
        company: c.company,
        visitCount: visits.length,
        totalSpent: visits.reduce((s, v) => s + v.amount, 0),
        avgTimeBetweenVisits: Math.round(avg),
      })
    } else {
      newC++
    }
  }
  top.sort((a, b) => b.visitCount - a.visitCount)
  return {
    returningCustomers: returning,
    newCustomers: newC,
    totalActive: returning + newC,
    avgTimeBetweenVisits:
      allGaps.length > 0 ? Math.round(allGaps.reduce((s, v) => s + v, 0) / allGaps.length) : null,
    topReturning: top.slice(0, 20),
  }
}

async function fetchInventory(orgId: string) {
  const parts = await db.inventoryPart.findMany({
    // Stock on hand only: parts that do not track stock are left out.
    where: { organizationId: orgId, isArchived: false, trackStock: true },
    select: {
      id: true,
      name: true,
      partNumber: true,
      quantity: true,
      unitCost: true,
      sellPrice: true,
      minQuantity: true,
    },
    orderBy: { name: 'asc' },
  })
  let totalValue = 0,
    totalSellValue = 0,
    totalItems = 0
  for (const p of parts) {
    totalValue += (p.unitCost || 0) * p.quantity
    totalSellValue += (p.sellPrice > 0 ? p.sellPrice : p.unitCost || 0) * p.quantity
    totalItems += p.quantity
  }
  return {
    totalParts: parts.length,
    totalItems,
    totalValue,
    totalSellValue,
    lowStock: await lowStockForReport(orgId, parts),
  }
}

async function fetchPastDue(orgId: string, timeZone: string) {
  const now = new Date()
  const records = await db.serviceRecord.findMany({
    where: {
      organizationId: orgId,
      // Due today is not late: past due from the day after, as on screen.
      invoiceDueDate: { lt: startOfZonedDay(now, timeZone) },
      status: { not: 'cancelled' },
      // The same rule as the report on screen: only invoices that went out.
      AND: [WENT_OUT_WHERE],
    },
    select: {
      id: true,
      invoiceNumber: true,
      invoiceDueDate: true,
      totalAmount: true,
      cost: true,
      manuallyPaid: true,
      payments: { select: { amount: true } },
      customer: { select: { name: true, company: true } },
      vehicle: {
        select: {
          year: true,
          make: true,
          model: true,
          customer: { select: { name: true, company: true } },
        },
      },
    },
    orderBy: { invoiceDueDate: 'asc' },
  })
  const invoices: {
    id: string
    invoiceNumber: string | null
    customerName: string
    customerCompany: string | null
    vehicleInfo: string
    totalAmount: number
    amountPaid: number
    amountDue: number
    dueDate: string
    daysPastDue: number
  }[] = []
  let totalAmountDue = 0,
    over30 = 0,
    over60 = 0,
    over90 = 0
  for (const r of records) {
    const total = r.totalAmount > 0 ? r.totalAmount : r.cost
    const paid = r.manuallyPaid ? total : r.payments.reduce((s, p) => s + p.amount, 0)
    const amountDue = balanceAfterPayments(total, paid)
    if (amountDue <= 0) continue
    const dueDate = r.invoiceDueDate!
    const days = daysBetween(zonedDayKey(dueDate, timeZone), zonedDayKey(now, timeZone))
    invoices.push({
      id: r.id,
      invoiceNumber: r.invoiceNumber,
      customerName: (r.customer ?? r.vehicle?.customer)?.name ?? 'Unknown',
      customerCompany: (r.customer ?? r.vehicle?.customer)?.company ?? null,
      vehicleInfo:
        (r.vehicle
          ? [r.vehicle.year, r.vehicle.make, r.vehicle.model].filter(Boolean).join(' ')
          : '') || 'N/A',
      totalAmount: total,
      amountPaid: paid,
      amountDue,
      dueDate: zonedDayKey(dueDate, timeZone),
      daysPastDue: days,
    })
    totalAmountDue += amountDue
    if (days > 30) over30++
    if (days > 60) over60++
    if (days > 90) over90++
  }
  return {
    invoices,
    summary: {
      totalPastDue: invoices.length,
      totalAmountDue,
      totalInvoices: invoices.length,
      over30,
      over60,
      over90,
    },
  }
}

// --------------- process a single schedule ---------------

/**
 * The report's words in the workshop's language. There is no reader here to
 * ask: one PDF goes to everybody on the schedule.
 */
async function reportWords(locale: string) {
  const [reports, service, settings] = await Promise.all([
    import(`../../../messages/${locale}/reports.json`),
    import(`../../../messages/${locale}/service.json`),
    import(`../../../messages/${locale}/settings.json`),
  ])
  const translator = (messages: object, namespace: string) =>
    createTranslator({ locale, messages, namespace } as Parameters<
      typeof createTranslator
    >[0]) as unknown as ReportsTranslator
  return {
    t: translator({ reports: reports.default }, 'reports'),
    words: serviceWords(translator({ service: service.default }, 'service.basicInfo')),
    settingsPage: settings.default.reportSchedule.title as string,
  }
}

type ScheduleToRun = {
  id: string
  name: string
  frequency: string
  dateRange: string
  sections: string
  recipients: string
  organizationId: string
  endDate: Date | null
  createdAt?: Date
}

/** Builds the report and emails it. Returns how many people it was sent to. */
async function emailReport(schedule: ScheduleToRun, now: Date, timeZone: string): Promise<number> {
  const sections: string[] = JSON.parse(schedule.sections)
  const recipientIds: string[] = JSON.parse(schedule.recipients)
  const { start, end } = getDateRange(schedule.dateRange || 'last30d', now, timeZone)

  // Fetch org settings
  const settings = await db.appSetting.findMany({
    where: {
      organizationId: schedule.organizationId,
      key: {
        in: [
          SETTING_KEYS.CURRENCY_CODE,
          SETTING_KEYS.CURRENCY_FORMAT,
          SETTING_KEYS.INVOICE_PRIMARY_COLOR,
          SETTING_KEYS.DATE_FORMAT,
          SETTING_KEYS.WORKBOARD_WEEK_START_DAY,
        ],
      },
    },
  })
  const settingsMap: Record<string, string> = {}
  for (const s of settings) settingsMap[s.key] = s.value
  const currencyCode = resolveCurrencyCode(settingsMap[SETTING_KEYS.CURRENCY_CODE])
  const currencyFormat: 'symbol' | 'code' = resolveCurrencyFormat(
    settingsMap[SETTING_KEYS.CURRENCY_FORMAT]
  )
  const primaryColor = settingsMap[SETTING_KEYS.INVOICE_PRIMARY_COLOR] || '#d97706'
  // The range and the days in the report read in the workshop's date format.
  const dateFormat = settingsMap[SETTING_KEYS.DATE_FORMAT] || DEFAULT_DATE_FORMAT
  const dateRangeStr = formatDateRange(start, end, timeZone, dateFormat)
  const locale = await resolveDocumentLocale(schedule.organizationId)
  const { t, words, settingsPage } = await reportWords(locale)
  const weekStart = Number.parseInt(settingsMap[SETTING_KEYS.WORKBOARD_WEEK_START_DAY] || '1', 10)

  // Fetch report data for selected sections
  const [
    revenueData,
    taxData,
    pastDueData,
    serviceData,
    customerData,
    technicianData,
    partsData,
    jobAnalyticsData,
    retentionData,
    inventoryData,
  ] = await Promise.all([
    sections.includes('revenue')
      ? computeRevenue(schedule.organizationId, { gte: start, lt: end }, timeZone)
      : null,
    sections.includes('tax')
      ? computeTax(schedule.organizationId, { gte: start, lt: end }, timeZone)
      : null,
    sections.includes('pastDue') ? fetchPastDue(schedule.organizationId, timeZone) : null,
    sections.includes('services') ? fetchServices(schedule.organizationId, start, end) : null,
    sections.includes('customers') ? fetchCustomers(schedule.organizationId, start, end) : null,
    sections.includes('technicians') ? fetchTechnicians(schedule.organizationId, start, end) : null,
    sections.includes('parts') ? fetchParts(schedule.organizationId, start, end) : null,
    sections.includes('jobAnalytics')
      ? fetchJobAnalytics(schedule.organizationId, start, end, timeZone)
      : null,
    sections.includes('retention') ? fetchRetention(schedule.organizationId, start, end) : null,
    sections.includes('inventory') ? fetchInventory(schedule.organizationId) : null,
  ])

  // Generate PDF
  const element = React.createElement(ReportPDF, {
    dateRange: dateRangeStr,
    currencyCode,
    currencyFormat,
    primaryColor,
    labels: reportPdfLabels(
      t,
      purchaseTaxNote(t, taxData?.summary.partLinesWithoutPurchaseTax ?? 0)
    ),
    revenueData: revenueData && readableRevenue(revenueData, words, locale),
    taxData: taxData && readableTax(taxData, locale),
    pastDueData: pastDueData && {
      ...pastDueData,
      invoices: pastDueData.invoices.map((inv) => ({
        ...inv,
        dueDate: formatDayKey(inv.dueDate, dateFormat),
      })),
    },
    serviceData: serviceData && readableServices(serviceData, words),
    customerData,
    technicianData,
    partsData,
    jobAnalyticsData:
      jobAnalyticsData && readableJobAnalytics(jobAnalyticsData, words, locale, weekStart),
    retentionData,
    inventoryData,
  })

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await pdfFontsReady()
  const pdfBuffer = await renderToBuffer(element as any)

  // Resolve recipient emails. Someone who has left the workshop since they
  // were chosen gets no more of its figures.
  const recipients = await db.user.findMany({
    where: {
      id: { in: recipientIds },
      organizationMembers: { some: { organizationId: schedule.organizationId } },
    },
    select: { name: true, email: true },
  })

  const fromAddress = await getOrgFromAddress(schedule.organizationId)
  const org = await db.organization.findUnique({
    where: { id: schedule.organizationId },
    select: { name: true },
  })

  // Send email to each recipient
  let sent = 0
  for (const recipient of recipients) {
    try {
      await sendOrgMail(schedule.organizationId, {
        to: recipient.email,
        subject: `${schedule.name} – ${dateRangeStr}`,
        html: [
          recipient.name
            ? t('scheduledEmail.greeting', { name: recipient.name })
            : t('scheduledEmail.greetingNoName'),
          t('scheduledEmail.intro', { workshop: org?.name || 'Torqvoice' }),
          t('scheduledEmail.period', { range: dateRangeStr }),
          t('scheduledEmail.automatic', { page: settingsPage }),
        ]
          .map((line) => `<p>${escapeHtml(line)}</p>`)
          .join(''),
        from: fromAddress,
        attachments: [
          {
            filename: `report-${now.toISOString().split('T')[0]}.pdf`,
            content: pdfBuffer,
          },
        ],
      })
      sent++
    } catch (emailErr) {
      log.error('Could not email a scheduled report', {
        organizationId: schedule.organizationId,
        scheduleId: schedule.id,
        err: emailErr,
      })
    }
  }

  log.debug('Scheduled report emailed', {
    organizationId: schedule.organizationId,
    scheduleId: schedule.id,
    recipients: recipients.length,
    sent,
  })
  return sent
}

/** The scheduled run: sends the report and sets when it runs next. */
export async function processOneSchedule(schedule: ScheduleToRun, knownTimeZone?: string) {
  const now = new Date()
  const timeZone = knownTimeZone ?? (await workshopTimeZone(schedule.organizationId))
  await emailReport(schedule, now, timeZone)

  // Update schedule
  const nextRunDate = calculateNextRunDate(now, schedule.frequency, timeZone, schedule.createdAt)
  const shouldDeactivate = schedule.endDate && nextRunDate > schedule.endDate

  await db.reportSchedule.update({
    where: { id: schedule.id },
    data: {
      lastRunAt: now,
      runCount: { increment: 1 },
      nextRunDate,
      ...(shouldDeactivate ? { isActive: false } : {}),
    },
  })
}

/**
 * Send Now: the report goes out as it is, and the schedule keeps its own
 * time, paused or not. False when it reached nobody.
 */
export async function sendScheduledReportNow(schedule: ScheduleToRun): Promise<boolean> {
  const now = new Date()
  const sent = await emailReport(schedule, now, await workshopTimeZone(schedule.organizationId))
  if (sent === 0) return false
  await db.reportSchedule.update({
    where: { id: schedule.id },
    data: { lastRunAt: now, runCount: { increment: 1 } },
  })
  return true
}

// --------------- main cron ---------------

/** Shorter than the hour between runs, so a report that failed is tried again by the next one. */
const CLAIM_MS = 30 * 60_000

/**
 * Sends the reports whose time has come. Each is claimed by moving its next
 * run on before it is built, so two runs that overlap never email it twice.
 */
export async function processDueReportSchedules(): Promise<number> {
  let processed = 0
  const dueSchedules = await db.reportSchedule.findMany({
    where: { isActive: true, nextRunDate: { lte: new Date() } },
  })
  // One settings read per workshop, however many of its schedules are due
  const zones = new Map<string, string>()

  for (const schedule of dueSchedules) {
    // A workshop halfway through a restore would report on half its rows; the next hourly run sends it.
    if (isRestoring(schedule.organizationId)) continue
    try {
      const claimed = await db.reportSchedule.updateMany({
        where: { id: schedule.id, isActive: true, nextRunDate: schedule.nextRunDate },
        data: { nextRunDate: new Date(Date.now() + CLAIM_MS) },
      })
      if (claimed.count === 0) continue
      let timeZone = zones.get(schedule.organizationId)
      if (!timeZone) {
        timeZone = await workshopTimeZone(schedule.organizationId)
        zones.set(schedule.organizationId, timeZone)
      }
      await processOneSchedule(schedule, timeZone)
      processed++
    } catch (err) {
      log.error('Report schedule failed', {
        organizationId: schedule.organizationId,
        scheduleId: schedule.id,
        err,
      })
    }
  }
  return processed
}

export function processReportSchedules() {
  const summary = createTickSummary('Report schedules processed')
  const job = new CronJob('0 * * * *', async () => {
    summary.add(await processDueReportSchedules())
  })

  job.start()
  log.info('Report schedule processor started (hourly)')
}
