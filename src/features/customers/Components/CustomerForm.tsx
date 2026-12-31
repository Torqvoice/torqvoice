'use client'

import { track } from '@/lib/analytics'
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import {
  ADDRESS_MAX_LENGTH,
  EMAIL_MAX_LENGTH,
  NAME_MAX_LENGTH,
  NOTES_MAX_LENGTH,
  SHORT_TEXT_MAX_LENGTH,
  UNIT_PRICE_MAX,
} from '@/lib/input-limits'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Checkbox } from '@/components/ui/checkbox'
import { Textarea } from '@/components/ui/textarea'
import { SearchableSelect } from '@/components/ui/searchable-select'
import { listDesignOptions } from '@/features/invoice-designer/Actions/documentDesignActions'
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { DocsLink } from '@/components/docs-link'
import { useGlassModal } from '@/components/glass-modal'
import { toast } from 'sonner'
import { createCustomer, updateCustomer } from '../Actions/customerActions'
import { createVehicle } from '@/features/vehicles/Actions/vehicleActions'
import { ScanDocumentButton } from '@/features/vehicles/Components/ScanDocumentButton'
import type { VehicleDocumentScan } from '@/features/vehicles/Actions/aiAnalyzeVehicleDocument'
import { Loader2 } from 'lucide-react'
import { clearableInput } from '@/lib/clearable'
import { handleGated } from '@/components/upgrade-gate'
import { useCustomerReferenceEnabled } from '@/components/customer-reference-context'
import { useCurrencySymbol } from '@/components/currency-settings-context'
import { useEInvoicingEnabled } from '@/components/einvoicing-context'
import { CountryPicker } from '@/features/team/Components/CountryPicker'
import { openBooking, useBookingAccess } from '@/components/booking-launcher'
import { useHasRecordCustomFields } from '@/components/record-custom-fields-context'
import {
  CustomFieldsForm,
  type CustomFieldsSave,
} from '@/features/custom-fields/Components/CustomFieldsForm'
import { customFieldsRefusal } from '@/features/custom-fields/Lib/customFieldsRefusal'
import type { CustomFieldError } from '@/features/custom-fields/Lib/customFieldValueRules'
import { useFieldErrors } from '@/components/field-errors'
import { DuplicateWarning } from '@/components/duplicate-warning'
import { type CustomerDuplicates, findCustomerDuplicates } from '../Actions/findCustomerDuplicates'
import { useDialogGuard } from '@/hooks/use-dialog-guard'
import { isPhoneNumber } from '../Lib/phoneNumber'

/** The fields another customer may already have. */
type DuplicateField = keyof CustomerDuplicates
const DUPLICATE_FIELDS: DuplicateField[] = ['email', 'phone', 'name']
const NO_DUPLICATES: CustomerDuplicates = { email: [], phone: [], name: [] }
/** How long the check may take before the form goes on without it. */
const DUPLICATE_CHECK_TIMEOUT_MS = 4000

const hasDuplicates = (found: CustomerDuplicates) =>
  DUPLICATE_FIELDS.some((field) => found[field].length > 0)

interface CustomerFormProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  customer?: {
    id: string
    customerNumber?: string | null
    name: string
    email?: string | null
    phone?: string | null
    address?: string | null
    company?: string | null
    taxId?: string | null
    /** ISO 3166-1; undefined when the caller did not load it, and then never sent. */
    countryCode?: string | null
    /** These are always saved, so a caller has to have loaded them. */
    taxExempt: boolean
    reminderOptOut: boolean
    invoiceDesignId: string | null
    poRequired?: boolean
    /** Always saved, like the switches: a caller has to have loaded it. */
    laborRate: number | null
    notes?: string | null
  }
  /**
   * Prefills a new customer, e.g. with the keeper read off a scanned
   * registration document, or with the number an unknown text came from.
   * Ignored when editing an existing customer.
   */
  defaults?: { name?: string; address?: string; phone?: string }
  onCreated?: (customer: {
    id: string
    name: string
    company: string | null
    laborRate?: number | null
  }) => void
}

export function CustomerForm({
  open,
  onOpenChange,
  customer,
  defaults,
  onCreated,
}: CustomerFormProps) {
  const t = useTranslations('customers.form')
  const tEInvoice = useTranslations('einvoice.customer')
  const { canBook } = useBookingAccess()
  const tc = useTranslations('common')
  const currencySymbol = useCurrencySymbol()
  const router = useRouter()
  const modal = useGlassModal()
  const tv = useTranslations('vehicles.form')
  const [loading, setLoading] = useState(false)
  // What the server refused, said under each field it was about.
  const fieldErrors = useFieldErrors()
  const { reset: resetFieldErrors } = fieldErrors
  useEffect(() => {
    if (!open) resetFieldErrors()
  }, [open, resetFieldErrors])
  // The workshop's own fields for a customer, when it has defined any. They
  // save through their own action: checked before the customer is written,
  // saved under its id once it has one.
  const hasCustomFields = useHasRecordCustomFields('customer')
  const customFieldsSave = useRef<CustomFieldsSave | null>(null)
  const tCustom = useTranslations('settings.customFields')
  // A closed dialog holds no fields: the next one registers its own save.
  useEffect(() => {
    if (!open) customFieldsSave.current = null
  }, [open])
  const [taxExempt, setTaxExempt] = useState(customer?.taxExempt ?? false)
  // The workshop's saved invoice designs, fetched when the dialog opens so
  // the three places this form is used need not each carry the list. Radix
  // reserves "" as a value, so "follow the default" is a sentinel.
  const FOLLOW_DEFAULT = '__default__'
  const [designOptions, setDesignOptions] = useState<{ id: string; name: string }[]>([])
  const [invoiceDesignId, setInvoiceDesignId] = useState(
    customer?.invoiceDesignId ?? FOLLOW_DEFAULT
  )
  useEffect(() => {
    if (!open) return
    let cancelled = false
    listDesignOptions('invoice').then((result) => {
      if (!cancelled && result.success && result.data) setDesignOptions(result.data)
    })
    return () => {
      cancelled = true
    }
  }, [open])

  const [reminderOptOut, setReminderOptOut] = useState(customer?.reminderOptOut ?? false)
  // "PO required", for a workshop that uses the Reference / PO field. The
  // form stays mounted while the list opens it for one customer after
  // another, so the switch follows whichever customer is open.
  const referenceEnabled = useCustomerReferenceEnabled()
  // The customer's country, for a workshop that sends e-invoices. Follows the
  // open customer like the PO switch below.
  const eInvoicing = useEInvoicingEnabled()
  const [countryCode, setCountryCode] = useState(customer?.countryCode ?? '')
  const openCustomerCountry = customer?.countryCode ?? ''
  useEffect(() => {
    if (open) setCountryCode(openCustomerCountry)
  }, [open, openCustomerCountry])
  const [poRequired, setPoRequired] = useState(customer?.poRequired ?? false)
  const openCustomerId = customer?.id ?? null
  const openCustomerPoRequired = customer?.poRequired ?? false
  useEffect(() => {
    if (open) setPoRequired(openCustomerPoRequired)
  }, [open, openCustomerId, openCustomerPoRequired])
  // The same for the rest of what is kept in state: a save sends all of it, so
  // a value left from the customer open before would be saved on this one.
  const openCustomerTaxExempt = customer?.taxExempt ?? false
  const openCustomerReminderOptOut = customer?.reminderOptOut ?? false
  const openCustomerDesignId = customer?.invoiceDesignId ?? FOLLOW_DEFAULT
  useEffect(() => {
    if (!open) return
    setTaxExempt(openCustomerTaxExempt)
    setReminderOptOut(openCustomerReminderOptOut)
    setInvoiceDesignId(openCustomerDesignId)
  }, [
    open,
    openCustomerId,
    openCustomerTaxExempt,
    openCustomerReminderOptOut,
    openCustomerDesignId,
  ])
  const formRef = useRef<HTMLFormElement>(null)

  // Another customer of the workshop with this email, phone number or name:
  // said under the field with a link, never refused. Asked when a field is
  // left, and before saving values not yet asked about; a save that finds
  // some stops once to show them, and the next save goes ahead.
  const [duplicates, setDuplicates] = useState<CustomerDuplicates>(NO_DUPLICATES)
  const duplicateCheck = useRef<{ key: string; answer: Promise<CustomerDuplicates> } | null>(null)
  const duplicatesShownFor = useRef<string | null>(null)
  useEffect(() => {
    if (open) return
    setDuplicates(NO_DUPLICATES)
    duplicateCheck.current = null
    duplicatesShownFor.current = null
  }, [open])
  /**
   * What to ask about: the three fields as typed, leaving out any an edit
   * did not change, so a customer who already shares a name with another is
   * not warned about it on every save.
   */
  const duplicateQuery = () => {
    const form = formRef.current
    const value = (name: DuplicateField) =>
      ((form?.elements.namedItem(name) as HTMLInputElement | null)?.value ?? '').trim()
    const changed = (name: DuplicateField) => {
      const typed = value(name)
      const saved = (customer?.[name] ?? '').trim()
      return !customer || typed.toLowerCase() !== saved.toLowerCase() ? typed : ''
    }
    const query = {
      name: changed('name'),
      email: changed('email'),
      // A number that is not one is refused anyway; nothing to compare.
      phone: isPhoneNumber(value('phone')) ? changed('phone') : '',
      excludeId: customer?.id,
    }
    return { query, key: JSON.stringify(query) }
  }
  const checkDuplicates = (): { key: string; answer: Promise<CustomerDuplicates> } => {
    const { query, key } = duplicateQuery()
    const asked = duplicateCheck.current
    if (asked?.key === key) {
      // Back to values already asked about: their answer is shown again.
      asked.answer.then((found) => {
        if (isCurrentCheck(asked)) setDuplicates(found)
      })
      return asked
    }
    const answer =
      query.name || query.email || query.phone
        ? Promise.race([
            findCustomerDuplicates(query).then((result) =>
              result.success && result.data ? result.data : NO_DUPLICATES
            ),
            // A slow or failed check never holds the form up.
            new Promise<CustomerDuplicates>((resolve) =>
              setTimeout(() => resolve(NO_DUPLICATES), DUPLICATE_CHECK_TIMEOUT_MS)
            ),
          ]).catch(() => NO_DUPLICATES)
        : Promise.resolve(NO_DUPLICATES)
    const check = { key, answer }
    duplicateCheck.current = check
    answer.then((found) => {
      // Only the answer about what the fields hold now is shown: one that
      // arrives after a field was changed again is about other values.
      if (!isCurrentCheck(check)) return
      setDuplicates(found)
      if (hasDuplicates(found)) duplicatesShownFor.current = key
    })
    return check
  }
  /** Whether a check is still the newest one and about what the fields hold now. */
  const isCurrentCheck = (check: { key: string }) =>
    duplicateCheck.current === check && duplicateQuery().key === check.key
  const duplicateId = (field: DuplicateField) => `duplicate-${field}`
  const duplicateWarning = (field: DuplicateField, message: string) => (
    <DuplicateWarning
      id={duplicateId(field)}
      message={message}
      records={duplicates[field].map((other) => ({
        id: other.id,
        href: `/customers/${other.id}`,
        label: other.company ? `${other.name} (${other.company})` : other.name,
      }))}
    />
  )
  const duplicateDescribedBy = (field: DuplicateField) =>
    duplicates[field].length > 0 ? duplicateId(field) : undefined

  /** Vehicle details from a scanned document, offered once the customer exists. */
  const [scannedVehicle, setScannedVehicle] = useState<VehicleDocumentScan | null>(null)
  const [addVehicle, setAddVehicle] = useState(true)

  // The text fields keep their own values, so typing in them is what counts;
  // the rest is compared.
  const guard = useDialogGuard({
    open,
    onOpenChange,
    within: formRef,
    values: () => [countryCode, taxExempt, reminderOptOut, poRequired, invoiceDesignId],
  })

  const applyScan = (data: VehicleDocumentScan) => {
    guard.markEdited()
    const form = formRef.current
    if (form && data.owner) {
      const setIfEmpty = (name: string, value: string | undefined) => {
        if (!value) return
        const input = form.elements.namedItem(name) as HTMLInputElement | null
        if (input && !input.value) input.value = value
      }
      setIfEmpty('name', data.owner.name)
      setIfEmpty('address', data.owner.address)
    }

    // The papers describe a vehicle too, but only a complete one can be saved:
    // make, model and year are all required.
    const complete = Boolean(data.make && data.model && data.year)
    setScannedVehicle(complete ? data : null)
    setAddVehicle(true)
  }

  const vehicleLabel = (data: VehicleDocumentScan) =>
    [data.year, data.make, data.model].filter(Boolean).join(' ') +
    (data.licensePlate ? ` (${data.licensePlate})` : '')

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const formData = new FormData(e.currentTarget)

    // A phone number with letters in it is said under the field here, in
    // the person's language, before anything is sent.
    if (!isPhoneNumber(String(formData.get('phone') ?? ''))) {
      fieldErrors.report(formRef.current, [{ field: 'phone', issue: 'phone' }])
      toast.error(tc('fieldErrors.notSaved'))
      return
    }

    // Values that match another customer and have not been shown yet are
    // shown first; saving again keeps them.
    const check = checkDuplicates()
    if (duplicatesShownFor.current !== check.key) {
      setLoading(true)
      const found = await check.answer
      setLoading(false)
      // Changed while the check was out: nothing is saved on an answer
      // about other values; the next save asks about these.
      if (!isCurrentCheck(check)) return
      if (hasDuplicates(found)) {
        duplicatesShownFor.current = check.key
        toast.warning(t('duplicateFound'))
        const first = DUPLICATE_FIELDS.find((field) => found[field].length > 0)
        if (first) (formRef.current?.elements.namedItem(first) as HTMLElement | null)?.focus()
        return
      }
    }

    // The workshop's own fields first: one left empty that must not be stops
    // the save here, marked and named on the form. The values then go with
    // the customer's own save, which checks them again and writes both or
    // neither.
    let customFields: Record<string, string> | undefined
    if (hasCustomFields && customFieldsSave.current) {
      const checked = await customFieldsSave.current({ collect: true })
      if (!checked.valid) {
        toast.error(customFieldsRefusal(checked, tCustom))
        return
      }
      customFields = checked.values
    }

    setLoading(true)
    // Empty follows the workshop's rate; a typed 0 is a rate.
    const laborRate = String(formData.get('laborRate') ?? '').trim()
    // An emptied field reaches the update action as '' so it can be cleared.
    const optional = (name: string) => clearableInput(formData.get(name), Boolean(customer))
    const data = {
      name: formData.get('name') as string,
      customerNumber: optional('customerNumber'),
      email: optional('email'),
      phone: optional('phone'),
      address: optional('address'),
      company: optional('company'),
      taxId: optional('taxId'),
      // Sent only where the field is drawn, and when editing only if the
      // customer came with its value: a save must never clear one it did not show.
      ...(eInvoicing && (!customer || customer.countryCode !== undefined) ? { countryCode } : {}),
      taxExempt,
      reminderOptOut,
      // Sent only where the switch is drawn, and when editing only if the
      // customer came with its value: a save must never clear one it did not show.
      ...(referenceEnabled && (!customer || customer.poRequired !== undefined)
        ? { poRequired }
        : {}),
      laborRate: laborRate ? Number(laborRate) : null,
      notes: optional('notes'),
      invoiceDesignId: invoiceDesignId === FOLLOW_DEFAULT ? null : invoiceDesignId,
      ...(customFields ? { customFields } : {}),
    }

    const result = customer
      ? await updateCustomer({ ...data, id: customer.id })
      : await createCustomer(data)

    // Refused by the workshop's own fields: nothing was saved. The fields
    // are marked where they are and the dialog stays open on what was typed.
    if (!result.success && result.customFieldErrors && customFieldsSave.current) {
      await customFieldsSave.current({ refuse: result.customFieldErrors as CustomFieldError[] })
      toast.error(result.error || t('saveError'))
      setLoading(false)
      return
    }

    // Refused by the customer's own rules (an email that is not one, a
    // field too long): each is said under its field, the first is focused,
    // and everything typed stays where it is.
    if (!result.success && result.fieldErrors?.length) {
      const unplaced = fieldErrors.report(formRef.current, result.fieldErrors)
      toast.error(
        unplaced.length > 0
          ? unplaced.map((error) => fieldErrors.text(error)).join(' ')
          : tc('fieldErrors.notSaved')
      )
      setLoading(false)
      return
    }

    if (result.success) {
      if (!customer) track('customer:create')
      const created = result.data as
        | { id: string; name: string; company: string | null }
        | undefined
      if (!customer && created && !onCreated && canBook) {
        // Never a dead end: a customer added on their own can be booked in
        // straight from the confirmation.
        const start = { id: created.id, name: created.name, company: created.company ?? null }
        toast.success(t('customerCreated'), {
          action: { label: t('bookAppointment'), onClick: () => openBooking({ customer: start }) },
        })
      } else {
        toast.success(customer ? t('customerUpdated') : t('customerCreated'))
      }
      const customerId = customer?.id ?? created?.id

      // The scanned papers describe a vehicle too, and the customer it belongs
      // to only exists now.
      if (scannedVehicle && addVehicle && customerId) {
        const vehicleResult = await createVehicle({
          make: scannedVehicle.make as string,
          model: scannedVehicle.model as string,
          year: scannedVehicle.year as number,
          vin: scannedVehicle.vin,
          licensePlate: scannedVehicle.licensePlate,
          color: scannedVehicle.color,
          fuelType: scannedVehicle.fuelType,
          engineSize: scannedVehicle.engineSize,
          mileage: 0,
          customerId,
        })
        if (vehicleResult.success) {
          toast.success(tv('vehicleAdded'))
        } else {
          toast.error(vehicleResult.error || tv('saveError'))
        }
      }

      setScannedVehicle(null)
      onOpenChange(false)
      if (!customer && created && onCreated) {
        onCreated({ id: created.id, name: created.name, company: created.company ?? null })
      }
      router.refresh()
    } else {
      if (!handleGated(result)) {
        modal.open('error', tc('errors.error'), result.error || t('saveError'))
      }
    }

    setLoading(false)
  }

  // "Kari Nordmann · Nordmann AS": who is open, under the title, when editing
  const customerIdentity = customer
    ? [customer.name, customer.company].filter(Boolean).join(' · ')
    : null

  return (
    <Dialog open={open} onOpenChange={guard.onOpenChange}>
      <DialogContent
        className="max-h-[90vh] sm:max-w-5xl"
        onInteractOutside={guard.onInteractOutside}
      >
        <DialogHeader>
          <DialogTitle>{customer ? t('editTitle') : t('addTitle')}</DialogTitle>
          <DocsLink href="/docs/features/customers" variant="hint" className="self-start" />
          {/* Which customer is open, so the title line answers it before the fields do */}
          <DialogDescription className={customerIdentity ? undefined : 'sr-only'}>
            {customerIdentity ?? (customer ? t('editTitle') : t('addTitle'))}
          </DialogDescription>
        </DialogHeader>

        <form
          key={
            customer?.id ??
            `${defaults?.name ?? ''}|${defaults?.address ?? ''}|${defaults?.phone ?? ''}`
          }
          ref={formRef}
          onSubmit={handleSubmit}
          // A refused field's mark goes as soon as it is changed.
          onChange={(e) => {
            const name = (e.target as Element).getAttribute('name') ?? ''
            fieldErrors.clear(name)
            // What another customer has was about what was typed before,
            // and so is a check still on its way: it is dropped, so its
            // answer cannot put an old warning under the new value.
            if ((DUPLICATE_FIELDS as string[]).includes(name)) {
              duplicateCheck.current = null
              duplicatesShownFor.current = null
              setDuplicates((prev) =>
                prev[name as DuplicateField].length ? { ...prev, [name]: [] } : prev
              )
            }
          }}
          className="flex min-h-0 flex-1 flex-col"
        >
          <DialogBody className="grid content-start gap-x-8 gap-y-4 md:grid-cols-2">
            {/* The keeper on a registration document is a customer waiting to be typed in */}
            <div className="space-y-3 md:col-span-2">
              <ScanDocumentButton onScanned={applyScan} />

              {scannedVehicle && (
                <label className="flex cursor-pointer items-center gap-3 rounded-lg border border-dashed border-border bg-muted/30 p-3">
                  <Checkbox
                    checked={addVehicle}
                    onCheckedChange={(next) => setAddVehicle(next === true)}
                  />
                  <span className="text-sm">
                    {t('addScannedVehicle', { vehicle: vehicleLabel(scannedVehicle) })}
                  </span>
                </label>
              )}
            </div>

            {/* Left: who the customer is and how to reach them */}
            <div className="space-y-4">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {t('sectionContact')}
              </p>

              <div className="grid grid-cols-[1fr_120px] gap-4">
                <div className="space-y-2">
                  <Label htmlFor="name">{t('nameRequired')}</Label>
                  <Input
                    id="name"
                    name="name"
                    maxLength={NAME_MAX_LENGTH}
                    {...fieldErrors.invalidProps('name', duplicateDescribedBy('name'))}
                    placeholder={t('namePlaceholder')}
                    defaultValue={customer?.name ?? defaults?.name ?? ''}
                    onBlur={() => checkDuplicates()}
                    required
                  />
                  {fieldErrors.message('name')}
                  {duplicateWarning('name', t('duplicateName'))}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="customerNumber">{t('customerNumber')}</Label>
                  <Input
                    id="customerNumber"
                    name="customerNumber"
                    {...fieldErrors.invalidProps('customerNumber')}
                    placeholder={t('customerNumberAuto')}
                    defaultValue={customer?.customerNumber ?? ''}
                    maxLength={20}
                  />
                  {fieldErrors.message('customerNumber')}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="email">{tc('form.email')}</Label>
                  <Input
                    id="email"
                    name="email"
                    maxLength={EMAIL_MAX_LENGTH}
                    {...fieldErrors.invalidProps('email', duplicateDescribedBy('email'))}
                    type="email"
                    placeholder={t('emailPlaceholder')}
                    defaultValue={customer?.email ?? ''}
                    onBlur={() => checkDuplicates()}
                  />
                  {fieldErrors.message('email')}
                  {duplicateWarning('email', t('duplicateEmail'))}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="phone">{tc('form.phone')}</Label>
                  <Input
                    id="phone"
                    name="phone"
                    maxLength={SHORT_TEXT_MAX_LENGTH}
                    {...fieldErrors.invalidProps('phone', duplicateDescribedBy('phone'))}
                    type="tel"
                    inputMode="tel"
                    placeholder={t('phonePlaceholder')}
                    defaultValue={customer?.phone ?? defaults?.phone ?? ''}
                    onBlur={() => checkDuplicates()}
                  />
                  {fieldErrors.message('phone')}
                  {duplicateWarning('phone', t('duplicatePhone'))}
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="address">{tc('form.address')}</Label>
                {/* An address is street, postcode and town, and it prints on
                  the invoice the way it is typed here. One row until there
                  is more, so the form does not open with a tall empty box. */}
                <Textarea
                  id="address"
                  name="address"
                  maxLength={ADDRESS_MAX_LENGTH}
                  {...fieldErrors.invalidProps('address')}
                  placeholder={t('addressPlaceholder')}
                  rows={2}
                  className="min-h-9 resize-none"
                  defaultValue={customer?.address ?? defaults?.address ?? ''}
                />
                {fieldErrors.message('address')}
              </div>
            </div>

            {/* Right: who they are on an invoice */}
            <div className="space-y-4">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {t('sectionBilling')}
              </p>

              <div className="space-y-2">
                <Label htmlFor="company">{tc('form.company')}</Label>
                <Input
                  id="company"
                  name="company"
                  maxLength={NAME_MAX_LENGTH}
                  {...fieldErrors.invalidProps('company')}
                  placeholder={t('companyPlaceholder')}
                  defaultValue={customer?.company ?? ''}
                />
                {fieldErrors.message('company')}
              </div>

              <div className="space-y-2">
                <Label htmlFor="taxId">{t('taxId')}</Label>
                <Input
                  id="taxId"
                  name="taxId"
                  maxLength={SHORT_TEXT_MAX_LENGTH}
                  {...fieldErrors.invalidProps('taxId')}
                  placeholder={t('taxIdPlaceholder')}
                  defaultValue={customer?.taxId ?? ''}
                />
                {fieldErrors.message('taxId')}
                <p className="text-xs text-muted-foreground">{t('taxIdHint')}</p>
              </div>

              {eInvoicing && (!customer || customer.countryCode !== undefined) && (
                <div className="space-y-2">
                  <Label>{tEInvoice('country')}</Label>
                  <CountryPicker
                    value={countryCode}
                    onChange={setCountryCode}
                    showDialCode={false}
                  />
                  <p className="text-xs text-muted-foreground">{tEInvoice('countryHelp')}</p>
                </div>
              )}

              <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
                <div className="space-y-0.5">
                  <Label>{t('taxExempt')}</Label>
                  <p className="text-xs text-muted-foreground">{t('taxExemptHint')}</p>
                </div>
                <Switch checked={taxExempt} onCheckedChange={setTaxExempt} />
              </div>

              <div className="space-y-2">
                <Label htmlFor="laborRate">{t('laborRate', { currency: currencySymbol })}</Label>
                <Input
                  id="laborRate"
                  name="laborRate"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  max={UNIT_PRICE_MAX}
                  step="any"
                  {...fieldErrors.invalidProps('laborRate')}
                  placeholder={t('laborRatePlaceholder')}
                  defaultValue={customer?.laborRate ?? ''}
                />
                {fieldErrors.message('laborRate')}
                <p className="text-xs text-muted-foreground">{t('laborRateHint')}</p>
              </div>

              {designOptions.length > 0 && (
                <div className="space-y-2">
                  <Label>{t('invoiceDesign')}</Label>
                  <SearchableSelect
                    value={invoiceDesignId}
                    onValueChange={setInvoiceDesignId}
                    options={[
                      { value: FOLLOW_DEFAULT, label: t('invoiceDesignDefault') },
                      ...designOptions.map((option) => ({ value: option.id, label: option.name })),
                    ]}
                  />
                  <p className="text-xs text-muted-foreground">{t('invoiceDesignHint')}</p>
                </div>
              )}

              <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
                <div className="space-y-0.5">
                  <Label>{t('reminderOptOut')}</Label>
                  <p className="text-xs text-muted-foreground">{t('reminderOptOutHint')}</p>
                </div>
                <Switch checked={reminderOptOut} onCheckedChange={setReminderOptOut} />
              </div>

              {referenceEnabled && (
                <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
                  <div className="space-y-0.5">
                    <Label htmlFor="poRequired">{t('poRequired')}</Label>
                    <p className="text-xs text-muted-foreground">{t('poRequiredHint')}</p>
                  </div>
                  <Switch id="poRequired" checked={poRequired} onCheckedChange={setPoRequired} />
                </div>
              )}
            </div>

            <div className="space-y-2 md:col-span-2">
              <Label htmlFor="notes">{tc('form.notes')}</Label>
              <Textarea
                id="notes"
                name="notes"
                maxLength={NOTES_MAX_LENGTH}
                {...fieldErrors.invalidProps('notes')}
                placeholder={t('notesPlaceholder')}
                rows={3}
                defaultValue={customer?.notes ?? ''}
              />
              {fieldErrors.message('notes')}
            </div>

            {hasCustomFields && open && (
              <div className="md:col-span-2">
                <CustomFieldsForm
                  embedded
                  entityType="customer"
                  entityId={customer?.id}
                  onValuesReady={(save) => {
                    customFieldsSave.current = save
                  }}
                />
              </div>
            )}
          </DialogBody>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => guard.onOpenChange(false)}>
              {tc('buttons.cancel')}
            </Button>
            <Button data-save-shortcut type="submit" disabled={loading}>
              {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {customer ? tc('buttons.saveChanges') : t('addTitle')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
