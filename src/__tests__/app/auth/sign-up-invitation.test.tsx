/**
 * An invitation link, opened in every state it can be in. It used to say
 * nothing: a link that had run out still took a name and a password, one
 * opened while a colleague was signed in showed the colleague's work, and a
 * person who had an account was told to go and ask for an invitation.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const router = { push: vi.fn(), refresh: vi.fn() }
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`)
  },
}))
vi.mock('@/components/auth/locale-switcher', () => ({ LocaleSwitcher: () => null }))
vi.mock('@/lib/page-title', () => ({ titleFrom: vi.fn() }))
vi.mock('@/lib/features', () => ({
  isCloudMode: () => false,
  organizationAllowance: vi.fn(async () => ({ allowed: true })),
}))
vi.mock('@/features/onboarding/Components/setup/SetupWizard', () => ({
  SetupWizard: () => <p>setup wizard</p>,
}))
vi.mock('@/lib/auth-providers', () => ({ isGoogleSignInEnabled: () => false }))
vi.mock('@/lib/cached-session', () => ({ getCachedSession: vi.fn() }))
vi.mock('@/lib/db', () => ({
  db: {
    systemSetting: { findUnique: vi.fn(async () => null) },
    teamInvitation: { findUnique: vi.fn() },
    organizationMember: { findFirst: vi.fn(async () => null) },
  },
}))
const signUpEmail = vi.fn()
const signOut = vi.fn(async () => ({}))
vi.mock('@/lib/auth-client', () => ({
  signIn: { social: vi.fn() },
  signUp: { email: (input: unknown) => signUpEmail(input) },
  signOut: () => signOut(),
}))
vi.mock('@/lib/analytics', () => ({ track: vi.fn(), resetAnalytics: vi.fn() }))
const acceptInvitation = vi.fn()
vi.mock('@/features/team/Actions/acceptInvitation', () => ({
  acceptInvitation: (input: unknown) => acceptInvitation(input),
}))

import SignUpPage from '@/app/(public)/auth/sign-up/page'
import OnboardingPage from '@/app/(public)/onboarding/page'
import { getCachedSession } from '@/lib/cached-session'
import { db } from '@/lib/db'

const DAY = 24 * 60 * 60 * 1000
const LIVE = {
  email: 'kari@example.com',
  status: 'pending',
  expiresAt: new Date(Date.now() + DAY),
  organization: { name: 'Bergen Auto' },
}

function given(invitation: object | null, signedInAs?: string) {
  vi.mocked(db.teamInvitation.findUnique).mockResolvedValue(invitation as never)
  vi.mocked(getCachedSession).mockResolvedValue(
    (signedInAs ? { user: { id: 'u1', email: signedInAs } } : null) as never
  )
}
const open = async (query: Record<string, string | string[]> = { invite: 'tok-1' }) =>
  render(await SignUpPage({ searchParams: Promise.resolve(query) }))

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(db.systemSetting.findUnique).mockResolvedValue(null)
})

describe('an invitation link, signed out', () => {
  it('says which workshop it is and holds the invited address', async () => {
    given(LIVE)
    await open()
    expect(screen.getByRole('heading', { name: 'Join Bergen Auto' })).toBeInTheDocument()
    expect(screen.getByLabelText('Email')).toHaveValue('kari@example.com')
    expect(screen.getByLabelText('Email')).toHaveAttribute('readonly')
  })

  it('opens while registration is closed', async () => {
    given(LIVE)
    vi.mocked(db.systemSetting.findUnique).mockResolvedValue({ value: 'true' } as never)
    await open()
    expect(screen.getByRole('button', { name: 'Create Account & Join Team' })).toBeInTheDocument()
  })

  it('keeps the invitation on the way to sign-in', async () => {
    given(LIVE)
    await open()
    expect(screen.getByRole('link', { name: 'Sign In' })).toHaveAttribute(
      'href',
      `/auth/sign-in?redirect=${encodeURIComponent('/auth/sign-up?invite=tok-1')}`
    )
  })

  it('does not carry a destination on another site along', async () => {
    given(LIVE)
    await open({ invite: 'tok-1', redirect: 'https://evil.example/x' })
    expect(screen.getByRole('link', { name: 'Sign In' }).getAttribute('href')).not.toContain('evil')
  })

  it('asks for nothing when it has run out, and says who to ask', async () => {
    given({ ...LIVE, expiresAt: new Date(Date.now() - DAY) })
    await open()
    expect(screen.getByRole('heading', { name: 'This invitation has run out' })).toBeInTheDocument()
    expect(screen.getByText('Ask Bergen Auto to send it again.')).toBeInTheDocument()
    expect(screen.queryByLabelText('Full Name')).toBeNull()
    expect(document.body).not.toHaveTextContent('kari@example.com')
  })

  it.each([
    ['nobody issued', null],
    ['the workshop took back', { ...LIVE, status: 'cancelled' }],
  ])('gives away nothing for a link %s', async (_case, invitation) => {
    given(invitation)
    await open()
    expect(screen.getByRole('heading', { name: 'This link does not work' })).toBeInTheDocument()
    expect(document.body).not.toHaveTextContent('Bergen Auto')
    expect(document.body).not.toHaveTextContent('kari@example.com')
    expect(screen.queryByLabelText('Full Name')).toBeNull()
  })

  it('sends somebody who used it before to sign-in', async () => {
    given({ ...LIVE, status: 'accepted' })
    await open()
    expect(
      screen.getByRole('heading', { name: 'This invitation has already been used' })
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Sign In' })).toHaveAttribute('href', '/auth/sign-in')
    expect(document.body).not.toHaveTextContent('kari@example.com')
  })
})

describe('an invitation link, signed in', () => {
  it('joins with one button as the person invited, and only then', async () => {
    given(LIVE, 'Kari@Example.com')
    acceptInvitation.mockResolvedValue({ success: true })
    await open({ invite: 'tok-1', redirect: '/vehicles' })
    expect(acceptInvitation).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Join the workshop' }))
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/vehicles'))
    expect(acceptInvitation).toHaveBeenCalledWith({ token: 'tok-1' })
  })

  it('says so when joining is refused', async () => {
    given(LIVE, 'kari@example.com')
    acceptInvitation.mockResolvedValue({ success: false, error: 'This invitation has expired' })
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Join the workshop' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to accept invitation')
    expect(router.push).not.toHaveBeenCalled()
  })

  it('tells a colleague whose it is, and lets them switch', async () => {
    given(LIVE, 'ola@example.com')
    await open()
    expect(
      screen.getByText(
        'This invitation is for kari@example.com, but you are signed in as ola@example.com.'
      )
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Join the workshop' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Sign out and continue' }))
    await waitFor(() => expect(router.refresh).toHaveBeenCalled())
    expect(signOut).toHaveBeenCalled()
  })

  it('goes on into the app when they have joined with it already', async () => {
    given({ ...LIVE, status: 'accepted' }, 'kari@example.com')
    await expect(open()).rejects.toThrow('REDIRECT /')
  })
})

describe('signing up from an invitation', () => {
  function fill() {
    fireEvent.change(screen.getByLabelText('Full Name'), { target: { value: 'Kari' } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'a-long-password' } })
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: 'Create Account & Join Team' }))
  }

  it('offers a sign-in that comes back here when they have an account', async () => {
    given(LIVE)
    signUpEmail.mockResolvedValue({ error: { code: 'USER_ALREADY_EXISTS', message: 'exists' } })
    await open()
    fill()
    expect(await screen.findByRole('link', { name: 'Sign in instead' })).toHaveAttribute(
      'href',
      `/auth/sign-in?redirect=${encodeURIComponent('/auth/sign-up?invite=tok-1')}`
    )
    expect(signUpEmail).toHaveBeenCalledWith(expect.objectContaining({ email: 'kari@example.com' }))
  })

  it('stays put when joining is refused, so the reason can be read', async () => {
    given(LIVE)
    signUpEmail.mockResolvedValue({ data: {} })
    acceptInvitation.mockResolvedValue({ success: false })
    await open()
    fill()
    expect(await screen.findByText('Failed to accept invitation')).toBeInTheDocument()
    expect(router.push).not.toHaveBeenCalled()
    expect(router.refresh).toHaveBeenCalled()
  })
})

describe('onboarding', () => {
  const visit = (redirect?: string) =>
    OnboardingPage({ searchParams: Promise.resolve({ redirect }) })

  it('goes back to the invitation somebody came with instead of a new workshop', async () => {
    given(null, 'kari@example.com')
    await expect(visit('/auth/sign-up?invite=tok-1')).rejects.toThrow(
      'REDIRECT /auth/sign-up?invite=tok-1'
    )
  })

  it('looks no invitation up by address, which is only what somebody typed', async () => {
    given(LIVE, 'kari@example.com')
    render(await visit())
    expect(screen.getByText('setup wizard')).toBeInTheDocument()
    expect(db.teamInvitation.findUnique).not.toHaveBeenCalled()
  })
})
