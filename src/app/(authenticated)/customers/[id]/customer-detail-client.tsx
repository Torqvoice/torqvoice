'use client'

import { typedVehicleAsSaved } from '@/features/quotes/Lib/typedVehicle'
import {
  type RecordCustomField,
  RecordCustomFields,
} from '@/features/custom-fields/Components/RecordCustomFields'
import { useTableKeyboardNav } from '@/hooks/use-table-keyboard-nav'
import { interactiveRow } from '@/lib/interactive-row'
import { useCallback, useMemo, useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useFormatter, useTranslations } from 'next-intl'
import { Card, CardContent } from '@/components/ui/card'
import { useFormatDate } from '@/lib/use-format-date'
import { useFormatCurrency } from '@/components/currency-settings-context'
import { StatusBadge } from '@/components/status-badge'
import { CopyValue } from '@/components/copy-value'
import type { StatusKind } from '@/lib/status-colors'
import { effectiveInvoiceDate } from '@/lib/invoice-utils'
import { Button } from '@/components/ui/button'
import { AskAiSheet } from '@/features/ai/Components/AskAiSheet'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useDebouncedSearch } from '@/hooks/use-debounced-search'
import { cn } from '@/lib/utils'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  Building2,
  Car,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  Loader2,
  Mail,
  MapPin,
  MessageCircle,
  MessageSquare,
  Pencil,
  Phone,
  Plus,
  Receipt,
  Search,
  Send,
  Users,
  Wrench,
  X,
  Palette,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Textarea } from '@/components/ui/textarea'
import { SmsConversation } from '@/features/sms/Components/SmsConversation'
import { WhatsappConversation } from '@/features/whatsapp/Components/WhatsappConversation'
import { TelegramConversation } from '@/features/telegram/Components/TelegramConversation'
import { CustomerForm } from '@/features/customers/Components/CustomerForm'
import { useRequestAnswer } from '@/features/customers/Components/useRequestAnswer'
import { convertedWorkOrderId } from '@/features/customers/Lib/convertedWorkOrder'
import { EInvoiceCustomerBadge } from '@/features/einvoice/Components/EInvoiceCustomerBadge'
import { VehicleForm } from '@/features/vehicles/Components/VehicleForm'
import {
  updateServiceRequest,
  createWorkOrderFromRequest,
} from '@/features/customers/Actions/customerActions'
import { SendSmsDialog } from '@/features/sms/Components/SendSmsDialog'
import { TelegramQrCode } from '@/features/telegram/Components/TelegramQrCode'
import { useServiceType } from '@/components/service-type-context'
import { useCustomerReferenceEnabled } from '@/components/customer-reference-context'
import { toast } from 'sonner'
import { useServiceLabels } from '@/features/vehicles/Lib/useServiceLabels'
import { ServiceRequestFiles } from '@/features/portal/Components/ServiceRequestFiles'
import type { RequestTextParts } from '@/features/portal/Lib/requestText'
import { vehicleName } from '@/lib/vehicle-name'

interface ServiceRequestItem {
  id: string
  description: string
  /**
   * The description taken apart by the page: the quick choice the customer
   * picked in the portal, and their own words. Without it the description is
   * shown whole.
   */
  words?: RequestTextParts
  /** How a text about this request opens, in the workshop's language. */
  smsText?: string
  preferredDate: Date | null
  /** "morning" or "afternoon", when the customer said which suits. */
  preferredTime?: string | null
  /** Photos and video the customer sent from the portal, as stored file urls. */
  attachments?: string[]
  status: string
  adminNotes: string | null
  createdAt: Date
  vehicle: { id: string; make: string; model: string; year: number }
}

interface InvoiceRow {
  id: string
  title: string
  status: string
  cost: number
  totalAmount: number
  invoiceNumber: string | null
  invoiceDate: Date | null
  startDateTime: Date | null
  serviceDate: Date
  vehicleId: string | null
  vehicle: { make: string; model: string; year: number; licensePlate: string | null } | null
}

interface QuoteRow {
  id: string
  title: string
  status: string
  quoteNumber: string | null
  totalAmount: number
  createdAt: Date
  vehicle: { make: string; model: string; year: number; licensePlate: string | null } | null
  /** A vehicle that is only on the quote, in its own columns. */
  typedVehicleYear?: number | null
  typedVehicleMake?: string | null
  typedVehicleModel?: string | null
  typedVehiclePlate?: string | null
  typedVehicleVin?: string | null
}

interface CustomerDetail {
  /** The workshop's own fields for the customer; none unless it defined some. */
  customFields?: RecordCustomField[]
  id: string
  customerNumber: string | null
  name: string
  email: string | null
  phone: string | null
  address: string | null
  company: string | null
  taxId: string | null
  countryCode?: string | null
  taxExempt: boolean
  reminderOptOut: boolean
  poRequired?: boolean
  laborRate: number | null
  notes: string | null
  invoiceDesignId: string | null
  /** The design the customer's invoices print with, when one was chosen. */
  invoiceDesign?: { id: string; name: string } | null
  vehicles: {
    id: string
    make: string
    model: string
    year: number
    mileage: number
    licensePlate: string | null
    isArchived?: boolean
    _count: { serviceRecords: number }
  }[]
  serviceRequests?: ServiceRequestItem[]
}

interface SmsMessage {
  id: string
  direction: string
  body: string
  status: string
  createdAt: string | Date
  fromNumber: string
  toNumber: string
}

/** An address written on several lines, read back as one. */
function oneLine(text: string): string {
  return text
    .split(/\r?\n/)
    .map((part) => part.trim())
    .filter(Boolean)
    .join(', ')
}

export function CustomerDetailClient({
  customer,
  unitSystem = 'imperial',
  smsEnabled = false,
  smsMessages = [],
  smsNextCursor = null,
  platformSmsPerDay = null,
  telegramEnabled = false,
  whatsappEnabled = false,
  telegramBotUsername = null,
  telegramMessages = [],
  telegramNextCursor = null,
  telegramChatId = null,
  invoices = [],
  quotes = [],
  canReadInvoices = false,
  canReadQuotes = false,
  aiEnabled = false,
}: {
  customer: CustomerDetail
  unitSystem?: 'metric' | 'imperial'
  smsEnabled?: boolean
  smsMessages?: SmsMessage[]
  smsNextCursor?: string | null
  platformSmsPerDay?: number | null
  telegramEnabled?: boolean
  whatsappEnabled?: boolean
  telegramBotUsername?: string | null
  telegramMessages?: {
    id: string
    direction: string
    body: string
    status: string
    createdAt: string | Date
    chatId: string
  }[]
  telegramNextCursor?: string | null
  telegramChatId?: string | null
  invoices?: InvoiceRow[]
  quotes?: QuoteRow[]
  canReadInvoices?: boolean
  canReadQuotes?: boolean
  /** An AI vendor is connected, so the Ask AI sheet can answer about this customer. */
  aiEnabled?: boolean
}) {
  const formatCurrency = useFormatCurrency()
  const t = useTranslations('customers.detail')
  const format = useFormatter()
  const tVehicles = useTranslations('vehicles.list')
  const tForm = useTranslations('customers.form')
  const tCommon = useTranslations('common')
  const referenceEnabled = useCustomerReferenceEnabled()
  const serviceLabel = useServiceLabels()
  const tQuoteStatus = useTranslations('quotes.statusLabels')
  const quoteStatusLabel = useCallback(
    (status: string) => (tQuoteStatus.has(status) ? tQuoteStatus(status) : status),
    [tQuoteStatus]
  )
  const serviceType = useServiceType()
  // A vessel's reading is engine hours, the same number the header calls it.
  const readingUnit = serviceType === 'marine' ? 'hrs' : unitSystem === 'metric' ? 'km' : 'mi'
  const router = useRouter()
  const searchParams = useSearchParams()
  const [showEditForm, setShowEditForm] = useState(false)
  const [showVehicleForm, setShowVehicleForm] = useState(false)
  const tableNav = useTableKeyboardNav()

  const tabParam = searchParams.get('tab')
  const activeTab =
    tabParam === 'sms' && smsEnabled
      ? 'sms'
      : tabParam === 'whatsapp' && whatsappEnabled
        ? 'whatsapp'
        : tabParam === 'telegram' && telegramEnabled
          ? 'telegram'
          : tabParam === 'messages' && smsEnabled
            ? 'sms'
            : tabParam === 'requests'
              ? 'requests'
              : tabParam === 'invoices' && canReadInvoices
                ? 'invoices'
                : tabParam === 'quotes' && canReadQuotes
                  ? 'quotes'
                  : 'vehicles'

  const replaceParams = useCallback(
    (updates: Record<string, string | undefined>) => {
      const params = new URLSearchParams(searchParams.toString())
      for (const [key, value] of Object.entries(updates)) {
        if (value === undefined || value === '') {
          params.delete(key)
        } else {
          params.set(key, value)
        }
      }
      const qs = params.toString()
      router.replace(`/customers/${customer.id}${qs ? `?${qs}` : ''}`, { scroll: false })
    },
    [router, searchParams, customer.id]
  )

  const setActiveTab = (
    tab: 'vehicles' | 'invoices' | 'quotes' | 'sms' | 'whatsapp' | 'telegram' | 'requests'
  ) => {
    // The sort carries over between invoices and quotes — the columns are the
    // same — but a search term typed against one list would silently hide rows
    // in the other, so it is dropped.
    replaceParams({ tab: tab === 'vehicles' ? undefined : tab, search: undefined })
  }

  const search = searchParams.get('search') ?? ''
  const sortParam = searchParams.get('sortBy')
  const sortBy: DocumentSortKey = DOCUMENT_SORT_KEYS.includes(sortParam as DocumentSortKey)
    ? (sortParam as DocumentSortKey)
    : 'date'
  const sortOrder: 'asc' | 'desc' = searchParams.get('sortOrder') === 'asc' ? 'asc' : 'desc'

  const invoiceRows: DocumentRow[] = useMemo(
    () =>
      invoices.map((inv) => ({
        id: inv.id,
        // Parts-only sales have no vehicle to hang off, so they live under
        // /sales instead of the vehicle's service route.
        href: inv.vehicleId ? `/vehicles/${inv.vehicleId}/service/${inv.id}` : `/sales/${inv.id}`,
        number: inv.invoiceNumber,
        title: inv.title,
        vehicle: inv.vehicle,
        status: inv.status,
        date: effectiveInvoiceDate(inv),
        total: inv.totalAmount > 0 ? inv.totalAmount : inv.cost,
      })),
    [invoices]
  )

  const quoteRows: DocumentRow[] = useMemo(
    () =>
      quotes.map((q) => ({
        id: q.id,
        href: `/quotes/${q.id}`,
        number: q.quoteNumber,
        title: q.title,
        vehicle: q.vehicle ?? typedVehicleAsSaved(q),
        status: q.status,
        date: new Date(q.createdAt),
        total: q.totalAmount,
      })),
    [quotes]
  )

  const handleQueryChange = useCallback(
    (next: { search?: string; sortBy?: DocumentSortKey; sortOrder?: 'asc' | 'desc' }) =>
      replaceParams(next as Record<string, string | undefined>),
    [replaceParams]
  )

  const hasContactInfo =
    customer.email ||
    customer.phone ||
    customer.address ||
    customer.company ||
    customer.taxId ||
    customer.notes ||
    customer.invoiceDesign

  return (
    <div className="space-y-6">
      {/* Back + Header */}
      <div>
        {/* The actions share the line with the way back, so the name below has
            the whole width: on a phone a button beside it broke long names in
            the middle of a word. */}
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <Link
            href="/customers"
            className="inline-flex h-9 items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" />
            {t('backToCustomers')}
          </Link>
          <div className="flex shrink-0 items-center gap-2">
            {aiEnabled && (
              <AskAiSheet
                subject={{ type: 'customer', id: customer.id }}
                title={customer.name}
                className="h-9 md:h-8"
              />
            )}
            {telegramBotUsername && (
              <TelegramQrCode
                botUsername={telegramBotUsername}
                customerId={customer.id}
                customerName={customer.name}
                customerEmail={customer.email}
              />
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowEditForm(true)}
              className="h-9 md:h-8"
            >
              <Pencil className="mr-1 h-3.5 w-3.5" />
              {t('editCustomer')}
            </Button>
          </div>
        </div>

        <div className="flex items-start gap-4">
          <div className="hidden h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-primary/10 sm:flex">
            <Users className="h-7 w-7 text-primary" />
          </div>
          {/* min-w-0, so a long name or address wraps inside the header
              instead of widening the page past the screen. */}
          <div className="min-w-0 flex-1">
            <h1 className="flex flex-wrap items-baseline gap-x-2 text-xl font-bold [overflow-wrap:anywhere] sm:text-2xl">
              <span className="min-w-0">{customer.name}</span>
              {customer.customerNumber && (
                <span className="font-mono text-sm font-normal text-muted-foreground">
                  #{customer.customerNumber}
                </span>
              )}
            </h1>
            {hasContactInfo && (
              <div className="mt-1.5 flex flex-wrap gap-x-5 gap-y-1.5 text-sm">
                {customer.company && (
                  <div className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
                    <Building2 className="h-3.5 w-3.5 shrink-0" />
                    <span className="[overflow-wrap:anywhere]">{customer.company}</span>
                  </div>
                )}
                {customer.email && (
                  <div className="flex min-w-0 max-w-full items-center gap-1.5 text-muted-foreground">
                    <Mail className="h-3.5 w-3.5 shrink-0" />
                    <a
                      href={`mailto:${customer.email}`}
                      className="min-w-0 [overflow-wrap:anywhere] hover:text-foreground hover:underline"
                    >
                      {customer.email}
                    </a>
                    <CopyValue
                      value={customer.email}
                      label={tCommon('form.email')}
                      className="-my-1"
                    />
                  </div>
                )}
                {customer.phone && (
                  <div className="flex min-w-0 max-w-full items-center gap-1.5 text-muted-foreground">
                    <Phone className="h-3.5 w-3.5 shrink-0" />
                    <a
                      href={`tel:${customer.phone}`}
                      className="min-w-0 [overflow-wrap:anywhere] hover:text-foreground hover:underline"
                    >
                      {customer.phone}
                    </a>
                    <CopyValue
                      value={customer.phone}
                      label={tCommon('form.phone')}
                      className="-my-1"
                    />
                  </div>
                )}
                {customer.address && (
                  <div className="flex min-w-0 max-w-full items-center gap-1.5 text-muted-foreground">
                    <MapPin className="h-3.5 w-3.5 shrink-0" />
                    {/* One line here, whatever it was typed as. This row is a
                        summary sitting beside the email and the phone, and a
                        three-line address makes the whole header ragged. The
                        invoice prints it as written. */}
                    <span title={customer.address} className="min-w-0 truncate">
                      {oneLine(customer.address)}
                    </span>
                  </div>
                )}
                {customer.taxId && (
                  <div className="flex items-center gap-1.5 text-muted-foreground">
                    <span className="font-medium">{t('taxIdLabel')}:</span>
                    <span>{customer.taxId}</span>
                  </div>
                )}
                <EInvoiceCustomerBadge
                  customerId={customer.id}
                  taxId={customer.taxId}
                  countryCode={customer.countryCode}
                />
                {customer.taxExempt && (
                  <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-400">
                    {t('taxExemptBadge')}
                  </span>
                )}
                {customer.laborRate !== null && (
                  <span
                    data-testid="labor-rate-badge"
                    className="rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-400"
                  >
                    {t('laborRateBadge', { rate: formatCurrency(customer.laborRate) })}
                  </span>
                )}
                {referenceEnabled && customer.poRequired && (
                  <span
                    data-testid="po-required-badge"
                    className="rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-400"
                  >
                    {tForm('poRequiredBadge')}
                  </span>
                )}
                {/* A customer on another design is easy to forget about when
                    the workshop redesigns its paper, so it is said up front. */}
                {customer.invoiceDesign && (
                  <Link
                    href={`/invoice-designer?doc=invoice&design=${customer.invoiceDesign.id}`}
                    title={t('invoiceDesignBadgeHint')}
                    className="flex items-center gap-1.5 rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary hover:bg-primary/20"
                  >
                    <Palette className="h-3 w-3" />
                    {t('invoiceDesignBadge', { name: customer.invoiceDesign.name })}
                  </Link>
                )}
              </div>
            )}
            {customer.notes && (
              <p className="mt-2 text-sm text-muted-foreground whitespace-pre-wrap [overflow-wrap:anywhere]">
                {customer.notes}
              </p>
            )}
            <RecordCustomFields fields={customer.customFields} className="mt-2" />
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div>
        {/* Scrolls sideways on phones rather than wrapping the tab strip. */}
        <div className="mb-4 flex gap-1 overflow-x-auto border-b">
          <button
            type="button"
            onClick={() => setActiveTab('vehicles')}
            className={cn(
              'flex shrink-0 items-center gap-2 whitespace-nowrap px-3 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors sm:px-4 max-sm:[&>svg]:hidden',
              activeTab === 'vehicles'
                ? 'border-primary text-primary'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            )}
          >
            <Car className="h-4 w-4" />
            {t('tabs.vehicles', { count: customer.vehicles.length })}
          </button>
          {canReadInvoices && (
            <button
              type="button"
              onClick={() => setActiveTab('invoices')}
              className={cn(
                'flex shrink-0 items-center gap-2 whitespace-nowrap px-3 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors sm:px-4 max-sm:[&>svg]:hidden',
                activeTab === 'invoices'
                  ? 'border-primary text-primary'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              )}
            >
              <Receipt className="h-4 w-4" />
              {t('tabs.invoices', { count: invoices.length })}
            </button>
          )}
          {canReadQuotes && (
            <button
              type="button"
              onClick={() => setActiveTab('quotes')}
              className={cn(
                'flex shrink-0 items-center gap-2 whitespace-nowrap px-3 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors sm:px-4 max-sm:[&>svg]:hidden',
                activeTab === 'quotes'
                  ? 'border-primary text-primary'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              )}
            >
              <FileText className="h-4 w-4" />
              {t('tabs.quotes', { count: quotes.length })}
            </button>
          )}
          {smsEnabled && (
            <button
              type="button"
              onClick={() => setActiveTab('sms')}
              className={cn(
                'flex shrink-0 items-center gap-2 whitespace-nowrap px-3 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors sm:px-4 max-sm:[&>svg]:hidden',
                activeTab === 'sms'
                  ? 'border-primary text-primary'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              )}
            >
              <MessageSquare className="h-4 w-4" />
              {t('tabs.sms')}
            </button>
          )}
          {whatsappEnabled && (
            <button
              type="button"
              onClick={() => setActiveTab('whatsapp')}
              className={cn(
                'flex shrink-0 items-center gap-2 whitespace-nowrap px-3 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors sm:px-4 max-sm:[&>svg]:hidden',
                activeTab === 'whatsapp'
                  ? 'border-primary text-primary'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              )}
            >
              <MessageCircle className="h-4 w-4" />
              {t('tabs.whatsapp')}
            </button>
          )}
          {telegramEnabled && (
            <button
              type="button"
              onClick={() => setActiveTab('telegram')}
              className={cn(
                'flex shrink-0 items-center gap-2 whitespace-nowrap px-3 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors sm:px-4 max-sm:[&>svg]:hidden',
                activeTab === 'telegram'
                  ? 'border-primary text-primary'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              )}
            >
              <Send className="h-4 w-4" />
              {t('tabs.telegram')}
            </button>
          )}
          {(customer.serviceRequests?.length ?? 0) > 0 && (
            <button
              type="button"
              onClick={() => setActiveTab('requests')}
              className={cn(
                'flex shrink-0 items-center gap-2 whitespace-nowrap px-3 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors sm:px-4 max-sm:[&>svg]:hidden',
                activeTab === 'requests'
                  ? 'border-primary text-primary'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              )}
            >
              <Wrench className="h-4 w-4" />
              {t('tabs.requests', { count: customer.serviceRequests!.length })}
            </button>
          )}
        </div>

        {activeTab === 'vehicles' && (
          <>
            <div className="mb-3 flex justify-end">
              <Button size="sm" onClick={() => setShowVehicleForm(true)} className="h-9 md:h-8">
                <Plus className="mr-1 h-3.5 w-3.5" />
                {tVehicles('addVehicle')}
              </Button>
            </div>
            <VehicleForm
              open={showVehicleForm}
              onOpenChange={setShowVehicleForm}
              defaultCustomerId={customer.id}
              defaultCustomer={customer}
              distanceUnit={readingUnit}
            />
            {customer.vehicles.length === 0 ? (
              <Card className="border-dashed">
                <CardContent className="flex flex-col items-center py-12">
                  <Car className="mb-3 h-10 w-10 text-muted-foreground/40" />
                  <p className="text-sm text-muted-foreground">{t('noVehicles')}</p>
                </CardContent>
              </Card>
            ) : (
              // Cards until there is room for the columns. Measured on the page's
              // own width, because the sidebar leaves an upright tablet about as
              // much as a phone has.
              <div className="@container">
                {/* Card list (phones and tablets) */}
                <div className="space-y-2 @2xl:hidden">
                  {customer.vehicles.map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() =>
                        router.push(
                          `/vehicles/${v.id}?back=${encodeURIComponent(`/customers/${customer.id}`)}`
                        )
                      }
                      className="w-full rounded-lg border bg-card p-3 text-left active:bg-muted/50"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <span className="min-w-0 flex-1 truncate font-medium">
                          {vehicleName(v)}
                        </span>
                        {v.isArchived && (
                          <Badge variant="secondary">{t('vehicleTable.archived')}</Badge>
                        )}
                        {v.licensePlate && (
                          <span className="shrink-0 font-mono text-sm">{v.licensePlate}</span>
                        )}
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                        <span className="font-mono">
                          {format.number(v.mileage)} {readingUnit}
                        </span>
                        <span>
                          {t('vehicleTable.services')}: {v._count.serviceRecords}
                        </span>
                      </div>
                    </button>
                  ))}
                </div>

                {/* Table, once there is room */}
                <div className="hidden rounded-lg border @2xl:block" {...tableNav.containerProps}>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-[120px]">{t('vehicleTable.plate')}</TableHead>
                        <TableHead>{t('vehicleTable.vehicle')}</TableHead>
                        <TableHead className="hidden sm:table-cell w-[100px] text-right">
                          {serviceType === 'marine'
                            ? t('vehicleTable.mileageMarine')
                            : t('vehicleTable.mileage')}
                        </TableHead>
                        <TableHead className="w-[80px] text-center">
                          {t('vehicleTable.services')}
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {customer.vehicles.map((v) => (
                        <TableRow
                          key={v.id}
                          className="cursor-pointer"
                          {...interactiveRow(() =>
                            router.push(
                              `/vehicles/${v.id}?back=${encodeURIComponent(`/customers/${customer.id}`)}`
                            )
                          )}
                        >
                          <TableCell className="font-mono text-sm">
                            {v.licensePlate || '-'}
                          </TableCell>
                          <TableCell className="font-medium">
                            {vehicleName(v)}
                            {v.isArchived && (
                              <Badge variant="secondary" className="ml-2">
                                {t('vehicleTable.archived')}
                              </Badge>
                            )}
                          </TableCell>
                          <TableCell className="hidden sm:table-cell text-right font-mono text-sm">
                            {format.number(v.mileage)} {readingUnit}
                          </TableCell>
                          <TableCell className="text-center">{v._count.serviceRecords}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </div>
            )}
          </>
        )}

        {activeTab === 'invoices' && canReadInvoices && (
          <DocumentList
            rows={invoiceRows}
            statusKind="workOrder"
            statusLabel={serviceLabel.status}
            numberLabel={t('documentTable.invoiceNumber')}
            emptyLabel={t('noInvoices')}
            search={search}
            sortBy={sortBy}
            sortOrder={sortOrder}
            onQueryChange={handleQueryChange}
          />
        )}

        {activeTab === 'quotes' && canReadQuotes && (
          <DocumentList
            rows={quoteRows}
            statusKind="quote"
            statusLabel={quoteStatusLabel}
            numberLabel={t('documentTable.quoteNumber')}
            emptyLabel={t('noQuotes')}
            search={search}
            sortBy={sortBy}
            sortOrder={sortOrder}
            onQueryChange={handleQueryChange}
          />
        )}

        {activeTab === 'sms' && smsEnabled && (
          <Card>
            <CardContent className="p-0">
              <SmsConversation
                customerId={customer.id}
                customerName={customer.name}
                customerPhone={customer.phone}
                initialMessages={smsMessages}
                initialNextCursor={smsNextCursor}
                platformSmsPerDay={platformSmsPerDay}
              />
            </CardContent>
          </Card>
        )}

        {activeTab === 'whatsapp' && whatsappEnabled && (
          <Card>
            <CardContent className="p-0">
              <WhatsappConversation
                thread={{
                  key: customer.id,
                  customerId: customer.id,
                  name: customer.name,
                  phone: customer.phone ?? '',
                }}
              />
            </CardContent>
          </Card>
        )}

        {activeTab === 'telegram' && telegramEnabled && (
          <Card>
            <CardContent className="p-0">
              <TelegramConversation
                customerId={customer.id}
                customerName={customer.name}
                customerEmail={customer.email}
                botUsername={telegramBotUsername}
                telegramChatId={telegramChatId}
                initialMessages={telegramMessages}
                initialNextCursor={telegramNextCursor}
              />
            </CardContent>
          </Card>
        )}

        {activeTab === 'requests' && customer.serviceRequests && (
          <div className="space-y-3">
            {customer.serviceRequests.map((req) => (
              <ServiceRequestCard
                key={req.id}
                request={req}
                smsEnabled={smsEnabled}
                customerPhone={customer.phone}
                customerName={customer.name}
                customerId={customer.id}
              />
            ))}
          </div>
        )}
      </div>
      <CustomerForm open={showEditForm} onOpenChange={setShowEditForm} customer={customer} />
    </div>
  )
}

export interface DocumentRow {
  id: string
  href: string
  number: string | null
  title: string
  vehicle: { make: string; model: string; year: number; licensePlate: string | null } | null
  status: string
  date: Date
  total: number
}

export type DocumentSortKey = 'number' | 'title' | 'vehicle' | 'status' | 'date' | 'total'

const DOCUMENT_SORT_KEYS: DocumentSortKey[] = [
  'number',
  'title',
  'vehicle',
  'status',
  'date',
  'total',
]

/**
 * The rows a customer's invoice or quote list shows, searched and sorted as the
 * reader sees them: a status matches and sorts by its label, not its stored value.
 */
export function visibleDocuments(
  rows: DocumentRow[],
  {
    search,
    sortBy,
    sortOrder,
    vehicleLabel,
    statusLabel,
  }: {
    search: string
    sortBy: DocumentSortKey
    sortOrder: 'asc' | 'desc'
    vehicleLabel: (v: DocumentRow['vehicle']) => string
    statusLabel: (status: string) => string
  }
): DocumentRow[] {
  const term = search.trim().toLowerCase()
  const filtered = term
    ? rows.filter((row) =>
        [
          row.number,
          row.title,
          vehicleLabel(row.vehicle),
          row.vehicle?.licensePlate,
          row.status,
          // What the badge says, so searching for the status you see finds it.
          statusLabel(row.status),
        ]
          .filter(Boolean)
          .some((field) => field!.toLowerCase().includes(term))
      )
    : rows

  const dir = sortOrder === 'asc' ? 1 : -1
  // Sorting a copy: `rows` is derived from props on every render, but
  // mutating it would still reorder the array the caller just built.
  return [...filtered].sort((a, b) => {
    switch (sortBy) {
      case 'number':
        // Unnumbered drafts sort to the end either way rather than
        // bunching at the top under an empty string.
        if (!a.number || !b.number) return a.number ? -1 : b.number ? 1 : 0
        return a.number.localeCompare(b.number, undefined, { numeric: true }) * dir
      case 'title':
        return a.title.localeCompare(b.title) * dir
      case 'vehicle': {
        // Parts-only rows have no vehicle; keep them at the end either way
        // rather than letting an empty label head the ascending sort.
        const av = vehicleLabel(a.vehicle)
        const bv = vehicleLabel(b.vehicle)
        if (!av || !bv) return av ? -1 : bv ? 1 : 0
        return av.localeCompare(bv) * dir
      }
      case 'status':
        return statusLabel(a.status).localeCompare(statusLabel(b.status)) * dir
      case 'total':
        return (a.total - b.total) * dir
      default:
        return (a.date.getTime() - b.date.getTime()) * dir
    }
  })
}

/// Shared list for the customer's invoices and quotes: the two differ only in
/// which number and date they carry, so the rows are normalised before they
/// get here. Both lists are loaded whole (one customer's documents, not the
/// whole org), so search and sort run in memory rather than round-tripping.
function DocumentList({
  rows,
  statusKind,
  statusLabel,
  numberLabel,
  emptyLabel,
  search,
  sortBy,
  sortOrder,
  onQueryChange,
}: {
  rows: DocumentRow[]
  /** Which statuses the rows carry, so each is drawn in that status's own colour. */
  statusKind: StatusKind
  /** The status as the reader's language says it: invoices and quotes have their own. */
  statusLabel: (status: string) => string
  numberLabel: string
  emptyLabel: string
  search: string
  sortBy: DocumentSortKey
  sortOrder: 'asc' | 'desc'
  onQueryChange: (params: {
    search?: string
    sortBy?: DocumentSortKey
    sortOrder?: 'asc' | 'desc'
  }) => void
}) {
  const t = useTranslations('customers.detail')
  const router = useRouter()
  const { formatDate } = useFormatDate()
  const formatCurrency = useFormatCurrency()
  const tableNav = useTableKeyboardNav()

  const vehicleLabel = useCallback(
    (v: DocumentRow['vehicle']) => (v ? `${vehicleName(v)}` : ''),
    []
  )

  const {
    value: searchInput,
    setValue: setSearchInput,
    commitNow: handleSearchSubmit,
  } = useDebouncedSearch(search, (term) => onQueryChange({ search: term }))

  const visibleRows = useMemo(
    () => visibleDocuments(rows, { search, sortBy, sortOrder, vehicleLabel, statusLabel }),
    [rows, search, sortBy, sortOrder, vehicleLabel, statusLabel]
  )

  const handleSort = (column: DocumentSortKey) => {
    // First click on a new column sorts descending for dates and amounts and
    // ascending for text, which is what people expect from each.
    const defaultOrder = column === 'date' || column === 'total' ? 'desc' : 'asc'
    const nextOrder =
      sortBy === column ? (sortOrder === 'asc' ? 'desc' : 'asc') : (defaultOrder as 'asc' | 'desc')
    onQueryChange({ sortBy: column, sortOrder: nextOrder })
  }

  const SortIcon = ({ column }: { column: DocumentSortKey }) => {
    if (sortBy !== column) return <ArrowUpDown className="ml-1 h-3 w-3 opacity-50" />
    return sortOrder === 'asc' ? (
      <ArrowUp className="ml-1 h-3 w-3" />
    ) : (
      <ArrowDown className="ml-1 h-3 w-3" />
    )
  }

  const SortableHead = ({ column, label }: { column: DocumentSortKey; label: string }) => (
    <button
      type="button"
      className="flex items-center hover:text-foreground"
      onClick={() => handleSort(column)}
    >
      {label}
      <SortIcon column={column} />
    </button>
  )

  const displayVehicle = (v: DocumentRow['vehicle']) =>
    vehicleLabel(v) || t('documentTable.noVehicle')

  return (
    // Sized off its own width, not the screen's: beside the sidebar an upright
    // tablet leaves about as much room as a phone.
    <div className="@container space-y-3">
      <div className="flex flex-col gap-2 @lg:flex-row @lg:items-center">
        <form onSubmit={handleSearchSubmit} className="relative w-full @lg:max-w-sm">
          <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder={t('documentTable.searchPlaceholder')}
            aria-label={t('documentTable.searchPlaceholder')}
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            className="h-9 pl-9"
            {...tableNav.searchInputProps}
          />
        </form>
        {/* The cards have no column headers to click, so the sort lives here.
            Once the table shows, its headers take over. */}
        <Select
          value={`${sortBy}:${sortOrder}`}
          onValueChange={(v) => {
            const [column, order] = v.split(':')
            onQueryChange({
              sortBy: column as DocumentSortKey,
              sortOrder: order as 'asc' | 'desc',
            })
          }}
        >
          <SelectTrigger className="h-9 w-full @lg:w-auto @2xl:hidden">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {DOCUMENT_SORT_KEYS.flatMap((key) =>
              (['asc', 'desc'] as const).map((order) => (
                <SelectItem key={`${key}:${order}`} value={`${key}:${order}`}>
                  {`${key === 'number' ? numberLabel : t(`documentTable.${key}`)} ${t(
                    `documentTable.sort.${order}`
                  )}`}
                </SelectItem>
              ))
            )}
          </SelectContent>
        </Select>
      </div>

      {visibleRows.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center py-12">
            <FileText className="mb-3 h-10 w-10 text-muted-foreground/40" />
            <p className="text-sm text-muted-foreground">
              {search ? t('documentTable.noMatches') : emptyLabel}
            </p>
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Card list (phones and tablets) */}
          <div className="space-y-2 @2xl:hidden">
            {visibleRows.map((row) => (
              <button
                key={row.id}
                type="button"
                onClick={() => router.push(row.href)}
                className="w-full rounded-lg border bg-card p-3 text-left active:bg-muted/50"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{row.title}</p>
                    {row.number && (
                      <p className="font-mono text-xs text-muted-foreground">{row.number}</p>
                    )}
                  </div>
                  <span className="shrink-0 font-semibold">{formatCurrency(row.total)}</span>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  <StatusBadge kind={statusKind} status={row.status}>
                    {statusLabel(row.status)}
                  </StatusBadge>
                  <span className="font-mono">{formatDate(row.date)}</span>
                  <span className="truncate">{displayVehicle(row.vehicle)}</span>
                </div>
              </button>
            ))}
          </div>

          {/* Table, once there is room */}
          <div className="hidden rounded-lg border @2xl:block" {...tableNav.containerProps}>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[110px]">
                    <SortableHead column="number" label={numberLabel} />
                  </TableHead>
                  <TableHead>
                    <SortableHead column="title" label={t('documentTable.title')} />
                  </TableHead>
                  <TableHead className="hidden @4xl:table-cell">
                    <SortableHead column="vehicle" label={t('documentTable.vehicle')} />
                  </TableHead>
                  <TableHead className="w-[110px]">
                    <SortableHead column="status" label={t('documentTable.status')} />
                  </TableHead>
                  <TableHead className="w-[100px]">
                    <SortableHead column="date" label={t('documentTable.date')} />
                  </TableHead>
                  <TableHead className="w-[110px]">
                    <div className="flex justify-end">
                      <SortableHead column="total" label={t('documentTable.total')} />
                    </div>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visibleRows.map((row) => (
                  <TableRow
                    key={row.id}
                    className="cursor-pointer"
                    {...interactiveRow(() => router.push(row.href))}
                  >
                    <TableCell className="font-mono text-xs">{row.number || '-'}</TableCell>
                    <TableCell className="max-w-0">
                      <div className="truncate font-medium">{row.title}</div>
                    </TableCell>
                    <TableCell className="hidden text-sm @4xl:table-cell">
                      {displayVehicle(row.vehicle)}
                    </TableCell>
                    <TableCell>
                      <StatusBadge kind={statusKind} status={row.status}>
                        {statusLabel(row.status)}
                      </StatusBadge>
                    </TableCell>
                    <TableCell className="font-mono text-xs">{formatDate(row.date)}</TableCell>
                    <TableCell className="text-right font-semibold">
                      {formatCurrency(row.total)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </>
      )}
    </div>
  )
}

/** Exported for its test: the days it prints are the workshop's, not the viewer's. */
export function ServiceRequestCard({
  request,
  smsEnabled,
  customerPhone,
  customerName,
  customerId,
}: {
  request: ServiceRequestItem
  smsEnabled: boolean
  customerPhone: string | null
  customerName: string
  customerId: string
}) {
  const t = useTranslations('customers.serviceRequests')
  const tRequest = useTranslations('portal.status.request')
  // The wished day is stored as midnight on the workshop's clock, so it is
  // read back on that clock: in the browser's zone it is the day before for
  // anyone looking from further west.
  const { formatDate } = useFormatDate()
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [notes, setNotes] = useState(request.adminNotes ?? '')
  const [showNotes, setShowNotes] = useState(false)
  const [showSmsDialog, setShowSmsDialog] = useState(false)

  const statusConfig: Record<
    string,
    { label: string; variant: 'default' | 'secondary' | 'outline'; icon: React.ReactNode }
  > = {
    pending: { label: t('statusNew'), variant: 'secondary', icon: <Clock className="h-3 w-3" /> },
    converted: {
      label: t('statusConverted'),
      variant: 'default',
      icon: <CheckCircle2 className="h-3 w-3" />,
    },
    dismissed: { label: t('statusDismissed'), variant: 'outline', icon: <X className="h-3 w-3" /> },
    // The customer took it back from their booking link.
    cancelled: {
      label: tRequest('cancelled'),
      variant: 'outline',
      icon: <X className="h-3 w-3" />,
    },
  }

  const config = statusConfig[request.status] ?? statusConfig.pending

  const workOrderId = convertedWorkOrderId(request.adminNotes)

  const { answerRequest, answerDialog } = useRequestAnswer()

  const handleCreateWorkOrder = () => {
    startTransition(async () => {
      const result = await createWorkOrderFromRequest(request.id)
      if (result.success && result.data) {
        const { vehicleId, serviceRecordId } = result.data
        toast.success(t('workOrderCreated'))
        await answerRequest(request.id, () =>
          router.push(`/vehicles/${vehicleId}/service/${serviceRecordId}`)
        )
      } else {
        toast.error(result.error ?? t('workOrderError'))
      }
    })
  }

  const handleDismiss = () => {
    startTransition(async () => {
      const result = await updateServiceRequest(request.id, {
        status: 'dismissed',
        adminNotes: notes,
      })
      if (result.success) {
        toast.success(t('requestDismissed'))
        await answerRequest(request.id, () => router.refresh())
      } else {
        toast.error(result.error ?? t('dismissError'))
      }
    })
  }

  const handleSaveNotes = () => {
    startTransition(async () => {
      const result = await updateServiceRequest(request.id, { adminNotes: notes })
      if (result.success) {
        toast.success(t('notesSaved'))
        router.refresh()
      } else {
        toast.error(result.error ?? t('notesSaveError'))
      }
    })
  }

  const canSms = smsEnabled && !!customerPhone
  const vehicleDisplay = `${vehicleName(request.vehicle)}`
  // A request from the portal can start with the quick choice the customer picked.
  const words = request.words ?? { topic: null, body: request.description }

  return (
    <>
      <Card>
        <CardContent className="p-4">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <p className="text-sm font-medium">{vehicleDisplay}</p>
                <Badge variant={config.variant} className="gap-1">
                  {config.icon}
                  {config.label}
                </Badge>
              </div>
              {words.topic && (
                <p data-request-topic className="mt-1 text-sm font-medium">
                  {words.topic}
                </p>
              )}
              <p
                className={`text-sm text-muted-foreground whitespace-pre-wrap ${words.topic ? 'mt-0.5' : 'mt-1'}`}
              >
                {words.body}
              </p>
              <div className="mt-2 flex gap-3 text-xs text-muted-foreground">
                <span>{t('submitted', { date: formatDate(new Date(request.createdAt)) })}</span>
                {request.preferredDate && (
                  <span>
                    {t(
                      request.preferredTime === 'morning'
                        ? 'preferredMorning'
                        : request.preferredTime === 'afternoon'
                          ? 'preferredAfternoon'
                          : 'preferred',
                      { date: formatDate(new Date(request.preferredDate)) }
                    )}
                  </span>
                )}
              </div>
              <ServiceRequestFiles urls={request.attachments} />
              {request.adminNotes && !showNotes && (
                <p className="mt-2 text-xs text-muted-foreground">
                  <span className="font-medium">{t('staffNotes')}</span> {request.adminNotes}
                </p>
              )}
            </div>
          </div>

          {/* Actions */}
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t pt-3">
            {request.status === 'pending' && (
              <>
                <Button size="sm" onClick={handleCreateWorkOrder} disabled={isPending}>
                  {isPending ? (
                    <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                  ) : (
                    <Plus className="mr-1 h-3 w-3" />
                  )}
                  {t('createWorkOrder')}
                </Button>
                {canSms && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setShowSmsDialog(true)}
                    disabled={isPending}
                  >
                    <MessageSquare className="mr-1 h-3 w-3" />
                    {t('contactCustomer')}
                  </Button>
                )}
                <Button size="sm" variant="ghost" onClick={handleDismiss} disabled={isPending}>
                  <X className="mr-1 h-3 w-3" />
                  {t('dismiss')}
                </Button>
              </>
            )}
            {request.status === 'converted' && workOrderId && (
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  router.push(`/vehicles/${request.vehicle.id}/service/${workOrderId}`)
                }
              >
                <ExternalLink className="mr-1 h-3 w-3" />
                {t('viewWorkOrder')}
              </Button>
            )}
            {(request.status === 'converted' || request.status === 'dismissed') && (
              <Button
                size="sm"
                variant="outline"
                disabled={isPending}
                onClick={() => startTransition(() => answerRequest(request.id))}
              >
                <Send className="mr-1 h-3 w-3" />
                {t('tellCustomer')}
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => setShowNotes(!showNotes)}>
              <Pencil className="mr-1 h-3 w-3" />
              {showNotes ? t('hideNotes') : t('notes')}
            </Button>
          </div>

          {showNotes && (
            <div className="mt-3 space-y-2">
              <Textarea
                placeholder={t('notesPlaceholder')}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={2}
              />
              <Button data-save-shortcut size="sm" onClick={handleSaveNotes} disabled={isPending}>
                {isPending && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
                {t('saveNotes')}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {answerDialog}

      {canSms && (
        <SendSmsDialog
          open={showSmsDialog}
          onOpenChange={setShowSmsDialog}
          customerId={customerId}
          customerName={customerName}
          customerPhone={customerPhone!}
          entityLabel={t('smsLabel')}
          defaultMessage={
            request.smsText ?? t('smsDefault', { name: customerName, vehicle: vehicleDisplay })
          }
          relatedEntityType="service_request"
          relatedEntityId={request.id}
        />
      )}
    </>
  )
}
