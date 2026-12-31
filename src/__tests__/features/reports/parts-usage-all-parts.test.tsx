/**
 * The parts usage report lists every part that was used.
 *
 * It stopped at the 20 used most often and said nothing about it, while the
 * totals above counted them all: the list never added up to its own total, on
 * the screen, in the PDF or in the CSV file.
 */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams('tab=parts'),
  usePathname: () => '/reports',
}))
vi.mock('@/features/settings/Actions/timezoneActions', () => ({ adoptDetectedTimezone: vi.fn() }))
vi.mock('@/lib/cached-session', () => ({
  getCachedSession: vi.fn(),
  getCachedMembership: vi.fn(),
}))
vi.mock('@/lib/workshop-timezone', () => ({ workshopTimeZone: async () => 'UTC' }))
vi.mock('@/lib/db', () => ({
  db: { user: { findUnique: vi.fn() }, servicePart: { findMany: vi.fn() } },
}))
vi.mock('@react-pdf/renderer', () => ({ pdf: vi.fn() }))
vi.mock('@/features/reports/Components/ReportPDF', () => ({ ReportPDF: () => null }))
vi.mock('@/features/reports/Components/PartsCharts', () => ({ PartsDonut: () => null }))

import ReportsClient from '@/app/(authenticated)/reports/reports-client'
import { DateSettingsProvider } from '@/components/date-settings-context'
import { getPartsUsageReport } from '@/features/reports/Actions/reportActions'
import { getCachedMembership, getCachedSession } from '@/lib/cached-session'
import { db } from '@/lib/db'

beforeEach(() => {
  vi.mocked(getCachedSession).mockResolvedValue({
    session: { activeOrganizationId: 'org-1' },
    user: { id: 'u1', role: 'user' },
  } as any)
  vi.mocked(getCachedMembership).mockResolvedValue({
    organizationId: 'org-1',
    role: 'owner',
    roleId: null,
    customRole: null,
  } as any)
  vi.mocked(db.user.findUnique).mockResolvedValue({ isSuperAdmin: false } as any)
  vi.mocked(db.servicePart.findMany).mockResolvedValue(
    Array.from({ length: 23 }, (_, i) => ({
      name: `Part ${i + 1}`,
      partNumber: null,
      quantity: 1,
      total: 10,
      taxable: true,
      unitCost: 4,
      serviceRecord: { taxRate: 0, taxInclusive: false, subtotal: 10, discountAmount: 0 },
    })) as any
  )
})

it('adds up to the totals above it', async () => {
  const { data } = await getPartsUsageReport({ startDate: '2026-12-01', endDate: '2026-12-31' })

  expect(data?.totalPartsRevenue).toBe(230)
  expect(data?.parts.reduce((sum, p) => sum + p.totalRevenue, 0)).toBe(230)
})

it('shows the rest of the parts on the next page', async () => {
  await act(async () => {
    render(
      <DateSettingsProvider dateFormat="dd/MM/yyyy" timeFormat="24h" timezone="UTC">
        <ReportsClient currencyCode="GBP" primaryColor="#d97706" organizationName="Test" />
      </DateSettingsProvider>
    )
  })
  expect(await screen.findByText('Part 20')).toBeInTheDocument()
  expect(screen.queryByText('Part 21')).toBeNull()
  expect(screen.getByText('1–20 / 23')).toBeInTheDocument()

  await act(async () => void fireEvent.click(screen.getByLabelText('Next page')))
  expect(screen.getByText('Part 23')).toBeInTheDocument()
  expect(screen.getByText('21–23 / 23')).toBeInTheDocument()
})

it('counts parts of a cancelled job as used, not as money, and says so', async () => {
  const line = (status: string) => ({
    name: 'Brake pads',
    partNumber: null,
    quantity: 2,
    total: 100,
    taxable: true,
    unitCost: 30,
    serviceRecord: { status, taxRate: 0, taxInclusive: false, subtotal: 100, discountAmount: 0 },
  })
  vi.mocked(db.servicePart.findMany).mockResolvedValue([
    line('completed'),
    line('cancelled'),
  ] as any)

  const { data } = await getPartsUsageReport({ startDate: '2026-12-01', endDate: '2026-12-31' })
  expect(data).toMatchObject({
    totalPartsUsed: 4,
    totalPartsRevenue: 100,
    totalPartsCost: 60,
    totalPartsNetProfit: 40,
  })

  await act(async () => {
    render(
      <DateSettingsProvider dateFormat="dd/MM/yyyy" timeFormat="24h" timezone="UTC">
        <ReportsClient currencyCode="GBP" primaryColor="#d97706" organizationName="Test" />
      </DateSettingsProvider>
    )
  })
  expect(await screen.findByText(/^Parts on cancelled jobs count as used/)).toBeInTheDocument()
})
