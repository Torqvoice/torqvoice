/**
 * Create workshop, pressed once. The button came back to life as soon as the
 * workshop was made, while the dashboard was still loading, and a second tap
 * was answered "setup failed" for a workshop that was there. It stays busy
 * until the next page takes over, and comes back when the create failed.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ActionResult } from '@/lib/with-auth'

const createOnboardingOrg = vi.fn<() => Promise<ActionResult<{ organizationId: string }>>>()
const router = { push: vi.fn(), refresh: vi.fn() }

vi.mock('next/navigation', () => ({ useRouter: () => router }))
vi.mock('@/features/onboarding/Actions/createOnboardingOrg', () => ({
  createOnboardingOrg: () => createOnboardingOrg(),
}))
vi.mock('@/lib/analytics', () => ({
  track: vi.fn(),
  registerAnalyticsProperties: vi.fn(),
  unregisterAnalyticsProperties: vi.fn(),
}))
vi.mock('@/components/auth-logo', () => ({ AuthLogo: () => null }))
vi.mock('@/features/onboarding/Components/setup/SetupPreview', () => ({
  SetupPreview: () => null,
}))
vi.mock('@/features/onboarding/Components/setup/useScreenLanguage', () => ({
  useScreenLanguage: () => ({ pending: false, switchTo: vi.fn() }),
}))
// The steps before the last are not what is under test: one field, one button.
vi.mock('@/features/onboarding/Components/setup/StepWorkshop', () => ({
  StepWorkshop: ({ onName }: { onName: (name: string) => void }) => (
    <input aria-label="name" onChange={(e) => onName(e.target.value)} />
  ),
}))
vi.mock('@/features/onboarding/Components/setup/StepReady', () => ({ StepReady: () => null }))

import { GlassModal, useGlassModal } from '@/components/glass-modal'
import { SetupWizard } from '@/features/onboarding/Components/setup/SetupWizard'

const createButton = () => screen.getByRole('button', { name: 'Create workshop' })

function openReady() {
  render(
    <>
      <SetupWizard />
      <GlassModal />
    </>
  )
  fireEvent.change(screen.getByLabelText('name'), { target: { value: 'ZZ Test Garage' } })
  fireEvent.click(screen.getByRole('button', { name: /skip/i }))
}

/** A press as the browser makes it: a disabled button submits nothing. */
async function pressCreate() {
  await act(async () => {
    fireEvent.click(createButton())
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  window.scrollTo = vi.fn() as typeof window.scrollTo
})

afterEach(() => {
  useGlassModal.setState({ isOpen: false })
})

describe('Create workshop', () => {
  it('makes one call when pressed again before the dashboard has loaded', async () => {
    createOnboardingOrg.mockResolvedValue({ success: true, data: { organizationId: 'org-1' } })
    openReady()

    await pressCreate()
    expect(router.push).toHaveBeenCalledWith('/')
    expect(createButton()).toBeDisabled()

    await pressCreate()
    expect(createOnboardingOrg).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('can be pressed again after the server refused', async () => {
    createOnboardingOrg.mockResolvedValue({ success: false, error: 'Nope' })
    openReady()

    await pressCreate()
    expect(await screen.findByText('Nope')).toBeInTheDocument()
    act(() => useGlassModal.getState().close())
    await waitFor(() => expect(createButton()).toBeEnabled())

    await pressCreate()
    expect(createOnboardingOrg).toHaveBeenCalledTimes(2)
    expect(router.push).not.toHaveBeenCalled()
  })

  it('can be pressed again after the call never reached the server', async () => {
    createOnboardingOrg.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    createOnboardingOrg.mockResolvedValueOnce({ success: true, data: { organizationId: 'org-1' } })
    openReady()

    await pressCreate()
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    act(() => useGlassModal.getState().close())
    await waitFor(() => expect(createButton()).toBeEnabled())

    await pressCreate()
    expect(router.push).toHaveBeenCalledWith('/')
    expect(createButton()).toBeDisabled()
  })

  it('opens the workshop when the answer to the first press was lost on the way back', async () => {
    createOnboardingOrg.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    createOnboardingOrg.mockResolvedValueOnce({
      success: false,
      error: 'You already belong to an organization',
    })
    openReady()

    await pressCreate()
    act(() => useGlassModal.getState().close())
    await waitFor(() => expect(createButton()).toBeEnabled())

    await pressCreate()
    expect(router.push).toHaveBeenCalledWith('/')
    expect(createButton()).toBeDisabled()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})
