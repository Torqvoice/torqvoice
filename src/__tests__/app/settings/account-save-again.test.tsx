/**
 * Saving the profile with an email address somebody else has.
 *
 * The refusal was shown, and the Save button then span forever: the only way
 * to correct the address and save was to reload the page.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const updateUser = vi.hoisted(() => vi.fn())
const requestEmailChange = vi.hoisted(() => vi.fn())
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }))

vi.mock('sonner', () => ({ toast }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
vi.mock('@/lib/auth-client', () => ({
  useSession: () => ({ data: { user: { name: 'Petter', email: 'petter@example.com' } } }),
  authClient: {
    updateUser,
    changePassword: vi.fn(),
    signOut: vi.fn(),
    sendVerificationEmail: vi.fn(),
    twoFactor: { enable: vi.fn(), disable: vi.fn(), verifyTotp: vi.fn() },
  },
}))
vi.mock('@/features/settings/Actions/setAccountPassword', () => ({ setAccountPassword: vi.fn() }))
vi.mock('@/features/settings/Actions/accountActions', () => ({ requestEmailChange }))
vi.mock('@/app/(authenticated)/(own-settings)/settings/account/signed-in-devices', () => ({
  SignedInDevices: () => null,
}))
vi.mock('@/features/signatures/Components/SignatureCard', () => ({ SignatureCard: () => null }))
vi.mock('@/features/settings/Components/passkey-settings', () => ({ PasskeySettings: () => null }))
vi.mock('qrcode.react', () => ({ QRCodeSVG: () => null }))

import { ViewerRightsProvider } from '@/components/viewer-rights-context'
import type { GrantedRights } from '@/lib/permissions'
import { AccountSettings } from '@/app/(authenticated)/(own-settings)/settings/account/account-settings'

const show = (granted?: GrantedRights) =>
  render(
    <ViewerRightsProvider granted={granted}>
      <AccountSettings
        twoFactorEnabled={false}
        emailVerified
        emailVerificationRequired={false}
        hasPassword
        devices={[]}
        signature={null}
      />
    </ViewerRightsProvider>
  )

beforeEach(() => {
  vi.clearAllMocks()
  updateUser.mockResolvedValue({ data: {}, error: null })
})

const save = () => screen.getByRole('button', { name: 'Save Profile' })

describe('a profile that could not be saved', () => {
  beforeEach(() => {
    show()
  })

  it('can be corrected and saved again after a refused email address', async () => {
    requestEmailChange.mockResolvedValueOnce({ success: false, error: 'Email is already in use' })
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'taken@example.com' } })
    fireEvent.click(save())
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Email is already in use'))
    expect(save()).toBeEnabled()

    requestEmailChange.mockResolvedValueOnce({ success: true, data: { sent: false } })
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'free@example.com' } })
    fireEvent.click(save())
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
  })

  it('can be saved again after a refused name', async () => {
    updateUser.mockResolvedValueOnce({ data: null, error: { message: 'Session expired' } })
    fireEvent.click(save())
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Session expired'))
    expect(save()).toBeEnabled()
  })
})

describe('somebody without settings access', () => {
  it('changes their name, and reads who to ask about the email address', async () => {
    show([{ action: 'update', subject: 'services' }])
    expect(screen.getByLabelText('Email')).toBeDisabled()
    expect(screen.getByLabelText('Email')).toHaveAccessibleDescription(
      'Your role does not let you do this. Ask the owner or an admin at your workshop.'
    )

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Petter Lie' } })
    fireEvent.click(save())
    await waitFor(() => expect(updateUser).toHaveBeenCalledWith({ name: 'Petter Lie' }))
    expect(requestEmailChange).not.toHaveBeenCalled()
  })
})
