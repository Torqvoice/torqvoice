/**
 * What the team page offers each person who can open it. The server's rule
 * decides who may change whom, and the page offers exactly that: an admin was
 * told to give people a role and had no way to do it, and nobody should be
 * shown a choice that would be refused.
 */
import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfirmProvider } from '@/components/confirm-dialog'
import { TooltipProvider } from '@/components/ui/tooltip'

const router = { refresh: vi.fn(), push: vi.fn() }
vi.mock('next/navigation', () => ({ useRouter: () => router }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/features/team/Actions/resendInvitation', () => ({
  resendInvitation: vi.fn(),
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

Element.prototype.scrollIntoView = () => undefined
Element.prototype.hasPointerCapture = () => false

type Viewer = { userId: string; role: string; isAdmin: boolean }
const VIEWERS = {
  owner: { userId: 'u-owner', role: 'owner', isAdmin: true },
  admin: { userId: 'u-admin', role: 'admin', isAdmin: true },
  fullAccess: { userId: 'u-full', role: 'member', isAdmin: true },
  settingsReader: { userId: 'u-reader', role: 'member', isAdmin: false },
} satisfies Record<string, Viewer>

const person = (id: string, name: string, role: string, roleId: string | null = null) => ({
  id: `m-${id}`,
  role,
  roleId,
  customRoleName: ROLES.find((r) => r.id === roleId)?.name ?? null,
  user: { id: `u-${id}`, name, email: `${id}@example.com` },
})
const ROLES = [
  { id: 'desk', name: 'Front desk', isAdmin: false, permissions: [], memberCount: 2 },
  { id: 'full', name: 'Manager', isAdmin: true, permissions: [], memberCount: 1 },
]

function renderFor(viewer: Viewer) {
  const props = {
    organization: {
      id: 'org-1',
      name: 'Bergen Auto',
      members: [
        person('owner', 'Olga Owner', 'owner'),
        person('admin', 'Adam Admin', 'admin'),
        person('full', 'Fay Full', 'member', 'full'),
        person('kari', 'Kari Desk', 'member', 'desk'),
        person('nils', 'Nils New', 'member'),
      ],
    },
    viewer,
    roles: ROLES,
  }
  render(
    <TooltipProvider>
      <ConfirmProvider>
        <TeamSettings {...(props as unknown as Parameters<typeof TeamSettings>[0])} />
      </ConfirmProvider>
    </TooltipProvider>
  )
}

const card = (name: string) => {
  const found = screen.getAllByTestId('team-member').find((row) => row.textContent?.includes(name))
  if (!found) throw new Error(`${name} is not on the page`)
  return within(found)
}
const menuFor = (name: string) => card(name).queryByRole('combobox')
async function choicesFor(name: string) {
  fireEvent.keyDown(menuFor(name) as HTMLElement, { key: 'Enter' })
  return (await screen.findAllByRole('option')).map((option) => option.textContent)
}

beforeEach(() => vi.clearAllMocks())

describe('changing what a colleague is', () => {
  it('the owner may, for everybody but themselves, and may make an admin', async () => {
    renderFor(VIEWERS.owner)
    expect(menuFor('Olga Owner')).toBeNull()
    for (const name of ['Adam Admin', 'Fay Full', 'Kari Desk']) expect(menuFor(name)).not.toBeNull()
    expect(await choicesFor('Kari Desk')).toEqual(['Admin', 'Front desk', 'Manager', 'No role'])
  })

  it.each([
    'admin',
    'fullAccess',
  ] as const)('%s may, but not for an admin, the owner or themselves, and not to admin', async (who) => {
    renderFor(VIEWERS[who])
    for (const name of ['Olga Owner', 'Adam Admin', 'Fay Full']) {
      expect(menuFor(name), name).toBeNull()
    }
    expect(menuFor('Nils New')).not.toBeNull()
    expect(await choicesFor('Kari Desk')).toEqual(['Front desk', 'No role'])
  })

  it('somebody who may only read settings sees what people are', () => {
    renderFor(VIEWERS.settingsReader)
    expect(screen.queryByRole('combobox')).toBeNull()
    expect(card('Nils New').getByText('No role')).toBeInTheDocument()
    expect(card('Kari Desk').getByText('Front desk')).toBeInTheDocument()
  })
})

describe('the roles themselves', () => {
  it.each(['owner', 'admin'] as const)('%s may change and delete them', (who) => {
    renderFor(VIEWERS[who])
    expect(screen.getAllByRole('button', { name: 'Delete Role' })).toHaveLength(2)
  })

  it.each(['fullAccess', 'settingsReader'] as const)('%s may not', (who) => {
    renderFor(VIEWERS[who])
    expect(screen.queryByRole('button', { name: 'Delete Role' })).toBeNull()
  })

  it('says how many people lose their access when one is deleted', async () => {
    renderFor(VIEWERS.owner)
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete Role' })[0])
    const question = await screen.findByRole('alertdialog')
    expect(question).toHaveTextContent('Front desk')
    expect(question).toHaveTextContent('2')
  })
})
