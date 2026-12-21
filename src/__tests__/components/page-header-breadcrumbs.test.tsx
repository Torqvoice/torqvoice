import { cleanup, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

let pathname = '/settings'
vi.mock('next/navigation', () => ({
  usePathname: () => pathname,
  useRouter: () => ({ push: vi.fn() }),
}))
let sidebarState: 'expanded' | 'collapsed' = 'expanded'
vi.mock('@/components/ui/sidebar', () => ({
  SidebarTrigger: (props: React.ComponentProps<'button'>) => <button type="button" {...props} />,
  useSidebar: () => ({ state: sidebarState, isMobile: false }),
}))
// The app's sidebar provider holds the tooltip provider; here the tooltip is
// only its trigger.
vi.mock('@/components/ui/tooltip', () => ({
  Tooltip: ({ children }: { children: React.ReactNode }) => children,
  TooltipTrigger: ({ children }: { children: React.ReactNode }) => children,
  TooltipContent: () => null,
}))
vi.mock('@/components/plate-lookup-context', () => ({
  openPlateLookup: vi.fn(),
  usePlateLookupAccess: () => false,
}))
vi.mock('@/components/white-label-cta-context', () => ({ useShowWhiteLabelCta: () => false }))
vi.mock('@/components/license-expiry-context', () => ({
  useLicenseExpiry: () => ({
    daysUntilExpiry: null,
    unverifiedDaysLeft: null,
    dismissed: false,
    dismiss: vi.fn(),
  }),
}))
vi.mock('@/components/banner-slot', () => ({
  BANNER_PRIORITY: { licence: 1 },
  useBannerSlot: () => false,
}))
vi.mock('@/components/quick-create-menu', () => ({ QuickCreateMenu: () => null }))
vi.mock('@/components/docs-link', () => ({ DocsLink: () => null }))
vi.mock('@/features/time-tracking/Components/RunningClockPill', () => ({
  RunningClockPill: () => null,
}))
vi.mock('@/components/service-type-context', () => ({ useServiceType: () => 'automotive' }))

import { PageHeader } from '@/components/page-header'

/**
 * Every settings page says where you are. Report Schedule, Alerts and ten more
 * were missing from the breadcrumb map, so the header read "Home" on them.
 */
describe('settings breadcrumbs', () => {
  beforeEach(() => {
    pathname = '/settings'
  })

  it('names a settings page the way the settings menu does', () => {
    pathname = '/settings/report-schedule'
    render(<PageHeader />)
    expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute('href', '/settings')
    expect(screen.getByText('Report Schedule')).toBeInTheDocument()
    expect(screen.queryByText('Home')).toBeNull()
  })

  it('still says Settings on a settings page the menu does not list', () => {
    pathname = '/settings/telegram'
    render(<PageHeader />)
    expect(screen.getByText('Settings')).toBeInTheDocument()
    expect(screen.queryByText('Home')).toBeNull()
  })
})

/** The crumbs in the header, in order. */
function crumbs() {
  return Array.from(
    document.querySelectorAll('[data-slot="breadcrumb-link"], [data-slot="breadcrumb-page"]')
  ).map((el) => el.textContent)
}

/** A page that sits at the top level is named once, not as "Reports > Reports". */
describe('top-level breadcrumbs', () => {
  it('names the reports page once', () => {
    pathname = '/reports'
    render(<PageHeader />)
    expect(crumbs()).toEqual(['Reports'])
  })

  it.each([
    '/',
    '/vehicles',
    '/customers',
    '/work-orders',
    '/quotes',
    '/billing',
    '/inventory',
    '/reports',
    '/timesheets',
    '/reminders',
    '/work-board',
    '/audit-log',
    '/tire-hotel',
  ])('never repeats the crumb before it on %s', (path) => {
    pathname = path
    render(<PageHeader />)
    const names = crumbs()
    expect(names.length).toBeGreaterThan(0)
    names.slice(1).forEach((name, i) => expect(name).not.toBe(names[i]))
    cleanup()
  })
})

/** Calendar, Messages, Inspections and four more fell through to "Home". */
describe('pages outside settings', () => {
  it.each([
    ['/calendar', ['Calendar']],
    ['/messages', ['Messages']],
    ['/inspections', ['Inspections']],
    ['/inspections/insp-1', ['Inspections', 'Inspection Details']],
    ['/labor-presets', ['Labor Presets']],
    ['/sales/rec-1', ['Work Orders', 'Service Details']],
  ])('%s says where you are', (path, expected) => {
    pathname = path
    render(<PageHeader />)
    expect(crumbs()).toEqual(expected)
    expect(screen.queryByText('Home')).toBeNull()
    cleanup()
  })
})

/**
 * A list page prints no heading of its own; its name sits in the header. A
 * screen reader's "next heading" found none there, so the header's name is
 * the page's h1, except where the page brings one (a vehicle, the settings).
 */
describe('the page heading', () => {
  it('is the header name on a list page', () => {
    pathname = '/work-orders'
    render(<PageHeader />)
    expect(screen.getByRole('heading', { level: 1, name: 'All Work Orders' })).toBeInTheDocument()
    cleanup()

    pathname = '/calendar'
    render(<PageHeader />)
    expect(screen.getByRole('heading', { level: 1, name: 'Calendar' })).toBeInTheDocument()
  })

  it('is left to the page where the page has its own', () => {
    for (const path of ['/vehicles/abc', '/settings/company', '/customers/abc', '/quotes/abc']) {
      pathname = path
      render(<PageHeader />)
      expect(screen.queryByRole('heading', { level: 1 })).toBeNull()
      cleanup()
    }
  })

  it('names the recurring invoices page, which used to read Home', () => {
    pathname = '/billing/recurring'
    render(<PageHeader />)
    expect(screen.getByRole('heading', { level: 1, name: 'Recurring' })).toBeInTheDocument()
    expect(screen.queryByText('Home')).toBeNull()
  })

  it('names a reminder campaign as reminders, not as a vehicle', () => {
    pathname = '/vehicles/inspection-reminders/abc'
    render(<PageHeader />)
    expect(
      screen.getByRole('heading', { level: 1, name: 'Inspection reminders' })
    ).toBeInTheDocument()
  })

  it('steps aside for a fault code that was found and stays for one that was not', () => {
    pathname = '/fault-codes/P0420'
    render(<PageHeader ownHeading />)
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull()
    cleanup()

    render(<PageHeader />)
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument()
  })

  it('names the breadcrumb trail in words a screen reader can say', () => {
    pathname = '/work-orders'
    render(<PageHeader />)
    expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).toBeInTheDocument()
  })
})

/** The toggle says what a press does, so a menu folded to icons can be told apart. */
describe('sidebar toggle', () => {
  it('offers to collapse an open sidebar', () => {
    sidebarState = 'expanded'
    render(<PageHeader />)
    expect(screen.getByRole('button', { name: 'Collapse sidebar' })).toBeInTheDocument()
  })

  it('offers to expand a sidebar folded to icons', () => {
    sidebarState = 'collapsed'
    render(<PageHeader />)
    expect(screen.getByRole('button', { name: 'Expand sidebar' })).toBeInTheDocument()
  })
})
