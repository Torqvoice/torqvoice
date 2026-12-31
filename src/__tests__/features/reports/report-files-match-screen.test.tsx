/**
 * The PDF and CSV of a report say what the screen says.
 *
 * The files printed the stored words ("in-progress", "repair") where the
 * screen had "In Progress" and "Repair", and amounts with the currency's
 * symbol in a workshop that chose its code.
 */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { pdf, search } = vi.hoisted(() => ({
  pdf: vi.fn((_: { props: Record<string, any> }) => ({ toBlob: async () => new Blob([]) })),
  search: { value: '' },
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(search.value),
  usePathname: () => '/reports',
}))
vi.mock('@/features/settings/Actions/timezoneActions', () => ({ adoptDetectedTimezone: vi.fn() }))
vi.mock('@react-pdf/renderer', () => ({ pdf }))
vi.mock('@/features/reports/Components/ReportPDF', () => ({ ReportPDF: () => null }))
vi.mock('@/features/reports/Components/ServiceCharts', () => ({
  ServiceStatusChart: ({ data }: any) => data.map((d: any) => <p key={d.status}>{d.status}</p>),
  ServiceTypeDonut: () => null,
}))
vi.mock('@/features/reports/Actions/reportActions', () => {
  const none = async () => ({ success: false })
  const invoice = {
    customerCompany: null,
    vehicle: null,
    invoiceNumber: '1',
    totalAmount: 200,
    amountPaid: 0,
    amountDue: 200,
    dueDate: '2026-01-05',
  }
  return {
    getRevenueReport: none,
    getTaxReport: none,
    getServiceReport: async () => ({
      success: true,
      data: {
        totalServices: 5,
        byStatus: [
          { status: 'in-progress', count: 1 },
          { status: 'in_progress', count: 1 },
          { status: 'waiting-parts', count: 3 },
        ],
        byType: [{ type: 'repair', count: 5 }],
      },
    }),
    getCustomerReport: none,
    getInventoryReport: none,
    getTechnicianReport: none,
    getPartsUsageReport: none,
    getJobAnalyticsReport: none,
    getCustomerRetentionReport: none,
    getPastDueInvoicesReport: async () => ({
      success: true,
      data: {
        summary: { totalPastDue: 2, totalAmountDue: 400, over30: 1, over60: 1, over90: 1 },
        invoices: [
          { ...invoice, id: 'a', customerName: 'Anna', daysPastDue: 5 },
          { ...invoice, id: 'b', customerName: 'Bo', daysPastDue: 120 },
        ],
      },
    }),
    getVehicleReport: none,
    getTechnicianTimeReport: none,
  }
})

import ReportsClient from '@/app/(authenticated)/reports/reports-client'
import { CurrencySettingsProvider } from '@/components/currency-settings-context'
import { DateSettingsProvider } from '@/components/date-settings-context'

let files: string[] = []
const RealBlob = globalThis.Blob

beforeEach(() => {
  files = []
  pdf.mockClear()
  vi.stubGlobal(
    'Blob',
    class extends RealBlob {
      constructor(parts: string[], options?: BlobPropertyBag) {
        super(parts, options)
        files.push(parts.join(''))
      }
    }
  )
  Element.prototype.scrollIntoView = vi.fn()
  URL.createObjectURL = vi.fn(() => 'blob:x')
  URL.revokeObjectURL = vi.fn()
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockReturnValue(undefined)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function open(query: string) {
  search.value = query
  await act(async () => {
    render(
      <CurrencySettingsProvider currencyCode="NOK" currencyFormat="code">
        <DateSettingsProvider dateFormat="dd/MM/yyyy" timeFormat="24h" timezone="UTC">
          <ReportsClient currencyCode="NOK" primaryColor="#d97706" organizationName="Test" />
        </DateSettingsProvider>
      </CurrencySettingsProvider>
    )
  })
}
const press = (name: string) =>
  act(async () => void fireEvent.click(screen.getByRole('button', { name })))
/** The rows of the CSV file that was saved, headings left out. */
const csvRows = () => files[0].trim().split('\r\n').slice(1)
/** What the PDF was drawn from. */
const printed = () => pdf.mock.calls[0][0].props

describe('the services report', () => {
  it('has the same words on the screen, in the CSV and in the PDF', async () => {
    await open('tab=services')
    expect(await screen.findByText('In Progress')).toBeInTheDocument()

    await press('CSV')
    expect(csvRows()).toEqual(['Status,In Progress,2', 'Status,Waiting Parts,3', 'Type,Repair,5'])

    await press('PDF')
    expect(printed().serviceData.byStatus[0].status).toBe('In Progress')
    expect(printed().serviceData.byType[0].type).toBe('Repair')
  })

  it('prints amounts the way the workshop chose to show its currency', async () => {
    await open('tab=services')
    await press('PDF')
    expect(printed().currencyFormat).toBe('code')
  })
})

describe('the past due invoices', () => {
  it('leave out of the files what was filtered out of the list', async () => {
    await open('tab=financial&subtab=past-due-invoices')
    const age = screen
      .getAllByRole('combobox')
      .find((box) => /Past Due$/.test(box.textContent ?? ''))
    await act(async () => void fireEvent.keyDown(age as HTMLElement, { key: 'Enter' }))
    await act(async () => {
      fireEvent.keyDown(screen.getByRole('option', { name: '90+ Days' }), { key: 'Enter' })
    })
    expect(screen.queryByText('Anna')).toBeNull()

    await press('CSV')
    expect(csvRows()).toHaveLength(1)
    expect(csvRows()[0]).toMatch(/^Bo,/)

    await press('PDF')
    expect(printed().pastDueData.invoices).toHaveLength(1)
    expect(printed().labels.pastDueSection).toBe('Past Due Invoices · 90+ Days')
  })
})

it('dates a report that has no period today, not over the period of another tab', async () => {
  await open('tab=financial&subtab=past-due-invoices')
  await press('PDF')
  const today = new Date().toISOString().slice(0, 10).split('-').reverse().join('/')
  expect(printed().dateRange).toBe(today)
})
