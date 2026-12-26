'use client'

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'
import { z } from 'zod'
import { AlertTriangle, Camera, FileText, Info, Loader2, Upload, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { SearchableSelect } from '@/components/ui/searchable-select'
import { useFormatCurrency } from '@/components/currency-settings-context'
import { handleGated } from '@/components/upgrade-gate'
import { IncludedAiNotice, useAiSurface } from '@/features/ai/Components/IncludedAi'
import { ScanUnavailableReason } from '@/features/ai/Components/ScanUnavailableReason'
import type { ScanAvailability } from '@/features/ai/Lib/scanAvailability.server'
import { QUANTITY_MAX, UNIT_PRICE_MAX } from '@/lib/input-limits'
import { roundMoney } from '@/lib/money'
import { useFormatDate } from '@/lib/use-format-date'
import { cn } from '@/lib/utils'
import { getInventoryPartsList } from '../Actions/inventoryActions'
import { receiveSupplierInvoice } from '../Actions/receiveSupplierInvoice'
import type { ReviewedInvoiceLine } from '../Lib/invoiceJobLines'
import { invoicePages, TooManyPagesError } from '../Lib/invoicePages'
import { costFromNetAndTax } from '../Lib/partPricing'
import { MAX_INVOICE_PAGES } from '../Lib/supplierInvoice'

const stockMatchSchema = z.object({
  id: z.string(),
  name: z.string(),
  category: z.string().nullable(),
  unit: z.string().nullable(),
  trackStock: z.boolean(),
})

const answerSchema = z.object({
  invoice: z.object({
    supplier: z.string(),
    invoiceNumber: z.string(),
    currency: z.string(),
    creditNote: z.boolean(),
    netTotal: z.number().nullable(),
    totalsMatch: z.boolean(),
    incomplete: z.boolean(),
    lines: z.array(
      z.object({
        partNumber: z.string(),
        barcode: z.string(),
        name: z.string(),
        quantity: z.number(),
        unit: z.string(),
        netUnitCost: z.number(),
        charge: z.boolean(),
        needsCheck: z.boolean(),
        returned: z.boolean(),
        stock: stockMatchSchema.nullable(),
      })
    ),
  }),
  received: z.object({ note: z.string(), at: z.string() }).nullable(),
})
type Answer = z.infer<typeof answerSchema>
type StockMatch = z.infer<typeof stockMatchSchema>
/** A stocked part as the picker lists it; a match read from the invoice has no number here. */
type StockPart = StockMatch & { partNumber?: string | null }

const refusalSchema = z.object({
  code: z.string(),
  error: z.string(),
  gated: z.object({ feature: z.string(), limit: z.number().optional() }).optional(),
})

/** A line on the review screen. Figures are kept as typed, so a field can be emptied. */
interface Row {
  key: number
  selected: boolean
  name: string
  partNumber: string
  barcode: string
  quantity: string
  unit: string
  cost: string
  /** The stocked part the line goes to; null adds a new one. */
  stock: StockMatch | null
  charge: boolean
  needsCheck: boolean
  returned: boolean
}

const quantityOf = (row: Row) => Number(row.quantity)
const costOf = (row: Row) => Number(row.cost)
const quantityValid = (row: Row) =>
  row.quantity.trim() !== '' && quantityOf(row) > 0 && quantityOf(row) <= QUANTITY_MAX
const costValid = (row: Row) =>
  row.cost.trim() !== '' && costOf(row) >= 0 && costOf(row) <= UNIT_PRICE_MAX
const rowValid = (row: Row) => row.name.trim() !== '' && quantityValid(row) && costValid(row)

/** A line cannot be received into a part whose stock the workshop does not count. */
const uncounted = (row: Row, target: 'job' | 'stock') =>
  target === 'stock' && row.stock?.trackStock === false

function rowsOf(invoice: Answer['invoice'], target: 'job' | 'stock'): Row[] {
  return invoice.lines.map((line, key) => ({
    key,
    // Freight and deposits are for a person to put on a job, not a default,
    // and a return is nothing the workshop bought.
    selected:
      !line.charge &&
      !line.returned &&
      !invoice.creditNote &&
      !(target === 'stock' && line.stock?.trackStock === false),
    name: line.name,
    partNumber: line.partNumber,
    barcode: line.barcode,
    quantity: String(line.quantity),
    unit: line.unit,
    cost: String(line.netUnitCost),
    stock: line.stock,
    charge: line.charge,
    needsCheck: line.needsCheck,
    returned: line.returned || invoice.creditNote,
  }))
}

interface SupplierInvoiceDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Where the lines go: onto the open job, or into stock. */
  target: 'job' | 'stock'
  currencyCode: string
  /** The tax the workshop pays on parts and cannot reclaim, added to each net cost. */
  purchaseTaxPercent?: number | null
  availability: ScanAvailability
  onAddToJob?: (lines: ReviewedInvoiceLine[]) => void
  onReceived?: () => void
}

/**
 * A supplier's invoice, photographed or as a PDF, turned into part lines.
 *
 * Nothing is added until a person has seen every line next to its figures.
 * What the reader was unsure of is marked, and everything can be changed here
 * first: a cost read wrong ends up on a customer's invoice.
 */
export function SupplierInvoiceDialog(props: SupplierInvoiceDialogProps) {
  const { open, onOpenChange, target } = props
  const t = useTranslations('inventory.supplierInvoice')
  // While lines are being saved, and while a review would be lost to a click
  // beside the dialog, it only closes by its own buttons.
  const [saving, setSaving] = useState(false)
  const [reviewing, setReviewing] = useState(false)

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!saving) onOpenChange(next)
      }}
    >
      <DialogContent
        className={cn(reviewing ? 'max-w-[calc(100%-1rem)] sm:max-w-5xl' : 'sm:max-w-lg')}
        closeDisabled={saving}
        onInteractOutside={(event) => {
          if (reviewing) event.preventDefault()
        }}
      >
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription>{t(target === 'job' ? 'introJob' : 'introStock')}</DialogDescription>
        </DialogHeader>
        {/* Mounted with the dialog: the next invoice starts empty. */}
        <InvoiceScan
          {...props}
          saving={saving}
          onSavingChange={setSaving}
          onReviewingChange={setReviewing}
        />
      </DialogContent>
    </Dialog>
  )
}

function InvoiceScan({
  onOpenChange,
  target,
  currencyCode,
  purchaseTaxPercent = null,
  availability,
  onAddToJob,
  onReceived,
  saving,
  onSavingChange,
  onReviewingChange,
}: SupplierInvoiceDialogProps & {
  saving: boolean
  onSavingChange: (saving: boolean) => void
  onReviewingChange: (reviewing: boolean) => void
}) {
  const t = useTranslations('inventory.supplierInvoice')
  const tc = useTranslations('common.buttons')
  const { included, ready } = useAiSurface(availability.available)
  const [files, setFiles] = useState<File[]>([])
  const [reading, setReading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [answer, setAnswer] = useState<Answer | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const cameraInput = useRef<HTMLInputElement>(null)
  const request = useRef<AbortController | null>(null)

  // Closed while reading: the answer has nowhere to go, so it is not waited for.
  useEffect(() => () => request.current?.abort(), [])
  useEffect(() => {
    onReviewingChange(answer !== null)
    return () => onReviewingChange(false)
  }, [answer, onReviewingChange])

  const addFiles = (event: React.ChangeEvent<HTMLInputElement>) => {
    const picked = [...(event.target.files ?? [])]
    event.target.value = ''
    if (picked.length === 0) return
    setError(null)
    setFiles((prev) => [...prev, ...picked])
  }

  const read = async () => {
    if (reading || files.length === 0) return
    setReading(true)
    setError(null)
    const controller = new AbortController()
    request.current = controller
    try {
      let form: FormData
      try {
        const { pages, text } = await invoicePages(files)
        form = new FormData()
        for (const [i, page] of pages.entries()) form.append('pages', page, `page-${i + 1}.jpg`)
        form.append('text', text)
        form.append('target', target)
        form.append('includedAi', String(included))
      } catch (failure) {
        setError(
          failure instanceof TooManyPagesError
            ? t('errors.tooManyPages', { max: MAX_INVOICE_PAGES })
            : t('errors.file')
        )
        return
      }
      if (controller.signal.aborted) return
      const response = await fetch('/api/protected/inventory/supplier-invoice', {
        method: 'POST',
        body: form,
        signal: controller.signal,
      })
      const body: unknown = await response.json().catch(() => null)
      if (controller.signal.aborted) return
      const parsed = response.ok ? answerSchema.safeParse(body) : null
      if (parsed?.success) {
        setAnswer(parsed.data)
        return
      }
      const refusal = refusalSchema.safeParse(body)
      if (refusal.success && handleGated(refusal.data)) return
      setError(refusalText(refusal.success ? refusal.data : null))
    } catch {
      if (!controller.signal.aborted) setError(t('errors.failed'))
    } finally {
      if (!controller.signal.aborted) setReading(false)
    }
  }

  const refusalText = (refusal: z.infer<typeof refusalSchema> | null) => {
    switch (refusal?.code) {
      case 'unreadable':
        return t('errors.unreadable')
      case 'demo':
        return t('errors.demo')
      case 'forbidden':
        return t('errors.forbidden')
      case 'provider':
        // Worded for this person already, by the same code as every AI error.
        return refusal.error
      default:
        return t('errors.failed')
    }
  }

  if (answer) {
    return (
      <InvoiceReview
        answer={answer}
        target={target}
        currencyCode={currencyCode}
        purchaseTaxPercent={purchaseTaxPercent}
        saving={saving}
        onSavingChange={onSavingChange}
        onBack={() => setAnswer(null)}
        onAddToJob={(lines) => {
          onAddToJob?.(lines)
          onOpenChange(false)
        }}
        onReceived={() => {
          onReceived?.()
          onOpenChange(false)
        }}
      />
    )
  }

  const blocked = reading || !availability.available || !ready
  return (
    <>
      <DialogBody className="space-y-4">
        {availability.available ? (
          <>
            <div className="grid gap-2 sm:grid-cols-2">
              <Button
                type="button"
                variant="outline"
                className="h-auto flex-col gap-2 py-6"
                disabled={blocked}
                onClick={() => fileInput.current?.click()}
              >
                <Upload className="h-5 w-5" />
                {t('chooseFile')}
              </Button>
              <Button
                type="button"
                variant="outline"
                className="h-auto flex-col gap-2 py-6 md:hidden"
                disabled={blocked}
                onClick={() => cameraInput.current?.click()}
              >
                <Camera className="h-5 w-5" />
                {t('takePhoto')}
              </Button>
              <p className="self-center text-xs text-muted-foreground">
                {t('fileHint', { max: MAX_INVOICE_PAGES })}
              </p>
            </div>
            <input
              ref={fileInput}
              type="file"
              multiple
              accept="application/pdf,image/jpeg,image/png,image/webp,image/avif"
              aria-label={t('chooseFile')}
              className="hidden"
              onChange={addFiles}
            />
            <input
              ref={cameraInput}
              type="file"
              accept="image/*"
              capture="environment"
              aria-label={t('takePhoto')}
              className="hidden"
              onChange={addFiles}
            />
            {files.length > 0 && (
              <ul className="space-y-1">
                {files.map((file, index) => (
                  <li
                    // Two pages photographed in a row can share a name.
                    key={`${file.name}-${index}`}
                    className="flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm"
                  >
                    <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate">{file.name}</span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 shrink-0"
                      disabled={reading}
                      aria-label={t('removeFile', { name: file.name })}
                      onClick={() => setFiles((prev) => prev.filter((_, i) => i !== index))}
                    >
                      <X className="h-3.5 w-3.5" />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <IncludedAiNotice use="supplierInvoice" />
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            <ScanUnavailableReason availability={availability} />
          </p>
        )}
        {error && <Notice tone="error">{error}</Notice>}
        {reading && (
          <p role="status" className="text-sm text-muted-foreground">
            {t('readingHint')}
          </p>
        )}
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
          {tc('cancel')}
        </Button>
        <Button type="button" onClick={read} disabled={blocked || files.length === 0}>
          {reading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          {reading ? t('reading') : t('read')}
        </Button>
      </DialogFooter>
    </>
  )
}

function Notice({
  tone,
  children,
}: {
  tone: 'warning' | 'error' | 'info'
  children: React.ReactNode
}) {
  const Icon = tone === 'info' ? Info : AlertTriangle
  return (
    <div
      role={tone === 'error' ? 'alert' : undefined}
      className={cn(
        'flex items-start gap-2 rounded-md border px-3 py-2 text-sm',
        tone === 'warning' && 'border-amber-500/40 bg-amber-500/10',
        tone === 'error' && 'border-destructive/40 bg-destructive/10 text-destructive',
        tone === 'info' && 'bg-muted/50 text-muted-foreground'
      )}
    >
      <Icon className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="min-w-0">{children}</div>
    </div>
  )
}

/** The select's value for "not in stock yet"; not an id a part can have. */
const NEW_PART = '__new__'

const COLUMNS = {
  job: '@3xl:grid-cols-[auto_2.4fr_1.2fr_0.8fr_1fr_1fr]',
  stock: '@3xl:grid-cols-[auto_2.2fr_1.1fr_0.7fr_0.9fr_0.9fr_1.6fr]',
}

function InvoiceReview({
  answer,
  target,
  currencyCode,
  purchaseTaxPercent,
  saving,
  onSavingChange,
  onBack,
  onAddToJob,
  onReceived,
}: {
  answer: Answer
  target: 'job' | 'stock'
  currencyCode: string
  purchaseTaxPercent: number | null
  saving: boolean
  onSavingChange: (saving: boolean) => void
  onBack: () => void
  onAddToJob: (lines: ReviewedInvoiceLine[]) => void
  onReceived: () => void
}) {
  const t = useTranslations('inventory.supplierInvoice')
  const tc = useTranslations('common.buttons')
  const formatCurrency = useFormatCurrency()
  const { formatDate } = useFormatDate()
  const id = useId()
  const { invoice } = answer
  const [rows, setRows] = useState(() => rowsOf(invoice, target))
  const [supplier, setSupplier] = useState(invoice.supplier)
  const [number, setNumber] = useState(invoice.invoiceNumber)
  const [received, setReceived] = useState(answer.received)
  const [error, setError] = useState<string | null>(null)
  const [stockParts, setStockParts] = useState<StockPart[]>([])
  const money = (value: number) => formatCurrency(value, currencyCode)

  // Every stocked part, for a line whose number the supplier writes otherwise.
  useEffect(() => {
    if (target !== 'stock') return
    let active = true
    getInventoryPartsList()
      .then((result) => {
        if (active && result.success && result.data)
          setStockParts(result.data.filter((part) => part.trackStock))
      })
      .catch(() => {
        // The matches found by number still work without the list.
      })
    return () => {
      active = false
    }
  }, [target])

  const stockOptions = useMemo(() => {
    const parts = new Map<string, StockPart>(stockParts.map((part) => [part.id, part]))
    for (const { stock } of rows) if (stock && !parts.has(stock.id)) parts.set(stock.id, stock)
    return [
      { value: NEW_PART, label: t('newPart') },
      ...[...parts.values()].map((part) => ({
        value: part.id,
        label: part.name,
        keywords: part.partNumber || undefined,
        hint: part.partNumber || undefined,
      })),
    ]
  }, [stockParts, rows, t])

  const update = (key: number, change: Partial<Row>) =>
    setRows((prev) => prev.map((row) => (row.key === key ? { ...row, ...change } : row)))

  const pickStock = (row: Row, value: string) => {
    const stock =
      value === NEW_PART
        ? null
        : (stockParts.find((part) => part.id === value) ??
          rows.find((other) => other.stock?.id === value)?.stock ??
          row.stock)
    const blocked = uncounted({ ...row, stock }, target)
    // Picked to get the line in, so it is ticked along with it.
    update(row.key, { stock, selected: !blocked && (row.selected || uncounted(row, target)) })
  }

  const chosen = rows.filter((row) => row.selected)
  const invalid = chosen.some((row) => !rowValid(row))
  const sum = roundMoney(
    chosen.reduce((total, row) => total + (rowValid(row) ? quantityOf(row) * costOf(row) : 0), 0)
  )
  const foreign = invoice.currency !== '' && invoice.currency !== currencyCode.toUpperCase()
  const someUnsure = rows.some((row) => row.needsCheck)

  const reviewed = (): ReviewedInvoiceLine[] =>
    chosen.map((row) => ({
      inventoryPartId: row.stock?.id ?? null,
      name: row.name.trim(),
      partNumber: row.partNumber.trim(),
      barcode: row.barcode,
      unit: row.unit || row.stock?.unit || '',
      category: row.stock?.category ?? null,
      quantity: quantityOf(row),
      netUnitCost: roundMoney(costOf(row)),
    }))

  // The dialog takes a moment to fade away, and the second click of a double
  // click still lands on its button: the lines went on the job twice.
  const handedOver = useRef(false)
  const submit = async () => {
    if (handedOver.current || saving || invalid || chosen.length === 0) return
    if (target === 'job') {
      handedOver.current = true
      onAddToJob(reviewed())
      return
    }
    onSavingChange(true)
    setError(null)
    try {
      const result = await receiveSupplierInvoice({
        supplier,
        invoiceNumber: number,
        // The warning is on screen, so pressing the button is the answer to it.
        again: received !== null,
        lines: reviewed().map(({ netUnitCost, category: _category, ...line }) => ({
          ...line,
          unitCost:
            purchaseTaxPercent === null
              ? netUnitCost
              : costFromNetAndTax(netUnitCost, purchaseTaxPercent),
          costTaxPercent: purchaseTaxPercent,
        })),
      })
      if (!result.success || !result.data) {
        setError(result.error || t('errors.save'))
        return
      }
      if (result.data.status === 'receivedBefore') {
        setReceived({ note: result.data.note, at: result.data.at })
        return
      }
      handedOver.current = true
      toast.success(
        t('received', { restocked: result.data.restocked, created: result.data.created })
      )
      onReceived()
    } catch {
      setError(t('errors.save'))
    } finally {
      onSavingChange(false)
    }
  }

  return (
    <>
      <DialogBody className="@container space-y-4">
        {target === 'stock' ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-supplier`}>{t('supplier')}</Label>
              <Input
                id={`${id}-supplier`}
                value={supplier}
                maxLength={200}
                onChange={(e) => setSupplier(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-number`}>{t('invoiceNumber')}</Label>
              <Input
                id={`${id}-number`}
                value={number}
                maxLength={100}
                onChange={(e) => {
                  setNumber(e.target.value)
                  // The warning was about the other number; the save asks again.
                  setReceived(null)
                }}
              />
            </div>
          </div>
        ) : (
          (supplier || number) && (
            <p className="text-sm font-medium">{[supplier, number].filter(Boolean).join(' · ')}</p>
          )
        )}

        {received && (
          <Notice tone="warning">
            {t('receivedBefore', { invoice: received.note, date: formatDate(received.at) })}
          </Notice>
        )}
        {invoice.creditNote && <Notice tone="warning">{t('creditNote')}</Notice>}
        {foreign && (
          <Notice tone="warning">
            {t('otherCurrency', { invoice: invoice.currency, workshop: currencyCode })}
          </Notice>
        )}
        {invoice.incomplete && (
          <Notice tone="warning">{t('incomplete', { count: rows.length })}</Notice>
        )}
        {!invoice.incomplete && !invoice.totalsMatch && invoice.netTotal !== null && (
          <Notice tone="warning">
            {t('totalsDiffer', {
              total: formatCurrency(Math.abs(invoice.netTotal), invoice.currency || currencyCode),
            })}
          </Notice>
        )}
        {someUnsure && <Notice tone="warning">{t('someUnsure')}</Notice>}

        <div className="space-y-2">
          <div
            className={cn(
              'hidden gap-2 text-xs font-medium text-muted-foreground @3xl:grid',
              COLUMNS[target]
            )}
          >
            <span className="w-4" />
            <span>{t('name')}</span>
            <span>{t('partNumber')}</span>
            <span>{t('quantity')}</span>
            <span>{t('netCost')}</span>
            <span className="text-right">{t('lineTotal')}</span>
            {target === 'stock' && <span>{t('goesTo')}</span>}
          </div>
          {rows.map((row) => (
            <ReviewRow
              key={row.key}
              row={row}
              target={target}
              stockOptions={stockOptions}
              total={rowValid(row) ? money(quantityOf(row) * costOf(row)) : '–'}
              disabled={saving}
              onChange={(change) => update(row.key, change)}
              onPickStock={(value) => pickStock(row, value)}
            />
          ))}
        </div>

        {purchaseTaxPercent !== null && purchaseTaxPercent > 0 && (
          <p className="text-xs text-muted-foreground">
            {t('purchaseTax', { rate: purchaseTaxPercent })}
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          {t(target === 'job' ? 'jobNote' : 'stockNote')}
        </p>
        {error && <Notice tone="error">{error}</Notice>}
      </DialogBody>
      <DialogFooter className="items-center sm:justify-between">
        <span className="text-sm font-medium" data-testid="invoice-lines-total">
          {t('selectedTotal', { count: chosen.length, total: money(sum) })}
        </span>
        <div className="flex w-full flex-col-reverse gap-2 sm:w-auto sm:flex-row">
          <Button type="button" variant="outline" disabled={saving} onClick={onBack}>
            {tc('back')}
          </Button>
          <Button
            type="button"
            disabled={saving || invalid || chosen.length === 0}
            onClick={submit}
          >
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {target === 'job'
              ? t('addToJob', { count: chosen.length })
              : received
                ? t('receiveAgain')
                : t('receive', { count: chosen.length })}
          </Button>
        </div>
      </DialogFooter>
    </>
  )
}

function ReviewRow({
  row,
  target,
  stockOptions,
  total,
  disabled,
  onChange,
  onPickStock,
}: {
  row: Row
  target: 'job' | 'stock'
  stockOptions: { value: string; label: string; keywords?: string; hint?: string }[]
  total: string
  disabled: boolean
  onChange: (change: Partial<Row>) => void
  onPickStock: (value: string) => void
}) {
  const t = useTranslations('inventory.supplierInvoice')
  const off = disabled || row.returned
  const blocked = uncounted(row, target)
  const wrong = (bad: boolean) => row.selected && bad
  return (
    <div
      data-testid="invoice-line"
      className={cn(
        'grid grid-cols-2 items-start gap-2 rounded-lg border p-3 @3xl:items-center @3xl:rounded-none @3xl:border-0 @3xl:p-0',
        COLUMNS[target],
        !row.selected && 'opacity-60'
      )}
    >
      <div className="col-span-2 flex items-center gap-2 @3xl:contents">
        <Checkbox
          checked={row.selected}
          disabled={off || blocked}
          aria-label={t('include', { name: row.name })}
          onCheckedChange={(checked) => onChange({ selected: checked === true })}
        />
        <Input
          value={row.name}
          disabled={off}
          maxLength={300}
          aria-label={t('name')}
          aria-invalid={wrong(!row.name.trim())}
          title={row.name}
          onChange={(e) => onChange({ name: e.target.value })}
        />
      </div>
      <Field label={t('partNumber')} className="col-span-2 @3xl:col-span-1">
        <Input
          value={row.partNumber}
          disabled={off}
          maxLength={100}
          aria-label={t('partNumber')}
          onChange={(e) => onChange({ partNumber: e.target.value })}
        />
      </Field>
      <Field label={t('quantity')}>
        <div className="relative">
          <Input
            type="number"
            min="0"
            step="any"
            value={row.quantity}
            disabled={off}
            aria-label={t('quantity')}
            aria-invalid={wrong(!quantityValid(row))}
            className={cn(row.unit && 'pr-9', row.needsCheck && 'border-amber-500')}
            onChange={(e) => onChange({ quantity: e.target.value })}
          />
          {row.unit && (
            <span className="pointer-events-none absolute top-1/2 right-2 max-w-8 -translate-y-1/2 truncate text-xs text-muted-foreground">
              {row.unit}
            </span>
          )}
        </div>
      </Field>
      <Field label={t('netCost')}>
        <Input
          type="number"
          min="0"
          step="0.01"
          value={row.cost}
          disabled={off}
          aria-label={t('netCost')}
          aria-invalid={wrong(!costValid(row))}
          className={cn(row.needsCheck && 'border-amber-500')}
          onChange={(e) => onChange({ cost: e.target.value })}
        />
      </Field>
      <div className="col-span-2 flex justify-between text-sm font-medium tabular-nums @3xl:col-span-1 @3xl:justify-end">
        <span className="text-xs font-normal text-muted-foreground @3xl:hidden">
          {t('lineTotal')}
        </span>
        {total}
      </div>
      {target === 'stock' && (
        <Field label={t('goesTo')} className="col-span-2 @3xl:col-span-1">
          <SearchableSelect
            value={row.stock?.id ?? NEW_PART}
            onValueChange={onPickStock}
            options={stockOptions}
            disabled={off}
            className="w-full"
            aria-label={t('goesTo')}
          />
        </Field>
      )}
      {(row.needsCheck || row.charge || row.returned || blocked) && (
        <p className="col-span-2 text-xs text-muted-foreground @3xl:col-span-full @3xl:pl-6">
          {row.returned
            ? t('returned')
            : blocked
              ? t('uncounted')
              : row.needsCheck
                ? t('checkLine')
                : t('charge')}
        </p>
      )}
    </div>
  )
}

/** The column's name over the field while the row is a card, and gone in the table. */
function Field({
  label,
  className,
  children,
}: {
  label: string
  className?: string
  children: React.ReactNode
}) {
  return (
    <div className={cn('min-w-0 space-y-1 @3xl:space-y-0', className)}>
      <span className="text-xs text-muted-foreground @3xl:hidden" aria-hidden="true">
        {label}
      </span>
      {children}
    </div>
  )
}
