'use client'

import { useDateSettings } from '@/components/date-settings-context'
import { workshopTodayKey } from '@/lib/workshop-datetime'
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { useFormatter, useTranslations } from 'next-intl'
import { useFormatDate } from '@/lib/use-format-date'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { DateInput } from '@/components/ui/date-input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { SearchableSelect } from '@/components/ui/searchable-select'
import { StackedField } from '@/components/stacked-field'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu'
import { TableContextMenuHint } from '@/components/table-context-menu-hint'
import { TableCellLink } from '@/components/table-cell-link'
import { Car, Loader2, Plus, Pause, Play, Trash2, User, Zap, X } from 'lucide-react'
import { useConfirm } from '@/components/confirm-dialog'
import { useFormatCurrency } from '@/components/currency-settings-context'
import { TAX_APPLIES_TO_ALL, type TaxApplies } from '@/lib/taxable-lines'
import { LINE_TOTAL_MAX, QUANTITY_MAX, READING_MAX, UNIT_PRICE_MAX } from '@/lib/input-limits'
import {
  findServiceFormProblem,
  laborRowHasContent,
  partRowHasContent,
} from '@/features/vehicles/Lib/validateServiceForm'
import { recurringTotals } from '../Lib/recurringTotals'
import {
  createRecurringInvoice,
  toggleRecurringInvoice,
  deleteRecurringInvoice,
  processRecurringInvoices,
} from '../Actions/recurringInvoiceActions'
import { toast } from 'sonner'
import { vehicleName } from '@/lib/vehicle-name'

interface Vehicle {
  id: string
  make: string
  model: string
  year: number
  customer: { id: string; name: string; taxExempt?: boolean } | null
}

interface TemplatePart {
  id: string
  name: string
  partNumber: string | null
  quantity: number
  unitPrice: number
}

interface TemplateLabor {
  id: string
  description: string
  hours: number
  rate: number
  /** A shop fee is a labor row told apart by this, and is taxed by its own rule. */
  pricingType?: string | null
}

interface RecurringInvoice {
  id: string
  title: string
  description: string | null
  frequency: string
  nextRunDate: Date
  endDate: Date | null
  isActive: boolean
  lastRunAt: Date | null
  runCount: number
  type: string
  cost: number
  taxRate: number
  taxInclusive: boolean
  /** The split a workshop with several taxes charges, copied onto each invoice. */
  taxComponents?: unknown
  invoiceNotes: string | null
  vehicleId: string
  vehicle: {
    id: string
    make: string
    model: string
    year: number
    customer: { id: string; name: string; taxExempt?: boolean } | null
  }
  templateParts: TemplatePart[]
  templateLabor: TemplateLabor[]
}

interface RecurringInvoicesClientProps {
  invoices: RecurringInvoice[]
  vehicles: Vehicle[]
  currencyCode: string
  /**
   * Which kinds of line the workshop taxes. A template's lines carry no
   * choice of their own, so the total shown is what the next invoice will
   * come to under today's rule.
   */
  taxApplies?: TaxApplies
  /** The workshop's own rate, which a new template starts from like any new job. */
  defaultTaxRate?: number
  /** Whether prices are typed with the tax in them (Settings, Tax). */
  taxInclusive?: boolean
}

const SERVICE_TYPES = [
  { value: 'maintenance', titleKey: 'recurring.serviceTypeMaintenance' },
  { value: 'repair', titleKey: 'recurring.serviceTypeRepair' },
  { value: 'inspection', titleKey: 'recurring.serviceTypeInspection' },
  { value: 'upgrade', titleKey: 'recurring.serviceTypeUpgrade' },
] as const

/**
 * Figures are held as typed and read when the invoice is created: read on every
 * key, a quantity of 0.5 was 1 at the "0" and came out as 1.5.
 */
interface PartRow {
  name: string
  partNumber: string
  quantity: string | number
  unitPrice: string | number
}

interface LaborRow {
  description: string
  hours: string | number
  rate: string | number
}

export default function RecurringInvoicesClient({
  invoices,
  vehicles,
  currencyCode,
  taxApplies = TAX_APPLIES_TO_ALL,
  defaultTaxRate = 0,
  taxInclusive = false,
}: RecurringInvoicesClientProps) {
  const formatCurrency = useFormatCurrency()
  const router = useRouter()
  const t = useTranslations('billing')
  const tCustomer = useTranslations('customers.detail')
  const tService = useTranslations('service')
  const { number: formatNumber } = useFormatter()
  const tTotals = useTranslations('service.totals')
  const tcm = useTranslations('common.contextMenu')
  const { formatDate } = useFormatDate()
  const { timezone } = useDateSettings()
  const tParts = useTranslations('service.parts')
  const confirm = useConfirm()
  const [isPending, startTransition] = useTransition()
  const [showCreate, setShowCreate] = useState(false)

  const frequencyKey: Record<string, string> = {
    weekly: 'recurring.frequencyWeekly',
    biweekly: 'recurring.frequencyBiweekly',
    monthly: 'recurring.frequencyMonthly',
    quarterly: 'recurring.frequencyQuarterly',
    yearly: 'recurring.frequencyYearly',
  }

  // Form state
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [frequency, setFrequency] = useState<
    'weekly' | 'biweekly' | 'monthly' | 'quarterly' | 'yearly'
  >('monthly')
  const [nextRunDate, setNextRunDate] = useState(() => workshopTodayKey(timezone))
  const [endDate, setEndDate] = useState('')
  const [vehicleId, setVehicleId] = useState('')
  const [serviceType, setServiceType] = useState('maintenance')
  const [cost, setCost] = useState('0')
  const [taxRate, setTaxRate] = useState(String(defaultTaxRate))
  const [invoiceNotes, setInvoiceNotes] = useState('')
  const [parts, setParts] = useState<PartRow[]>([])
  const [labor, setLabor] = useState<LaborRow[]>([])

  // Tax exempt is the customer's (Customers, Tax exempt), so the rate is not asked for.
  const customerExempt = Boolean(
    vehicles.find((vehicle) => vehicle.id === vehicleId)?.customer?.taxExempt
  )

  const resetForm = () => {
    setTitle('')
    setDescription('')
    setFrequency('monthly')
    setNextRunDate(workshopTodayKey(timezone))
    setEndDate('')
    setVehicleId('')
    setServiceType('maintenance')
    setCost('0')
    setTaxRate(String(defaultTaxRate))
    setInvoiceNotes('')
    setParts([])
    setLabor([])
  }

  const handleCreate = () => {
    if (!title.trim() || !vehicleId) {
      toast.error(t('recurring.requiredFields'))
      return
    }
    if (endDate && endDate < nextRunDate) {
      toast.error(t('recurring.endBeforeStart'))
      return
    }
    // The work order's own checks, in its own words: a line with a price and no
    // name was left off the invoice without a word.
    const problem = findServiceFormProblem({ title, partItems: parts, laborItems: labor })
    if (problem) {
      toast.error(
        tService(`page.problems.${problem}`, {
          quantity: formatNumber(QUANTITY_MAX),
          price: formatNumber(UNIT_PRICE_MAX),
          total: formatNumber(LINE_TOTAL_MAX),
          reading: formatNumber(READING_MAX),
        })
      )
      return
    }

    startTransition(async () => {
      // An action that cannot reach the server throws instead of answering, so
      // it is caught and reported the way a refusal is.
      const result = await createRecurringInvoice({
        title: title.trim(),
        description: description.trim() || undefined,
        frequency,
        nextRunDate,
        endDate: endDate || undefined,
        vehicleId,
        type: serviceType,
        cost: parseFloat(cost) || 0,
        taxRate: customerExempt ? 0 : parseFloat(taxRate) || 0,
        invoiceNotes: invoiceNotes.trim() || undefined,
        templateParts: parts
          .filter((p) => p.name.trim())
          .map((p) => ({
            name: p.name,
            partNumber: p.partNumber || undefined,
            quantity: Number(p.quantity) || 0,
            unitPrice: Number(p.unitPrice) || 0,
          })),
        templateLabor: labor
          .filter((l) => l.description.trim())
          .map((l) => ({
            description: l.description,
            hours: Number(l.hours) || 0,
            rate: Number(l.rate) || 0,
          })),
      }).catch(() => null)

      if (result?.success) {
        toast.success(t('recurring.created'))
        setShowCreate(false)
        resetForm()
        router.refresh()
      } else {
        toast.error(result?.error || t('recurring.failedCreate'))
      }
    })
  }

  const handleToggle = (id: string) => {
    startTransition(async () => {
      const result = await toggleRecurringInvoice(id).catch(() => null)
      if (result?.success) {
        toast.success(t('recurring.statusUpdated'))
        router.refresh()
      } else {
        toast.error(result?.error || t('recurring.failedUpdate'))
      }
    })
  }

  // Delete sits right beside Pause, so a slip of the finger is asked about
  // before the agreement is gone.
  const handleDelete = async ({ id, title }: { id: string; title: string }) => {
    const ok = await confirm({
      title: t('recurring.deleteTitle'),
      description: t('recurring.deleteDescription', { title }),
      confirmLabel: t('recurring.delete'),
      icon: Trash2,
      destructive: true,
    })
    if (!ok) return
    startTransition(async () => {
      const result = await deleteRecurringInvoice(id).catch(() => null)
      if (result?.success) {
        toast.success(t('recurring.deleted'))
        router.refresh()
      } else {
        toast.error(result?.error || t('recurring.failedDelete'))
      }
    })
  }

  const handleProcessNow = () => {
    startTransition(async () => {
      const result = await processRecurringInvoices().catch(() => null)
      if (result?.success && result.data) {
        toast.success(t('recurring.processed', { count: result.data.processed }))
        router.refresh()
      } else {
        toast.error(result?.error || t('recurring.failedProcess'))
      }
    })
  }

  const addPart = () =>
    setParts([...parts, { name: '', partNumber: '', quantity: 1, unitPrice: 0 }])
  const removePart = (i: number) => setParts(parts.filter((_, idx) => idx !== i))
  const updatePart = (i: number, field: keyof PartRow, value: string | number) => {
    const updated = [...parts]
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(updated[i] as any)[field] = value
    setParts(updated)
  }

  const addLabor = () => setLabor([...labor, { description: '', hours: 0, rate: 0 }])
  const removeLabor = (i: number) => setLabor(labor.filter((_, idx) => idx !== i))
  const updateLabor = (i: number, field: keyof LaborRow, value: string | number) => {
    const updated = [...labor]
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(updated[i] as any)[field] = value
    setLabor(updated)
  }

  const fmt = (n: number) => formatCurrency(n, currencyCode)

  return (
    // Everything below sizes itself off this box, not the screen: beside the
    // sidebar an upright tablet leaves a list about as much room as a phone.
    <div className="@container flex min-h-0 flex-1 flex-col gap-4">
      {/* Header */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <Link href="/billing">
            <Button variant="outline" size="sm">
              {t('recurring.billingHistory')}
            </Button>
          </Link>
          <Button variant="outline" size="sm" disabled>
            {t('recurring.title')}
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={handleProcessNow}
            disabled={isPending}
            className="h-9 md:h-8"
          >
            {isPending ? (
              <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
            ) : (
              <Zap className="mr-1.5 h-4 w-4" />
            )}
            {t('recurring.processNow')}
          </Button>
          <Button
            size="sm"
            onClick={() => setShowCreate(true)}
            disabled={isPending}
            className="h-9 md:h-8"
          >
            <Plus className="mr-1.5 h-4 w-4" />
            {t('recurring.newRecurring')}
          </Button>
        </div>
      </div>

      {/* Table */}
      {invoices.length === 0 ? (
        <Card className="shrink-0">
          <CardContent className="flex flex-col items-center justify-center py-12">
            <p className="text-muted-foreground">{t('recurring.noInvoices')}</p>
          </CardContent>
        </Card>
      ) : (
        <Card className="flex min-h-0 flex-1 flex-col overflow-hidden py-0">
          <CardContent className="flex min-h-0 flex-1 flex-col p-0">
            {/* Card list (phones and tablets) - only this scrolls */}
            <div className="min-h-0 grid flex-1 auto-rows-max grid-cols-1 content-start gap-2 overflow-y-auto p-3 @2xl:grid-cols-2 @5xl:hidden">
              {invoices.map((inv) => {
                const { totalAmount: total } = recurringTotals(inv, taxApplies)
                return (
                  <div key={inv.id} className="rounded-lg border bg-card p-3">
                    <div className="flex items-start justify-between gap-3">
                      <span className="min-w-0 flex-1 truncate font-medium">{inv.title}</span>
                      <span className="shrink-0 font-semibold">{fmt(total)}</span>
                    </div>
                    <p className="truncate text-xs text-muted-foreground">
                      {vehicleName(inv.vehicle)}
                      {inv.vehicle.customer && ` · ${inv.vehicle.customer.name}`}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
                      <Badge variant={inv.isActive ? 'default' : 'secondary'}>
                        {inv.isActive ? t('recurring.statusActive') : t('recurring.statusPaused')}
                      </Badge>
                      <span>{t(frequencyKey[inv.frequency] ?? inv.frequency)}</span>
                      <span className="font-mono">{formatDate(new Date(inv.nextRunDate))}</span>
                      <span>
                        {t('recurring.columnRuns')}: {inv.runCount}
                      </span>
                    </div>
                    <div className="mt-2 flex items-center justify-end gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-9"
                        onClick={() => handleToggle(inv.id)}
                        disabled={isPending}
                      >
                        {inv.isActive ? (
                          <Pause className="mr-1 h-4 w-4" />
                        ) : (
                          <Play className="mr-1 h-4 w-4" />
                        )}
                        {inv.isActive ? t('recurring.pause') : t('recurring.resume')}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-9 text-destructive"
                        onClick={() => handleDelete(inv)}
                        disabled={isPending}
                      >
                        <Trash2 className="mr-1 h-4 w-4" />
                        {t('recurring.delete')}
                      </Button>
                    </div>
                  </div>
                )
              })}
            </div>

            {/* Table, once there is room for it - only the rows scroll */}
            <div className="hidden min-h-0 flex-1 flex-col @5xl:flex">
              <TableContextMenuHint />
              <Table containerClassName="min-h-0 flex-1">
                {/* Inside a Card, so the pinned header takes the card surface. */}
                <TableHeader sticky className="bg-card">
                  <TableRow>
                    <TableHead>{t('recurring.columnTitle')}</TableHead>
                    <TableHead>{t('recurring.columnVehicle')}</TableHead>
                    <TableHead>{t('recurring.columnCustomer')}</TableHead>
                    <TableHead>{t('recurring.columnFrequency')}</TableHead>
                    <TableHead>{t('recurring.columnNextRun')}</TableHead>
                    <TableHead className="text-right">{t('recurring.columnAmount')}</TableHead>
                    <TableHead>{t('recurring.columnStatus')}</TableHead>
                    <TableHead className="text-right">{t('recurring.columnRuns')}</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {invoices.map((inv) => {
                    const { totalAmount: total } = recurringTotals(inv, taxApplies)

                    return (
                      <ContextMenu key={inv.id} modal={false}>
                        <ContextMenuTrigger asChild>
                          <TableRow>
                            <TableCell
                              className="max-w-48 truncate @7xl:max-w-none text-sm font-medium"
                              title={inv.title}
                            >
                              {inv.title}
                            </TableCell>
                            <TableCell className="max-w-40 truncate @7xl:max-w-none text-sm">
                              <TableCellLink href={`/vehicles/${inv.vehicle.id}`}>
                                {vehicleName(inv.vehicle)}
                              </TableCellLink>
                            </TableCell>
                            <TableCell className="max-w-36 truncate text-sm @7xl:max-w-none">
                              {inv.vehicle.customer ? (
                                <TableCellLink href={`/customers/${inv.vehicle.customer.id}`}>
                                  {inv.vehicle.customer.name}
                                </TableCellLink>
                              ) : (
                                '-'
                              )}
                            </TableCell>
                            <TableCell className="text-sm">
                              {t(frequencyKey[inv.frequency] ?? inv.frequency)}
                            </TableCell>
                            <TableCell className="text-sm">
                              {formatDate(new Date(inv.nextRunDate))}
                            </TableCell>
                            <TableCell className="text-right text-sm">{fmt(total)}</TableCell>
                            <TableCell>
                              <Badge variant={inv.isActive ? 'default' : 'secondary'}>
                                {inv.isActive
                                  ? t('recurring.statusActive')
                                  : t('recurring.statusPaused')}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-right text-sm">{inv.runCount}</TableCell>
                            <TableCell className="text-right">
                              <div className="flex items-center justify-end gap-1">
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  className="h-8 w-8"
                                  onClick={() => handleToggle(inv.id)}
                                  disabled={isPending}
                                  aria-label={
                                    inv.isActive ? t('recurring.pause') : t('recurring.resume')
                                  }
                                  title={
                                    inv.isActive ? t('recurring.pause') : t('recurring.resume')
                                  }
                                >
                                  {inv.isActive ? (
                                    <Pause className="h-3.5 w-3.5" />
                                  ) : (
                                    <Play className="h-3.5 w-3.5" />
                                  )}
                                </Button>
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  className="h-8 w-8 text-destructive"
                                  onClick={() => handleDelete(inv)}
                                  disabled={isPending}
                                  aria-label={t('recurring.delete')}
                                  title={t('recurring.delete')}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </Button>
                              </div>
                            </TableCell>
                          </TableRow>
                        </ContextMenuTrigger>
                        <ContextMenuContent className="min-w-52">
                          <ContextMenuItem
                            onClick={() => router.push(`/vehicles/${inv.vehicle.id}`)}
                          >
                            <Car className="mr-2 h-4 w-4" />
                            {tcm('openVehicle')}
                          </ContextMenuItem>
                          {inv.vehicle.customer && (
                            <ContextMenuItem
                              onClick={() => router.push(`/customers/${inv.vehicle.customer?.id}`)}
                            >
                              <User className="mr-2 h-4 w-4" />
                              {tcm('openCustomer')}
                            </ContextMenuItem>
                          )}
                          <ContextMenuSeparator />
                          <ContextMenuItem
                            onClick={() => handleToggle(inv.id)}
                            disabled={isPending}
                          >
                            {inv.isActive ? (
                              <Pause className="mr-2 h-4 w-4" />
                            ) : (
                              <Play className="mr-2 h-4 w-4" />
                            )}
                            {inv.isActive ? t('recurring.pause') : t('recurring.resume')}
                          </ContextMenuItem>
                          <ContextMenuItem
                            variant="destructive"
                            onClick={() => handleDelete(inv)}
                            disabled={isPending}
                          >
                            <Trash2 className="mr-2 h-4 w-4" />
                            {t('recurring.delete')}
                          </ContextMenuItem>
                        </ContextMenuContent>
                      </ContextMenu>
                    )
                  })}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Create dialog */}
      <Dialog open={showCreate} onOpenChange={setShowCreate}>
        <DialogContent className="max-h-[85vh] sm:max-w-2xl" aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>{t('recurring.dialogTitle')}</DialogTitle>
          </DialogHeader>
          <DialogBody className="space-y-4">
            {/* Basic info */}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>{t('recurring.titleLabel')}</Label>
                <Input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={t('recurring.titlePlaceholder')}
                />
              </div>
              <div className="space-y-1.5">
                <Label>{t('recurring.vehicleLabel')}</Label>
                <SearchableSelect
                  value={vehicleId}
                  onValueChange={setVehicleId}
                  placeholder={t('recurring.selectVehicle')}
                  options={vehicles.map((v) => ({
                    value: v.id,
                    label: `${vehicleName(v)}${v.customer ? ` (${v.customer.name})` : ''}`,
                  }))}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label>{t('recurring.descriptionLabel')}</Label>
              <Textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={2}
              />
            </div>

            {/* Schedule */}
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label>{t('recurring.frequencyLabel')}</Label>
                <Select
                  value={frequency}
                  onValueChange={(v) => setFrequency(v as typeof frequency)}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="weekly">{t('recurring.frequencyWeekly')}</SelectItem>
                    <SelectItem value="biweekly">{t('recurring.frequencyBiweekly')}</SelectItem>
                    <SelectItem value="monthly">{t('recurring.frequencyMonthly')}</SelectItem>
                    <SelectItem value="quarterly">{t('recurring.frequencyQuarterly')}</SelectItem>
                    <SelectItem value="yearly">{t('recurring.frequencyYearly')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>{t('recurring.startDate')}</Label>
                <DateInput value={nextRunDate} onChange={setNextRunDate} />
              </div>
              <div className="space-y-1.5">
                <Label>{t('recurring.endDate')}</Label>
                <DateInput
                  value={endDate}
                  onChange={setEndDate}
                  placeholder={t('recurring.noEndDate')}
                />
              </div>
            </div>

            {/* Pricing */}
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label>{t('recurring.serviceType')}</Label>
                <Select value={serviceType} onValueChange={setServiceType}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SERVICE_TYPES.map((st) => (
                      <SelectItem key={st.value} value={st.value}>
                        {t(st.titleKey)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>{t('recurring.baseCost')}</Label>
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  value={cost}
                  onChange={(e) => setCost(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="recurring-tax-rate">{t('recurring.taxRate')}</Label>
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  max="100"
                  id="recurring-tax-rate"
                  value={customerExempt ? '0' : taxRate}
                  disabled={customerExempt}
                  onChange={(e) => setTaxRate(e.target.value)}
                />
                {customerExempt && (
                  <p className="text-xs text-muted-foreground">{tCustomer('taxExemptBadge')}</p>
                )}
              </div>
            </div>

            {taxInclusive && !customerExempt && Number(taxRate) > 0 && (
              <p className="text-xs text-muted-foreground">{tTotals('inclusiveModeHint')}</p>
            )}

            <div className="space-y-1.5">
              <Label>{t('recurring.invoiceNotes')}</Label>
              <Textarea
                value={invoiceNotes}
                onChange={(e) => setInvoiceNotes(e.target.value)}
                rows={2}
              />
            </div>

            {/* Template Parts */}
            <Card className="border shadow-none">
              <CardHeader className="pb-2 pt-3 px-3">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-sm font-medium">
                    {t('recurring.templateParts')}
                  </CardTitle>
                  <Button size="sm" variant="outline" onClick={addPart}>
                    <Plus className="h-3.5 w-3.5 mr-1" /> {t('recurring.addPart')}
                  </Button>
                </div>
              </CardHeader>
              {parts.length > 0 && (
                <CardContent className="px-3 pb-3 space-y-2">
                  {parts.map((p, i) => (
                    // The name leads on a line of its own on a phone, where all
                    // of these side by side left it no width at all.
                    <div
                      key={i}
                      className="grid grid-cols-[1fr_1fr_1fr_auto] items-end gap-2 max-sm:pb-3 max-sm:not-last:border-b sm:grid-cols-[1fr_6rem_4.5rem_6.5rem_auto]"
                    >
                      <StackedField
                        label={t('recurring.partName')}
                        className="col-span-3 sm:col-span-1"
                      >
                        <Input
                          aria-label={t('recurring.partName')}
                          value={p.name}
                          aria-invalid={partRowHasContent(p) && !p.name.trim()}
                          onChange={(e) => updatePart(i, 'name', e.target.value)}
                        />
                      </StackedField>
                      <StackedField label={t('recurring.partNumber')} className="max-sm:order-1">
                        <Input
                          aria-label={t('recurring.partNumber')}
                          value={p.partNumber}
                          onChange={(e) => updatePart(i, 'partNumber', e.target.value)}
                        />
                      </StackedField>
                      <StackedField label={tParts('qty')} className="max-sm:order-1">
                        <Input
                          type="number"
                          min="0"
                          step="any"
                          aria-label={tParts('qty')}
                          value={p.quantity}
                          onChange={(e) => updatePart(i, 'quantity', e.target.value)}
                        />
                      </StackedField>
                      <StackedField label={tParts('unitPrice')} className="max-sm:order-1">
                        <Input
                          type="number"
                          step="0.01"
                          min="0"
                          aria-label={tParts('unitPrice')}
                          value={p.unitPrice}
                          onChange={(e) => updatePart(i, 'unitPrice', e.target.value)}
                        />
                      </StackedField>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-9 w-9"
                        onClick={() => removePart(i)}
                        aria-label={t('recurring.removeRow')}
                        title={t('recurring.removeRow')}
                      >
                        <X className="h-4 w-4" />
                      </Button>
                    </div>
                  ))}
                </CardContent>
              )}
            </Card>

            {/* Template Labor */}
            <Card className="border shadow-none">
              <CardHeader className="pb-2 pt-3 px-3">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-sm font-medium">
                    {t('recurring.templateLabor')}
                  </CardTitle>
                  <Button size="sm" variant="outline" onClick={addLabor}>
                    <Plus className="h-3.5 w-3.5 mr-1" /> {t('recurring.addLabor')}
                  </Button>
                </div>
              </CardHeader>
              {labor.length > 0 && (
                <CardContent className="px-3 pb-3 space-y-2">
                  {labor.map((l, i) => (
                    <div
                      key={i}
                      className="grid grid-cols-[1fr_1fr_auto] items-end gap-2 max-sm:pb-3 max-sm:not-last:border-b sm:grid-cols-[1fr_6rem_6.5rem_auto]"
                    >
                      <StackedField
                        label={t('recurring.description')}
                        className="col-span-2 sm:col-span-1"
                      >
                        <Input
                          aria-label={t('recurring.description')}
                          value={l.description}
                          aria-invalid={laborRowHasContent(l) && !l.description.trim()}
                          onChange={(e) => updateLabor(i, 'description', e.target.value)}
                        />
                      </StackedField>
                      <StackedField label={t('recurring.hours')} className="max-sm:order-1">
                        <Input
                          type="number"
                          step="0.5"
                          min="0"
                          aria-label={t('recurring.hours')}
                          value={l.hours}
                          onChange={(e) => updateLabor(i, 'hours', e.target.value)}
                        />
                      </StackedField>
                      <StackedField label={t('recurring.rate')} className="max-sm:order-1">
                        <Input
                          type="number"
                          step="0.01"
                          min="0"
                          aria-label={t('recurring.rate')}
                          value={l.rate}
                          onChange={(e) => updateLabor(i, 'rate', e.target.value)}
                        />
                      </StackedField>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-9 w-9"
                        onClick={() => removeLabor(i)}
                        aria-label={t('recurring.removeRow')}
                        title={t('recurring.removeRow')}
                      >
                        <X className="h-4 w-4" />
                      </Button>
                    </div>
                  ))}
                </CardContent>
              )}
            </Card>

            {/* Actions */}
          </DialogBody>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setShowCreate(false)
                resetForm()
              }}
            >
              {t('recurring.cancel')}
            </Button>
            <Button data-save-shortcut onClick={handleCreate} disabled={isPending}>
              {isPending && <Loader2 className="h-4 w-4 animate-spin mr-1.5" />}
              {t('recurring.create')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
