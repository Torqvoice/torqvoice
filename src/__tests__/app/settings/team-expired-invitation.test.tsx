/**
 * An invitation that ran out stays on the team page, marked, with a button in
 * words that sends it again; and when that mail cannot go out, the page says
 * which kind of trouble it is.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfirmProvider } from '@/components/confirm-dialog'
import { TooltipProvider } from '@/components/ui/tooltip'

const router = { refresh: vi.fn(), push: vi.fn() }
const resendInvitation = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => router }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/features/team/Actions/resendInvitation', () => ({
  resendInvitation: (input: unknown) => resendInvitation(input),
}))
vi.mock('@/features/team/Actions/removeTechnicianAccess', () => ({
  removeTechnicianAccess: vi.fn(),
}))
vi.mock('@/features/team/Actions/setMemberTechnician', () => ({ setMemberTechnician: vi.fn() }))
vi.mock('@/features/team/Actions/teamActions', () => ({
  createOrganization: vi.fn(),
  removeMember: vi.fn(),
}))
vi.mock('@/features/team/Actions/cancelInvitation', () => ({ cancelInvitation: vi.fn() }))
vi.mock('@/features/team/Actions/createRole', () => ({ createRole: vi.fn() }))
vi.mock('@/features/team/Actions/updateRole', () => ({ updateRole: vi.fn() }))
vi.mock('@/features/team/Actions/deleteRole', () => ({ deleteRole: vi.fn() }))
vi.mock('@/features/team/Actions/assignRole', () => ({ assignRole: vi.fn() }))
vi.mock('@/features/team/Actions/createDefaultRoles', () => ({ createDefaultRoles: vi.fn() }))
vi.mock('@/features/workboard/Actions/technicianActions', () => ({ deleteTechnician: vi.fn() }))
vi.mock('@/components/upgrade-gate', () => ({ handleGated: () => false }))
vi.mock('@/features/team/Components/AddPersonDialog', () => ({ AddPersonDialog: () => null }))
vi.mock('@/features/team/Components/AppSetupCodeDialog', () => ({
  AppSetupCodeDialog: () => null,
}))
vi.mock('@/features/team/Components/GiveAppDialog', () => ({ GiveAppDialog: () => null }))

import { TeamSettings } from '@/app/(authenticated)/settings/team/team-settings'
import { INVITATION_ERRORS } from '@/features/team/Lib/invitationErrors'

function renderPage() {
  render(
    <TooltipProvider>
      <ConfirmProvider>
        <TeamSettings
          organization={{ id: 'org-1', name: 'Bergen Auto', members: [] }}
          viewer={{ userId: 'owner-user', role: 'owner', isAdmin: true }}
          pendingInvitations={[
            {
              id: 'inv-late',
              email: 'late@example.com',
              role: 'member',
              roleId: null,
              customRole: null,
              createdAt: new Date('2026-01-01'),
              expiresAt: new Date('2026-01-08'),
              expired: true,
            },
          ]}
        />
      </ConfirmProvider>
    </TooltipProvider>
  )
}

beforeEach(() => vi.clearAllMocks())

describe('an invitation that ran out', () => {
  it('is marked, and is sent again from a button that says so', async () => {
    resendInvitation.mockResolvedValue({ success: true })
    renderPage()
    expect(screen.getByText('Expired')).toBeInTheDocument()
    expect(screen.queryByText('Pending')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Send the invitation again' }))
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('Invitation sent again to late@example.com')
    )
    expect(resendInvitation).toHaveBeenCalledWith({ invitationId: 'inv-late' })
  })

  it('leads to the email settings when email was never set up', async () => {
    resendInvitation.mockResolvedValue({ success: false, error: INVITATION_ERRORS.emailNotSetUp })
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Send the invitation again' }))
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'Email is not set up yet, so the invitation could not be sent.',
        { action: expect.objectContaining({ label: 'Set up email' }) }
      )
    )
  })
})
