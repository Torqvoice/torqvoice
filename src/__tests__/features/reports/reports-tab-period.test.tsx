/**
 * Every tab of the Reports page shows the period the page says it shows.
 *
 * A tab opened before the period was changed kept its old figures: a year of
 * tax stood under "last month", and the PDF printed it with last month's
 * dates. The same went for "Completed only".
 */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DateSettingsProvider } from '@/components/date-settings-context'

type Params = { startDate: string; completedOnly?: boolean }
const { getRevenueReport, getTaxReport } = vi.hoisted(() => ({
  getRevenueReport: vi.fn(),
  getTaxReport: vi.fn(),
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams('tab=financial&subtab=tax'),
  usePathname: () => '/reports',
}))
vi.mock('@/features/settings/Actions/timezoneActions', () => ({ adoptDetectedTimezone: vi.fn() }))
vi.mock('@/features/reports/Actions/reportActions', () => {
  const none = async () => ({ success: false })
  return {
    getRevenueReport: (p: Params) => getRevenueReport(p),
    getTaxReport: (p: Params) => getTaxReport(p),
    getServiceReport: none,
    getCustomerReport: none,
    getInventoryReport: none,
    getTechnicianReport: none,
    getPartsUsageReport: none,
    getJobAnalyticsReport: none,
    getCustomerRetentionReport: none,
    getPastDueInvoicesReport: none,
    getVehicleReport: none,
    getTechnicianTimeReport: none,
  }
})
vi.mock('@react-pdf/renderer', () => ({ pdf: vi.fn() }))
vi.mock('@/features/reports/Components/ReportPDF', () => ({ ReportPDF: () => null }))
vi.mock('@/features/reports/Components/TaxCharts', () => ({ TaxBarChart: () => null }))
// Two months of days, slow to draw here; the period is picked from the list beside it.
vi.mock('@/components/ui/calendar', () => ({ Calendar: () => null }))

import ReportsClient from '@/app/(authenticated)/reports/reports-client'

const thisYear = `${new Date().getUTCFullYear()}-01-01`
const taxOf = (total: number) => ({
  success: true,
  data: {
    monthly: [],
    byRate: [],
    summary: {
      totalTaxCollected: total,
      totalTaxableAmount: total * 5,
      totalInvoices: 1,
      purchaseTaxOnParts: 0,
      partLinesWithoutPurchaseTax: 0,
    },
  },
})
/** £9,000 for the year to date, £70 for any other period, £8 for completed jobs only. */
const taxFor = (p: Params) => taxOf(p.completedOnly ? 8 : p.startDate === thisYear ? 9000 : 70)

beforeEach(() => {
  getRevenueReport.mockReset().mockResolvedValue({ success: false })
  getTaxReport.mockReset().mockImplementation(async (p: Params) => taxFor(p))
})

async function openTax() {
  await act(async () => {
    render(
      <DateSettingsProvider dateFormat="dd/MM/yyyy" timeFormat="24h" timezone="UTC">
        <ReportsClient currencyCode="GBP" primaryColor="#d97706" organizationName="Test" />
      </DateSettingsProvider>
    )
  })
  expect(await screen.findByText('£9,000.00')).toBeInTheDocument()
}

const click = (text: string | RegExp) =>
  act(async () => void fireEvent.click(screen.getByText(text)))
const tab = (name: string) =>
  act(async () => void fireEvent.mouseDown(screen.getByText(name), { button: 0 }))
async function pickPeriod(preset: string) {
  await click(/\d\d\/\d\d\/\d{4} –/)
  await click(preset)
}

describe('a report tab opened before the period changed', () => {
  it('shows the new period when it is opened again', async () => {
    await openTax()
    await tab('Revenue')
    await pickPeriod('Last year')
    await tab('Tax')

    expect(await screen.findByText('£70.00')).toBeInTheDocument()
    expect(screen.queryByText('£9,000.00')).toBeNull()
  })

  it('counts completed jobs only once that is switched on in another tab', async () => {
    await openTax()
    await tab('Revenue')
    await click('Completed only')
    await tab('Tax')

    expect(await screen.findByText('£8.00')).toBeInTheDocument()
  })

  it('does not put a slow answer for the old period under the new one', async () => {
    let answerOld: (v: unknown) => void = () => undefined
    getTaxReport.mockImplementationOnce(() => new Promise((resolve) => (answerOld = resolve)))
    await act(async () => {
      render(
        <DateSettingsProvider dateFormat="dd/MM/yyyy" timeFormat="24h" timezone="UTC">
          <ReportsClient currencyCode="GBP" primaryColor="#d97706" organizationName="Test" />
        </DateSettingsProvider>
      )
    })
    await pickPeriod('Last year')
    await act(async () => answerOld(taxOf(9000)))

    expect(await screen.findByText('£70.00')).toBeInTheDocument()
    expect(screen.queryByText('£9,000.00')).toBeNull()
  })
})
