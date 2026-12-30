/**
 * What the portal's front page and tab bar got wrong for an ordinary
 * customer, the same in all four themes: one booked visit read "Your visit is
 * booked" above "No visit booked", a long car name on Daylight ran out of the
 * phone's screen, a long tab word was broken in two, and the workshop's phone
 * number read backwards in Arabic.
 */

import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { emptyHome, format, fullHome, workshop } from './helpers/fixtures'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/portal/fjordside/dashboard',
}))
vi.mock('next-intl/server', async () => (await import('./helpers/serverIntl')).serverIntl)
vi.mock('@/features/portal/Actions/respondToPortalQuote', () => ({
  respondToPortalQuote: vi.fn(),
}))
vi.mock('@/features/portal/Components/Chat/usePortalUnread', () => ({ usePortalUnread: () => 0 }))
vi.mock('@/i18n/actions', () => ({ setCustomerLocale: vi.fn() }))

import { Chrome as DaylightChrome } from '@/features/portal/Components/Themes/Daylight/Chrome'
import { Home as Daylight } from '@/features/portal/Components/Themes/Daylight/Home'
import { Home as Colour } from '@/features/portal/Components/Themes/Colour/Home'
import { Home as Garage } from '@/features/portal/Components/Themes/Garage/Home'
import { Home as Print } from '@/features/portal/Components/Themes/Print/Home'
import { hasLongWord } from '@/features/portal/Components/portalNav'
import { noVisitBooked, type PortalHomeData } from '@/features/portal/Lib/homeTypes'

const booked: PortalHomeData['jobs'][number] = {
  ...fullHome.jobs[0],
  status: 'scheduled',
  stage: 'booked',
  startAt: '2026-11-20T08:00:00Z',
}
const working: PortalHomeData['jobs'][number] = {
  ...booked,
  id: 'w',
  stage: 'working',
  status: 'in-progress',
}

describe.each([
  ['Daylight', Daylight],
  ['Garage', Garage],
  ['Print', Print],
  ['Colour', Colour],
] as const)('the front page in %s', (_name, Home) => {
  const draw = async (data: PortalHomeData) =>
    render(await Home({ orgParam: 'fjordside', data, format, chat: null }))

  it('never says "No visit booked" to a customer whose visit is booked', async () => {
    await draw({ ...emptyHome, jobs: [booked] })
    expect(screen.queryByText('No visit booked')).not.toBeInTheDocument()
  })

  it('still says so, with the way to book, when the car is in and nothing else is planned', async () => {
    await draw({ ...emptyHome, jobs: [working] })
    expect(screen.getByText('No visit booked')).toBeInTheDocument()
  })

  it('still tells the visit after the one on top', async () => {
    const nextVisit = {
      id: 'v',
      kind: 'appointment' as const,
      title: 'Tyre change',
      startAt: '2026-11-25T08:00:00Z',
      vehicle: null,
    }
    await draw({ ...emptyHome, jobs: [booked], nextVisit })
    expect(screen.getByText('Tyre change')).toBeInTheDocument()
  })
})

it('counts a booked job without a day as a booked visit', () => {
  expect(noVisitBooked({ jobs: [working, { ...booked, startAt: null }], nextVisit: null })).toBe(
    false
  )
  expect(noVisitBooked({ jobs: [], nextVisit: null })).toBe(true)
})

it('lets a long car name wrap on Daylight instead of pushing the page wider', async () => {
  const label = 'Volkswagen Transporter Kastenwagen lang Hochdach 4MOTION'
  render(
    await Daylight({
      orgParam: 'fjordside',
      data: { ...emptyHome, cars: [{ ...fullHome.cars[0], label }] },
      format,
      chat: null,
    })
  )
  expect(screen.getByText(label).closest('.whitespace-nowrap')).toBeNull()
})

it('knows which tab words need the smaller size', () => {
  expect(['Home', 'Messages', 'My cars', 'Mis coches'].some(hasLongWord)).toBe(false)
  expect(['Nachrichten', 'Dokumenty', 'Мои автомобили'].every(hasLongWord)).toBe(true)
})

it('keeps the phone number left to right in a right-to-left language', () => {
  render(
    <DaylightChrome
      orgParam="fjordside"
      workshop={workshop}
      customerName="Kari Nordmann"
      marine={false}
      messagesEnabled
      unreadMessages={0}
    >
      <p>page</p>
    </DaylightChrome>
  )
  expect(screen.getByText(workshop.phone as string)).toHaveAttribute('dir', 'ltr')
})
