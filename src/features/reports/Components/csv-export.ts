import type {
  RevenueReport,
  ServiceReport,
  CustomerReport,
  InventoryReport,
  TechnicianReport,
  TechnicianTimeReport,
  PartsUsageReport,
  JobAnalyticsReport,
  CustomerRetentionReport,
  TaxReport,
  PastDueInvoicesReport,
  VehicleReportData,
} from '../Schema/reportTypes'
import { formatQuantity } from '@/lib/format-quantity'
import { roundMoney } from '@/lib/money'
import { vehicleName } from '@/lib/vehicle-name'

/** An amount as a plain number with a point, so any spreadsheet can add the column up. */
const money = (n: number) => roundMoney(n).toFixed(2)

/** One field, quoted when it has to be. A leading = + - @ is defused so a spreadsheet never runs it. */
function csvField(v: unknown): string {
  const s = String(v ?? '')
  const isNumber = /^-?\d+(\.\d+)?$/.test(s)
  const safe = !isNumber && /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
  return /[",\n\r;]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

function downloadCsv(
  filename: string,
  headers: string[],
  rows: Record<string, unknown>[],
  keys: string[]
) {
  const lines = [
    headers.map(csvField).join(','),
    ...rows.map((r) => keys.map((k) => csvField(r[k])).join(',')),
  ]

  // The byte-order mark makes Excel read it as UTF-8.
  const blob = new Blob([`\uFEFF${lines.join('\r\n')}\r\n`], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

export function exportRevenueCsv(
  data: RevenueReport,
  headers: [string, string, string, string, string, string, string, string] = [
    'Month',
    'Revenue',
    'Collected',
    'Count',
    'Parts Cost',
    'Parts Net Profit',
    'Labor',
    'Net Profit',
  ]
) {
  const rows = data.monthly.map((m) => ({
    month: m.month,
    revenue: money(m.revenue),
    collected: money(m.collected),
    count: m.count,
    partsCost: money(m.partsCost),
    partsNetProfit: money(m.partsNetProfit),
    laborRevenue: money(m.laborRevenue),
    netProfit: money(m.netProfit),
  }))
  downloadCsv('revenue-report.csv', headers, rows, [
    'month',
    'revenue',
    'collected',
    'count',
    'partsCost',
    'partsNetProfit',
    'laborRevenue',
    'netProfit',
  ])
}

export function exportServicesCsv(
  data: ServiceReport,
  headers: [string, string, string] = ['Category', 'Label', 'Count'],
  categories = { status: 'Status', type: 'Type' }
) {
  const rows = [
    ...data.byStatus.map((s) => ({ category: categories.status, label: s.status, count: s.count })),
    ...data.byType.map((t) => ({ category: categories.type, label: t.type, count: t.count })),
  ]
  downloadCsv('services-report.csv', headers, rows, ['category', 'label', 'count'])
}

export function exportCustomersCsv(
  data: CustomerReport,
  headers: [string, string, string, string] = ['Name', 'Company', 'Services', 'Total Spent']
) {
  const rows = data.topCustomers.map((c) => ({
    name: c.name,
    company: c.company ?? '',
    serviceCount: c.serviceCount,
    totalSpent: money(c.totalSpent),
  }))
  downloadCsv('customers-report.csv', headers, rows, [
    'name',
    'company',
    'serviceCount',
    'totalSpent',
  ])
}

export function exportInventoryCsv(
  data: InventoryReport,
  headers: [string, string, string, string, string] = [
    'Name',
    'Part #',
    'Quantity',
    'Min Quantity',
    'Unit Cost',
  ]
) {
  const rows = data.lowStock.map((p) => ({
    name: p.name,
    partNumber: p.partNumber ?? '',
    quantity: formatQuantity(p.quantity, p.unit),
    minQuantity: p.minQuantity != null ? formatQuantity(p.minQuantity, p.unit) : '',
    unitCost: p.unitCost != null ? money(p.unitCost) : '',
  }))
  downloadCsv('inventory-report.csv', headers, rows, [
    'name',
    'partNumber',
    'quantity',
    'minQuantity',
    'unitCost',
  ])
}

export function exportTechniciansCsv(
  data: TechnicianReport,
  headers: [string, string, string, string, string, string] = [
    'Technician',
    'Jobs',
    'Total Revenue',
    'Avg Revenue',
    'Total Hours',
    'Avg Hours',
  ]
) {
  const rows = data.technicians.map((t) => ({
    techName: t.techName,
    jobCount: t.jobCount,
    totalRevenue: money(t.totalRevenue),
    avgRevenue: money(t.avgRevenue),
    totalHours: t.totalLaborHours.toFixed(1),
    avgHours: t.avgHours.toFixed(1),
  }))
  downloadCsv('technicians-report.csv', headers, rows, [
    'techName',
    'jobCount',
    'totalRevenue',
    'avgRevenue',
    'totalHours',
    'avgHours',
  ])
}

export function exportPartsCsv(
  data: PartsUsageReport,
  headers: [string, string, string, string, string, string, string] = [
    'Part Name',
    'Part #',
    'Usage Count',
    'Total Qty',
    'Revenue',
    'Cost',
    'Net Profit',
  ]
) {
  const rows = data.parts.map((p) => ({
    name: p.name,
    partNumber: p.partNumber ?? '',
    usageCount: p.usageCount,
    totalQuantity: formatQuantity(p.totalQuantity),
    totalRevenue: money(p.totalRevenue),
    totalCost: money(p.totalCost),
    netProfit: money(p.netProfit),
  }))
  downloadCsv('parts-usage-report.csv', headers, rows, [
    'name',
    'partNumber',
    'usageCount',
    'totalQuantity',
    'totalRevenue',
    'totalCost',
    'netProfit',
  ])
}

export function exportJobAnalyticsCsv(
  data: JobAnalyticsReport,
  headers: [string, string, string, string] = ['Service Type', 'Count', 'Avg Value', 'Avg Hours']
) {
  const rows = data.topServiceTypes.map((t) => ({
    type: t.type,
    count: t.count,
    avgValue: money(t.avgValue),
    avgHours: t.avgHours.toFixed(1),
  }))
  downloadCsv('job-analytics-report.csv', headers, rows, ['type', 'count', 'avgValue', 'avgHours'])
}

export function exportRetentionCsv(
  data: CustomerRetentionReport,
  headers: [string, string, string, string, string] = [
    'Customer',
    'Company',
    'Visits',
    'Total Spent',
    'Avg Days Between Visits',
  ]
) {
  const rows = data.topReturning.map((c) => ({
    name: c.name,
    company: c.company ?? '',
    visitCount: c.visitCount,
    totalSpent: money(c.totalSpent),
    avgDaysBetweenVisits: c.avgTimeBetweenVisits ?? '',
  }))
  downloadCsv('retention-report.csv', headers, rows, [
    'name',
    'company',
    'visitCount',
    'totalSpent',
    'avgDaysBetweenVisits',
  ])
}

export function exportPastDueInvoicesCsv(
  data: PastDueInvoicesReport,
  headers: [string, string, string, string, string, string, string, string] = [
    'Customer',
    'Company',
    'Invoice #',
    'Total Amount',
    'Amount Paid',
    'Amount Due',
    'Due Date',
    'Days Past Due',
  ]
) {
  const rows = data.invoices.map((inv) => ({
    customer: inv.customerName,
    company: inv.customerCompany ?? '',
    invoiceNumber: inv.invoiceNumber ?? '',
    totalAmount: money(inv.totalAmount),
    amountPaid: money(inv.amountPaid),
    amountDue: money(inv.amountDue),
    dueDate: inv.dueDate,
    daysPastDue: inv.daysPastDue,
  }))
  downloadCsv('past-due-invoices-report.csv', headers, rows, [
    'customer',
    'company',
    'invoiceNumber',
    'totalAmount',
    'amountPaid',
    'amountDue',
    'dueDate',
    'daysPastDue',
  ])
}

export function exportVehicleReportCsv(
  data: VehicleReportData,
  headers: [string, string, string, string, string, string, string] = [
    'Date',
    'Title',
    'Type',
    'Status',
    'Total',
    'Parts',
    'Labor Hours',
  ]
) {
  const rows = data.serviceHistory.map((s) => ({
    date: s.date,
    title: s.title,
    type: s.type,
    status: s.status,
    totalAmount: money(s.totalAmount),
    partsCount: formatQuantity(s.partsCount),
    laborHours: s.laborHours.toFixed(1),
  }))
  const vehicleLabel = `${vehicleName(data.vehicleInfo)}`
  downloadCsv(`vehicle-report-${vehicleLabel.replace(/\s+/g, '-')}.csv`, headers, rows, [
    'date',
    'title',
    'type',
    'status',
    'totalAmount',
    'partsCount',
    'laborHours',
  ])
}

export function exportTaxCsv(
  data: TaxReport,
  headers: [string, string, string, string] = ['Month', 'Tax', 'Taxable Amount', 'Invoice Count']
) {
  const rows = data.monthly.map((m) => ({
    month: m.month,
    taxCollected: money(m.taxCollected),
    taxableAmount: money(m.taxableAmount),
    invoiceCount: m.invoiceCount,
  }))
  downloadCsv('tax-report.csv', headers, rows, [
    'month',
    'taxCollected',
    'taxableAmount',
    'invoiceCount',
  ])
}

export function exportTechnicianTimeCsv(
  data: TechnicianTimeReport,
  headers: [string, string, string, string, string] = [
    'Technician',
    'Clocked Hours',
    'Billed Hours',
    'Efficiency',
    'Jobs Clocked',
  ]
) {
  const rows = data.technicians.map((t) => ({
    technician: t.techName,
    clocked: (t.clockedMinutes / 60).toFixed(2),
    billed: t.billedHours.toFixed(2),
    efficiency: t.efficiency === null ? '' : `${t.efficiency.toFixed(0)}%`,
    jobs: t.jobsClocked,
  }))
  downloadCsv('technician-time-report.csv', headers, rows, [
    'technician',
    'clocked',
    'billed',
    'efficiency',
    'jobs',
  ])
}
