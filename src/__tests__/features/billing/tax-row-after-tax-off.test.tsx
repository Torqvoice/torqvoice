/**
 * A workshop turns "Charge tax" off in Settings. A job or quote made before that
 * still has its tax in the total, so the page keeps showing the tax. Hidden, the
 * total was larger than the subtotal with nothing on the screen to say why.
 */
import { render, screen } from '@testing-library/react'
import type { ReactElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { getQuote, getServiceRecord, getDisplaySettings, nothing, Totals } = vi.hoisted(() => ({
  getQuote: vi.fn(),
  getServiceRecord: vi.fn(),
  getDisplaySettings: vi.fn(),
  nothing: async () => ({ success: true, data: [] }),
  // Stands in for the editor: the screen under test is what the page tells it.
  Totals: ({ taxEnabled }: { taxEnabled: boolean }) => (
    <p>{taxEnabled ? 'Tax is shown' : 'Tax is not shown'}</p>
  ),
}))

vi.mock('@/lib/db', () => ({ db: { smsMessage: { findMany: async () => [] } } }))
vi.mock('@/lib/get-auth-context', () => ({ getAuthContext: async () => null }))
vi.mock('@/lib/cached-session', () => ({
  getCachedSession: async () => null,
  getCachedMembership: async () => null,
}))
vi.mock('@/lib/settings-access', () => ({ canOpenAndEditSettings: async () => false }))
vi.mock('@/lib/vehicle-access', () => ({ canEditVehicles: async () => false }))
vi.mock('@/lib/billing-access', () => ({ canTakePayments: async () => false }))
vi.mock('@/components/page-header', () => ({ PageHeader: () => null }))
vi.mock('@/features/settings/Actions/settingsActions', () => ({ getDisplaySettings }))
vi.mock('@/features/labor-presets/Actions/laborPresetActions', () => ({
  getLaborPresetsList: nothing,
}))
vi.mock('@/features/inventory/Actions/inventoryActions', () => ({ getInventoryPartsList: nothing }))
vi.mock('@/features/quotes/Actions/quoteActions', () => ({ getQuote }))
vi.mock('@/features/vehicles/Actions/serviceActions', () => ({ getServiceRecord }))
vi.mock('@/features/vehicles/Actions/findingActions', () => ({ getServiceFindings: nothing }))
vi.mock('@/features/integrations/Actions/integrationActions', () => ({
  getServiceVideoCall: nothing,
}))
vi.mock('@/features/workboard/Actions/workBayActions', () => ({ getWorkBays: nothing }))
vi.mock('@/features/workboard/Actions/technicianActions', () => ({
  getTechnicians: nothing,
  getOrgMembers: nothing,
}))
vi.mock('@/features/time-tracking/Actions/timeClockActions', () => ({ getJobClock: nothing }))
vi.mock('@/features/status-reports/Actions/getStatusReportsForService', () => ({
  getStatusReportsForService: nothing,
}))
vi.mock('@/features/invoice-designer/Actions/documentDesignActions', () => ({
  listDesignOptions: nothing,
}))
vi.mock('@/features/work-order-statuses/Actions/workOrderStatusActions', () => ({
  listWorkOrderStatuses: nothing,
}))
vi.mock('@/features/tire-hotel/Lib/tireHotelSettings', () => ({
  getTireHotelSettings: async () => ({ enabled: false }),
}))

vi.mock('@/features/quotes/Components/QuotePageClient', () => ({ QuotePageClient: Totals }))
vi.mock('@/features/vehicles/Components/service-page/ServicePageClient', () => ({
  ServicePageClient: Totals,
}))

import QuoteDetailPage from '@/app/(authenticated)/quotes/[id]/page'
import { ServiceRecordPage } from '@/features/vehicles/Components/service-page/ServiceRecordPage'

const job = (taxRate: number) => ({
  success: true,
  data: {
    id: 'job-1',
    title: 'Brakes',
    status: 'in_progress',
    vehicleId: null,
    vehicle: null,
    customer: null,
    serviceDate: new Date('2026-06-01T10:00:00Z'),
    createdAt: new Date('2026-06-01T10:00:00Z'),
    concerns: [],
    partItems: [],
    laborItems: [],
    attachments: [],
    payments: [],
    subtotal: 130,
    taxRate,
    taxAmount: 130 * (taxRate / 100),
    totalAmount: 130 * (1 + taxRate / 100),
  },
})
const quote = (taxRate: number) => ({
  success: true,
  data: { id: 'quote-1', vehicleId: null, attachments: [], taxRate },
})

const openJob = async (taxRate: number) => {
  getServiceRecord.mockResolvedValue(job(taxRate))
  render((await ServiceRecordPage({ serviceId: 'job-1' })) as ReactElement)
}
const openQuote = async (taxRate: number) => {
  getQuote.mockResolvedValue(quote(taxRate))
  render((await QuoteDetailPage({ params: Promise.resolve({ id: 'quote-1' }) })) as ReactElement)
}

describe.each([
  ['job', openJob],
  ['quote', openQuote],
])('a %s in a workshop that stopped charging tax', (_name, open) => {
  beforeEach(() => {
    getDisplaySettings.mockResolvedValue({
      success: true,
      data: { 'workshop.taxEnabled': 'false' },
    })
  })

  it('still shows the tax that is in its total', async () => {
    await open(8)
    expect(screen.getByText('Tax is shown')).toBeInTheDocument()
  })

  it('shows no tax when it carries none', async () => {
    await open(0)
    expect(screen.getByText('Tax is not shown')).toBeInTheDocument()
  })
})
