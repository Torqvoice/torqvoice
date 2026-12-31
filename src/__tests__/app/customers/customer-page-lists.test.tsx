/**
 * What a customer's page lists: archived vehicles are there and marked, so a
 * car does not seem to have vanished and get added a second time, and the tab
 * with their jobs is not called "Invoices" before anything was invoiced.
 */
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

const searchParams = vi.hoisted(() => ({ value: '' }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(searchParams.value),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/features/customers/Actions/customerActions', () => ({
  updateServiceRequest: vi.fn(),
  createWorkOrderFromRequest: vi.fn(),
}))
vi.mock('@/features/settings/Actions/timezoneActions', () => ({ adoptDetectedTimezone: vi.fn() }))
vi.mock('@/features/ai/Components/AskAiSheet', () => ({ AskAiSheet: () => null }))
vi.mock('@/features/sms/Components/SmsConversation', () => ({ SmsConversation: () => null }))
vi.mock('@/features/whatsapp/Components/WhatsappConversation', () => ({
  WhatsappConversation: () => null,
}))
vi.mock('@/features/telegram/Components/TelegramConversation', () => ({
  TelegramConversation: () => null,
}))
vi.mock('@/features/customers/Components/CustomerForm', () => ({ CustomerForm: () => null }))
vi.mock('@/features/vehicles/Components/VehicleForm', () => ({ VehicleForm: () => null }))
vi.mock('@/features/sms/Components/SendSmsDialog', () => ({ SendSmsDialog: () => null }))
vi.mock('@/features/telegram/Components/TelegramQrCode', () => ({ TelegramQrCode: () => null }))
vi.mock('@/features/portal/Components/ServiceRequestFiles', () => ({
  ServiceRequestFiles: () => null,
}))

import { CustomerDetailClient } from '@/app/(authenticated)/customers/[id]/customer-detail-client'

const vehicle = (id: string, model: string, isArchived: boolean) => ({
  id,
  make: 'Ford',
  model,
  year: 2019,
  mileage: 96400,
  licensePlate: null,
  isArchived,
  _count: { serviceRecords: 3 },
})
const CUSTOMER = {
  id: 'c1',
  customerNumber: null,
  name: 'Sarah Coleman',
  email: null,
  phone: null,
  address: null,
  company: null,
  taxId: null,
  taxExempt: false,
  reminderOptOut: false,
  laborRate: null,
  invoiceDesignId: null,
  notes: null,
  vehicles: [vehicle('v1', 'F-150', false), vehicle('v2', 'Focus', true)],
}

describe("a customer's page", () => {
  it('marks the archived vehicle, and only that one', () => {
    searchParams.value = ''
    render(<CustomerDetailClient customer={CUSTOMER} />)
    expect(screen.getByRole('button', { name: 'Vehicles (2)' })).toBeInTheDocument()
    expect(screen.getByRole('row', { name: /Focus/ })).toHaveTextContent('Archived')
    expect(screen.getByRole('row', { name: /F-150/ })).not.toHaveTextContent('Archived')
  })

  it('calls the tab with their jobs what is in it', () => {
    searchParams.value = 'tab=invoices'
    render(<CustomerDetailClient customer={CUSTOMER} canReadInvoices />)
    expect(screen.getByRole('button', { name: 'Jobs and invoices (0)' })).toBeInTheDocument()
    expect(screen.getByText('No jobs or invoices for this customer')).toBeInTheDocument()
  })
})
