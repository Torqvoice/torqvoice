'use client'

import { useState, useCallback } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import {
  BarChart3,
  Timer,
  Bell,
  CalendarDays,
  Car,
  ClipboardCheck,
  ClipboardList,
  Columns3,
  Disc3,
  FileText,
  Headset,
  History,
  Layers,
  LayoutDashboard,
  Loader2,
  type LucideIcon,
  Menu,
  MessageSquare,
  Package,
  Pencil,
  Plus,
  Receipt,
  ScanBarcode,
  ScanSearch,
  Settings,
  ShieldCheck,
  Ship,
  Sparkles,
  UserRound,
  Users,
} from 'lucide-react'
import { useServiceType } from '@/components/service-type-context'
import { useViewerRights } from '@/components/viewer-rights-context'
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
  DrawerFooter,
} from '@/components/ui/drawer'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { BarcodeScannerDialog } from '@/components/barcode-scanner-dialog'
import { InventoryPartForm } from '@/features/inventory/Components/InventoryPartForm'
import { lookupPartByBarcode } from '@/features/inventory/Actions/lookupPartByBarcode'
import {
  adjustInventoryStock,
  getInventoryPart,
} from '@/features/inventory/Actions/inventoryActions'
import { Separator } from '@/components/ui/separator'
import { openSupport } from '@/features/support/Lib/supportVisibility'
import type { PlanFeatures } from '@/lib/features'
import { cn } from '@/lib/utils'
import { toast } from 'sonner'

type NavItem = {
  href: string
  icon: LucideIcon
  labelKey: string
  /** What a role must be able to read to open it, as in the computer's menu. */
  subject: string
}

const vehiclesItem: NavItem = {
  href: '/vehicles',
  icon: Car,
  labelKey: 'vehicles',
  subject: 'vehicles',
}
/** A marine workshop services vessels, as the sidebar already says. */
const vesselsItem: NavItem = { ...vehiclesItem, icon: Ship, labelKey: 'vessels' }

const primaryItems: NavItem[] = [
  { href: '/work-orders', icon: ClipboardList, labelKey: 'workOrders', subject: 'work_orders' },
  { href: '/customers', icon: Users, labelKey: 'customers', subject: 'customers' },
  { href: '/inventory', icon: Package, labelKey: 'inventory', subject: 'inventory' },
]

export function MobileBottomNav({
  isSuperAdmin,
  tireHotelEnabled,
  supportEnabled,
  visibleSubjects,
  features,
  aiEnabled,
  faultCodesEnabled,
  isTechnician,
}: {
  isSuperAdmin?: boolean
  tireHotelEnabled?: boolean
  supportEnabled?: boolean
  /** What this person's role may open. Left out, everything is listed. */
  visibleSubjects?: string[]
  features?: Pick<PlanFeatures, 'reports'>
  aiEnabled?: boolean
  faultCodesEnabled?: boolean
  /** Linked to a technician row: the dashboard is their job list even without the figures. */
  isTechnician?: boolean
}) {
  const pathname = usePathname()
  const isMarine = useServiceType() === 'marine'
  // The same rules as the computer's menu (app-sidebar.tsx), so a phone never
  // offers a page that then says no, or leaves one out that is there.
  const canAccess = (subject: string) => !visibleSubjects || visibleSubjects.includes(subject)
  const allowed = (items: (NavItem | false | undefined)[]) =>
    items.filter((item): item is NavItem => !!item && canAccess(item.subject))

  const { may } = useViewerRights()
  const canAddPart = may('create', 'inventory')
  const canChangePart = may('update', 'inventory')
  // A scan adds a part or its stock, so it needs the right to one of them.
  const canScan = canAccess('inventory') && (canAddPart || canChangePart)

  const visiblePrimaryItems = allowed([isMarine ? vesselsItem : vehiclesItem, ...primaryItems])
  const dashboardItem: NavItem = {
    href: '/',
    icon: LayoutDashboard,
    labelKey: 'dashboard',
    subject: 'dashboard',
  }
  const visibleWorkshopItems = [
    ...(canAccess('dashboard') || isTechnician ? [dashboardItem] : []),
    ...allowed([
      { href: '/calendar', icon: CalendarDays, labelKey: 'calendar', subject: 'work_orders' },
      { href: '/work-board', icon: Columns3, labelKey: 'workBoard', subject: 'work_board' },
      { href: '/messages', icon: MessageSquare, labelKey: 'messages', subject: 'customers' },
      {
        href: '/inspections',
        icon: ClipboardCheck,
        labelKey: 'inspections',
        subject: 'inspections',
      },
      { href: '/reminders', icon: Bell, labelKey: 'reminders', subject: 'vehicles' },
      faultCodesEnabled && {
        href: '/fault-codes',
        icon: ScanSearch,
        labelKey: 'faultCodes',
        subject: 'vehicles',
      },
      // Opt-in module, listed only once it is switched on.
      tireHotelEnabled && {
        href: '/tire-hotel',
        icon: Disc3,
        labelKey: 'tireHotel',
        subject: 'tire_hotel',
      },
    ]),
  ]
  const visibleBusinessItems = allowed([
    { href: '/quotes', icon: FileText, labelKey: 'quotes', subject: 'quotes' },
    { href: '/billing', icon: Receipt, labelKey: 'billing', subject: 'billing' },
    { href: '/labor-presets', icon: Layers, labelKey: 'laborPresets', subject: 'labor_presets' },
    features?.reports !== false && {
      href: '/reports',
      icon: BarChart3,
      labelKey: 'reports',
      subject: 'reports',
    },
    { href: '/timesheets', icon: Timer, labelKey: 'timesheets', subject: 'time_tracking' },
    aiEnabled && {
      href: '/ai',
      icon: Sparkles,
      labelKey: 'aiAssistant',
      subject: 'ai_assistant',
    },
    { href: '/audit-log', icon: History, labelKey: 'auditLog', subject: 'settings' },
  ])
  const router = useRouter()
  const t = useTranslations('navigation.sidebar')
  const tScan = useTranslations('inventory.barcodeScan')
  const tInventoryErrors = useTranslations('inventory.errors')
  const tSupport = useTranslations('support')
  const ta = useTranslations('common.a11y')
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [scannerOpen, setScannerOpen] = useState(false)
  const [scannedPart, setScannedPart] = useState<{
    id: string
    name: string
    partNumber: string | null
    barcode: string | null
    quantity: number
    trackStock?: boolean
    category: string | null
  } | null>(null)
  const [scannedBarcode, setScannedBarcode] = useState('')
  const [showScanActions, setShowScanActions] = useState(false)
  const [showPartForm, setShowPartForm] = useState(false)
  const [editPartData, setEditPartData] =
    useState<Parameters<typeof InventoryPartForm>[0]['part']>(undefined)
  const [addQty, setAddQty] = useState(1)
  const [addingStock, setAddingStock] = useState(false)

  const isActive = (href: string) =>
    pathname === href || (href !== '/' && pathname.startsWith(`${href}/`))
  const isMoreActive =
    [...visibleWorkshopItems, ...visibleBusinessItems].some((item) => isActive(item.href)) ||
    isActive('/settings') ||
    isActive('/admin')

  /** A page in the More drawer: icon over its name, two lines when it is long. */
  const drawerLink = ({ href, icon: Icon, labelKey }: Omit<NavItem, 'subject'>) => (
    <Link
      key={href}
      href={href}
      onClick={() => setDrawerOpen(false)}
      aria-current={isActive(href) ? 'page' : undefined}
      className={cn(
        'flex min-w-0 flex-col items-center gap-1.5 rounded-lg px-0.5 py-3 text-center text-xs leading-tight transition-colors',
        isActive(href)
          ? 'bg-primary/10 font-semibold text-foreground'
          : 'text-foreground/80 hover:bg-accent'
      )}
    >
      <Icon className={cn('h-5 w-5 shrink-0', isActive(href) && 'text-primary')} />
      <span className="max-w-full hyphens-auto break-words">{t(labelKey)}</span>
    </Link>
  )

  const handleBarcodeScan = useCallback(async (barcode: string) => {
    const result = await lookupPartByBarcode(barcode)
    setScannedBarcode(barcode)
    setAddQty(1)
    if (result.success && result.data) {
      setScannedPart(result.data)
    } else {
      setScannedPart(null)
    }
    setShowScanActions(true)
  }, [])

  return (
    <>
      <nav
        aria-label={ta('mainNavigation')}
        className="fixed bottom-0 left-0 right-0 z-50 border-t bg-background pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        <div className="flex">
          {visiblePrimaryItems.map(({ href, icon: Icon, labelKey }) => (
            <Link
              key={href}
              href={href}
              aria-current={isActive(href) ? 'page' : undefined}
              className={cn(
                'flex min-w-0 flex-1 flex-col items-center gap-0.5 px-0.5 py-2 text-[11px]',
                // Weight as well as colour, so the current tab does not
                // depend on telling amber from grey.
                isActive(href) ? 'font-semibold text-primary' : 'text-muted-foreground'
              )}
            >
              <Icon className="h-5 w-5" />
              <span className="max-w-full truncate">{t(labelKey)}</span>
            </Link>
          ))}
          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur()
              setDrawerOpen(true)
            }}
            className={cn(
              'flex min-w-0 flex-1 flex-col items-center gap-0.5 px-0.5 py-2 text-[11px]',
              isMoreActive ? 'font-semibold text-primary' : 'text-muted-foreground'
            )}
          >
            <Menu className="h-5 w-5" />
            <span className="max-w-full truncate">{t('more')}</span>
          </button>
        </div>
      </nav>

      <Drawer open={drawerOpen} onOpenChange={setDrawerOpen}>
        <DrawerContent aria-describedby={undefined}>
          <DrawerHeader className="sr-only">
            <DrawerTitle>{t('more')}</DrawerTitle>
          </DrawerHeader>
          <div className="min-h-0 space-y-4 overflow-y-auto px-4 pb-4">
            {/* Quick action */}
            {canScan && (
              <button
                type="button"
                onClick={() => {
                  setDrawerOpen(false)
                  setTimeout(() => setScannerOpen(true), 200)
                }}
                className="flex w-full items-center gap-3 rounded-lg bg-primary/5 px-4 py-3 text-sm font-medium text-primary transition-colors hover:bg-primary/10"
              >
                <ScanBarcode className="h-5 w-5" />
                {tScan('scanParts')}
              </button>
            )}

            {/* Workshop */}
            {visibleWorkshopItems.length > 0 && (
              <div>
                <p className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider mb-2 px-1">
                  {t('workshop')}
                </p>
                <nav className="grid grid-cols-4 gap-2">{visibleWorkshopItems.map(drawerLink)}</nav>
              </div>
            )}

            {/* Business */}
            {visibleBusinessItems.length > 0 && (
              <div>
                <p className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider mb-2 px-1">
                  {t('business')}
                </p>
                <nav className="grid grid-cols-4 gap-2">{visibleBusinessItems.map(drawerLink)}</nav>
              </div>
            )}

            <Separator />

            {/* Settings & Admin */}
            <nav className="grid grid-cols-4 gap-2">
              {/* Without settings access there are still the person's own
                  pages: name, password, appearance. */}
              {canAccess('settings')
                ? drawerLink({ href: '/settings', icon: Settings, labelKey: 'settings' })
                : drawerLink({
                    href: '/settings/account',
                    icon: UserRound,
                    labelKey: 'account',
                  })}
              {/* A phone has no floating support button, and the settings
                  page that opens the form turns away a role without settings
                  access. This is the way in for everyone. */}
              {supportEnabled && (
                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpen(false)
                    // After the drawer has let go of the page, or it takes
                    // the focus back from the form.
                    setTimeout(() => openSupport(), 200)
                  }}
                  className="flex flex-col items-center gap-1.5 rounded-lg py-3 text-center text-xs leading-tight text-foreground/80 transition-colors hover:bg-accent"
                >
                  <Headset className="h-5 w-5" />
                  <span>{tSupport('open')}</span>
                </button>
              )}
              {isSuperAdmin &&
                drawerLink({ href: '/admin', icon: ShieldCheck, labelKey: 'adminPanel' })}
            </nav>
          </div>
        </DrawerContent>
      </Drawer>

      <BarcodeScannerDialog
        open={scannerOpen}
        onOpenChange={setScannerOpen}
        onScan={handleBarcodeScan}
      />

      <Drawer
        open={showScanActions}
        onOpenChange={(open) => {
          setShowScanActions(open)
          if (!open) router.refresh()
        }}
      >
        <DrawerContent aria-describedby={undefined}>
          <DrawerHeader>
            <DrawerTitle>{tScan('title')}</DrawerTitle>
          </DrawerHeader>
          {scannedPart ? (
            <div className="px-4">
              <div className="flex items-center gap-3 rounded-lg border p-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10">
                  <Package className="h-5 w-5 text-primary" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="font-medium truncate">{scannedPart.name}</p>
                  <div className="flex items-center gap-2 text-sm text-muted-foreground">
                    {scannedPart.partNumber && (
                      <span className="font-mono text-xs">{scannedPart.partNumber}</span>
                    )}
                    {scannedPart.category && (
                      <Badge variant="secondary" className="text-[10px]">
                        {scannedPart.category}
                      </Badge>
                    )}
                  </div>
                </div>
                <div className="text-right text-sm text-muted-foreground shrink-0">
                  {scannedPart.trackStock === false
                    ? tScan('notTracked')
                    : tScan('currentStock', { quantity: scannedPart.quantity })}
                </div>
              </div>

              <div
                className={
                  scannedPart.trackStock === false || !canChangePart
                    ? 'hidden'
                    : 'flex items-center justify-center gap-4 py-6'
                }
              >
                <Button
                  variant="outline"
                  size="icon"
                  className="h-12 w-12 rounded-full text-lg"
                  onClick={() => setAddQty(Math.max(1, addQty - 1))}
                  disabled={addingStock || addQty <= 1}
                >
                  -
                </Button>
                <span className="w-16 text-center text-3xl font-semibold tabular-nums">
                  {addQty}
                </span>
                <Button
                  variant="outline"
                  size="icon"
                  className="h-12 w-12 rounded-full text-lg"
                  onClick={() => setAddQty(addQty + 1)}
                  disabled={addingStock}
                >
                  +
                </Button>
              </div>
            </div>
          ) : (
            <div className="px-4">
              <div className="flex flex-col items-center rounded-lg border border-dashed p-6">
                <Package className="h-8 w-8 text-muted-foreground" />
                <p className="mt-2 text-sm text-muted-foreground">
                  {tScan('notFound', { barcode: scannedBarcode })}
                </p>
              </div>
            </div>
          )}
          <DrawerFooter>
            {scannedPart
              ? canChangePart && (
                  <div className="flex gap-2">
                    <Button
                      size="lg"
                      className={scannedPart.trackStock === false ? 'hidden' : 'flex-1'}
                      onClick={async () => {
                        setAddingStock(true)
                        const result = await adjustInventoryStock({
                          id: scannedPart.id,
                          adjustment: addQty,
                        })
                        setAddingStock(false)
                        if (result.success) {
                          toast.success(tScan('addedStock', { amount: addQty }))
                          setShowScanActions(false)
                          router.refresh()
                        } else {
                          toast.error(result.error || tInventoryErrors('saveFailed'))
                        }
                      }}
                      disabled={addingStock}
                    >
                      {addingStock ? (
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      ) : (
                        <Plus className="mr-2 h-4 w-4" />
                      )}
                      {tScan('addStock')} (+{addQty})
                    </Button>
                    <Button
                      size="lg"
                      variant="outline"
                      className={scannedPart.trackStock === false ? 'flex-1' : undefined}
                      onClick={async () => {
                        const result = await getInventoryPart(scannedPart.id)
                        if (result.success && result.data) {
                          setEditPartData(result.data)
                        }
                        setShowScanActions(false)
                        setShowPartForm(true)
                      }}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                  </div>
                )
              : canAddPart && (
                  <Button
                    size="lg"
                    className="w-full"
                    onClick={() => {
                      setShowScanActions(false)
                      setShowPartForm(true)
                    }}
                  >
                    <Plus className="mr-2 h-4 w-4" />
                    {tScan('createNew')}
                  </Button>
                )}
          </DrawerFooter>
        </DrawerContent>
      </Drawer>

      <InventoryPartForm
        key={editPartData?.id ?? scannedBarcode ?? 'mobile-new'}
        open={showPartForm}
        onOpenChange={(open) => {
          setShowPartForm(open)
          if (!open) {
            setScannedBarcode('')
            setScannedPart(null)
            setEditPartData(undefined)
            router.refresh()
          }
        }}
        part={editPartData}
        initialBarcode={!editPartData ? scannedBarcode : undefined}
      />
    </>
  )
}
