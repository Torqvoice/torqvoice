/**
 * The PDF button on Technicians > Clocked time prints the report on screen.
 * It printed the Overview's jobs and revenue instead, or a file with no pages
 * when the Overview had not been opened.
 */
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { DateSettingsProvider } from '@/components/date-settings-context'

const { pdf, overview, clocked } = vi.hoisted(() => ({
  pdf: vi.fn(),
  overview: {
    technicians: [
      {
        techName: 'Alex',
        jobCount: 3,
        totalRevenue: 900,
        avgRevenue: 300,
        totalLaborHours: 6,
        avgHours: 2,
      },
    ],
    totalJobs: 3,
    totalRevenue: 900,
  },
  clocked: {
    technicians: [
      {
        technicianId: 'tech-1',
        techName: 'Alex',
        color: '#3b82f6',
        clockedMinutes: 300,
        billedHours: 6,
        efficiency: 120,
        jobsClocked: 3,
      },
    ],
    totalClockedMinutes: 300,
    totalBilledHours: 6,
    efficiency: 120,
  },
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams('tab=technicians&subtab=overview'),
  usePathname: () => '/reports',
}))
vi.mock('@/features/settings/Actions/timezoneActions', () => ({ adoptDetectedTimezone: vi.fn() }))
vi.mock('@/features/reports/Actions/reportActions', () => ({
  getTechnicianReport: async () => ({ success: true, data: overview }),
  getTechnicianTimeReport: async () => ({ success: true, data: clocked }),
}))
vi.mock('@react-pdf/renderer', () => ({ pdf }))
vi.mock('@/features/reports/Components/ReportPDF', () => ({ ReportPDF: () => null }))
// The charts measure their box, which jsdom cannot.
vi.mock('@/features/reports/Components/TechnicianCharts', () => ({
  TechnicianBarChart: () => null,
  TechnicianTimeChart: () => null,
}))

import ReportsClient from '@/app/(authenticated)/reports/reports-client'

beforeEach(() => {
  pdf.mockReset().mockReturnValue({ toBlob: async () => new Blob(['pdf']) })
  URL.createObjectURL = vi.fn(() => 'blob:report')
  URL.revokeObjectURL = vi.fn()
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockReturnValue(undefined)
})

it('prints the sub-tab that is open, not the one beside it', async () => {
  await act(async () => {
    render(
      <DateSettingsProvider dateFormat="dd/MM/yyyy" timeFormat="24h" timezone="Pacific/Auckland">
        <ReportsClient currencyCode="GBP" primaryColor="#d97706" organizationName="Test" />
      </DateSettingsProvider>
    )
  })

  await userEvent.click(await screen.findByRole('button', { name: 'PDF' }))
  await waitFor(() => expect(pdf).toHaveBeenCalledTimes(1))
  expect(pdf.mock.calls[0][0].props).toMatchObject({ technicianData: overview })
  expect(pdf.mock.calls[0][0].props.technicianTimeData).toBeUndefined()

  await userEvent.click(screen.getByRole('tab', { name: 'Clocked time' }))
  await screen.findByText('Clocked against billed')
  await userEvent.click(screen.getByRole('button', { name: 'PDF' }))
  await waitFor(() => expect(pdf).toHaveBeenCalledTimes(2))
  expect(pdf.mock.calls[1][0].props).toMatchObject({ technicianTimeData: clocked })
  expect(pdf.mock.calls[1][0].props.technicianData).toBeUndefined()
})
