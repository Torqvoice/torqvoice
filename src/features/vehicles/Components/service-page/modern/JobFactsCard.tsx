'use client'

import { JobMeters } from '@/features/meters/Components/JobMeters'
import { WorkOnPicker } from '@/features/equipment/Components/WorkOnPicker'
import { type ComponentProps, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { READING_MAX } from '@/lib/input-limits'
import { Check, ChevronDown } from 'lucide-react'
import { CopyValue, useCopy } from '@/components/copy-value'
import { useFormatCurrency } from '@/components/currency-settings-context'
import { useDateSettings } from '@/components/date-settings-context'
import { useFormatDate } from '@/lib/use-format-date'
import { inspectionDisplayDate } from '@/features/vehicles/Lib/inspectionDueInput'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useConfirm } from '@/components/confirm-dialog'
import { cn } from '@/lib/utils'
import { useServiceType } from '@/components/service-type-context'
import { VehicleCombobox } from '@/features/quotes/Components/VehicleCombobox'
import type { ServiceDetail } from '../../service-detail/types'
import type { InitialData } from '../../service-edit/form-types'
import { formatTypeKey } from '../../../Lib/typeKey'
import { useTypeKeyEnabled } from '@/components/type-key-context'
import { vehicleName as vehicleNameOf } from '@/lib/vehicle-name'
import { useCustomerReferenceEnabled } from '@/components/customer-reference-context'
import { CustomerReferenceField } from '@/features/customer-reference/Components/CustomerReferenceField'
import { setServiceRecordReference } from '@/features/customer-reference/Actions/setServiceRecordReference'
import { ReadingNotice, useReadingNotice } from '../../ReadingNotice'
import { ReadingQuestion } from '../../ReadingQuestion'
import { readingNeedsAnswer } from '../../../Lib/vehicleReading'
import { AddJobCustomer, type AddedCustomer } from './AddJobCustomer'

type PickedVehicle = NonNullable<Parameters<ComponentProps<typeof VehicleCombobox>['onChange']>[1]>

interface JobFactsCardProps {
  record: ServiceDetail
  currencyCode: string
  /**
   * A locked invoice. The card sits outside the page's locked fieldset so that
   * "More info" and the copy buttons keep working; it disables its own
   * editable parts (the vehicle picker and the mileage) instead.
   */
  locked?: boolean
  /** The viewer may not change the job at all, the customer's reference included. */
  viewOnly?: boolean
  initialData: InitialData
  vehicleName: string
  selectedVehicleId: string | null
  setSelectedVehicleId: (id: string) => void
  techName: string
  /** "km" or "mi", for the notice under the reading. */
  distanceUnit?: string
  /** The far-higher reading the person said yes to (useServiceFormState). */
  confirmedReading?: number | null
  /** Says yes to a far-higher reading: it is saved then. */
  onConfirmReading?: (value: number) => void
  initialVehicle?: {
    id: string
    make: string
    model: string
    year: number
    licensePlate: string | null
  } | null
  /** The Reference / PO box, as it is typed and once it has saved. */
  onReferenceChange?: (reference: string) => void
  onReferenceSaved?: () => void
  /**
   * The viewer may edit vehicles, so a job whose vehicle has no owner offers
   * to add one. Without it the empty Customer box is the sentence alone.
   */
  canSetCustomer?: boolean
  /** A customer was put on the vehicle: the page reads the job again. */
  onCustomerAdded?: () => void
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('')
}

/** A name that leads to its own page: plain until hovered, so the card does not read as a list of links. */
const nameLink =
  'rounded-sm underline-offset-2 transition-colors hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

const factLabel = 'text-[11px] font-medium uppercase tracking-wider text-muted-foreground'

/** Whether "More info" was left open, per browser. */
const INFO_OPEN_KEY = 'torqvoice:workOrderVehicleInfoOpen'

/** Stored codes and the vehicle form's words for them. Anything else is shown as stored. */
const FUEL_LABELS: Record<string, string> = {
  gasoline: 'gasoline',
  diesel: 'diesel',
  electric: 'electric',
  hybrid: 'hybrid',
  other: 'other',
  'two-stroke': 'twoStroke',
}
const TRANSMISSION_LABELS: Record<string, string> = {
  automatic: 'automatic',
  manual: 'manual',
  cvt: 'cvt',
  outboard: 'outboard',
  inboard: 'inboard',
}

/**
 * The number plate, drawn as one, and a click copies it. It used to be a
 * second link to the vehicle page, which the name beside it already is; the
 * plate is what gets typed into parts catalogues and registries.
 */
function CopyPlate({ plate, label }: { plate: string; label: string }) {
  const t = useTranslations('service.modern.vehicleInfo')
  const { copied, copy } = useCopy(plate)
  const name = copied ? t('copied') : t('copy', { label })
  return (
    <button
      type="button"
      onClick={copy}
      aria-label={name}
      title={name}
      data-testid="copy-plate"
      className="relative shrink-0 cursor-copy rounded border-2 border-foreground px-2 py-0.5 font-mono text-sm font-medium tracking-wider transition-colors hover:border-primary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className={cn(copied && 'invisible')}>{plate}</span>
      {copied && (
        <span className="absolute inset-0 flex items-center justify-center gap-1 text-xs text-emerald-600">
          <Check className="h-3.5 w-3.5" aria-hidden="true" />
          {t('copied')}
        </span>
      )}
    </button>
  )
}

/**
 * Who the job is for and what it is on, the first thing on the page. It took
 * over from the "Customer & Vehicle" panel and carries the fields that panel
 * owned: the mileage input, the hidden technician
 * name and the vehicle picker, each still in the document exactly once.
 *
 * The customer is read here and edited on the customer's own page; a work
 * order has never been the place a phone number is changed.
 */
export function JobFactsCard({
  record,
  currencyCode,
  locked = false,
  viewOnly = false,
  initialData,
  vehicleName,
  selectedVehicleId,
  setSelectedVehicleId,
  techName,
  initialVehicle,
  onReferenceChange,
  onReferenceSaved,
  distanceUnit,
  confirmedReading = null,
  onConfirmReading,
  canSetCustomer = false,
  onCustomerAdded,
}: JobFactsCardProps) {
  const referenceEnabled = useCustomerReferenceEnabled()
  const t = useTranslations('service')
  const tv = useTranslations('vehicles.form')
  const tInfo = useTranslations('service.modern.vehicleInfo')
  const tDetail = useTranslations('vehicles.detail')
  const serviceType = useServiceType()
  const isMarine = serviceType === 'marine'
  const { formatDate } = useFormatDate()
  const formatCurrency = useFormatCurrency()
  const { timezone } = useDateSettings()
  const confirm = useConfirm()
  const [changingVehicle, setChangingVehicle] = useState(false)
  // The vehicle picked here, and how many picks were taken back: the picker
  // names what was clicked, so it starts over when the answer is no.
  const [picked, setPicked] = useState<PickedVehicle | null>(null)
  const [refusedPicks, setRefusedPicks] = useState(0)
  // What was typed in the reading field since the page loaded; null until then.
  const [readingTyped, setReadingTyped] = useState<string | null>(null)
  const readingInput = useRef<HTMLInputElement>(null)

  // Closed on the server and on the first paint, then as this browser left it:
  // localStorage is not readable before hydration.
  const [infoOpen, setInfoOpen] = useState(false)
  useEffect(() => {
    try {
      setInfoOpen(localStorage.getItem(INFO_OPEN_KEY) === 'true')
    } catch {
      // Private mode: closed, which is the default anyway.
    }
  }, [])
  const toggleInfo = () => {
    const next = !infoOpen
    setInfoOpen(next)
    try {
      localStorage.setItem(INFO_OPEN_KEY, String(next))
    } catch {
      // Not remembered this time; nothing else depends on it.
    }
  }

  // The customer just added here, shown until the page has read the job again.
  const [addedCustomer, setAddedCustomer] = useState<AddedCustomer | null>(null)
  const vehicle = record.vehicle
  const savedCustomer = record.customer ?? vehicle?.customer ?? null
  const customer =
    savedCustomer ??
    (addedCustomer?.vehicleId === vehicle?.id ? (addedCustomer?.customer ?? null) : null)
  // It stands in only until the page has the saved one, and only for the
  // vehicle it was put on. Kept past that, an owner removed elsewhere would
  // come back here on the next read and hide "Add customer".
  const savedCustomerId = savedCustomer?.id ?? null
  const savedVehicleId = vehicle?.id ?? null
  useEffect(() => {
    setAddedCustomer((added) =>
      added && (savedCustomerId || added.vehicleId !== savedVehicleId) ? null : added
    )
  }, [savedCustomerId, savedVehicleId])
  // The picker can point the job at another vehicle before the save; the facts
  // on this card describe the saved one, so say which is which while they differ.
  const vehicleChanged = Boolean(vehicle && selectedVehicleId && selectedVehicleId !== vehicle.id)
  // The page saves by itself within seconds, so moving the job, and with it
  // perhaps the customer, is asked about when the vehicle is picked.
  const pickVehicle = async (next: PickedVehicle) => {
    if (next.id === selectedVehicleId) return
    const newOwner = customer && next.customer?.id !== customer.id
    // Nothing to ask when it goes back to the vehicle it is saved on, or when a
    // sale gets the car of the customer it is already for.
    if (next.id !== vehicle?.id && (vehicle || newOwner)) {
      const ok = await confirm({
        title: t('modern.moveJobTitle', { vehicle: vehicleNameOf(next) }),
        description: !newOwner
          ? t('modern.moveJobText')
          : next.customer
            ? t('modern.moveJobCustomer', { from: customer.name, to: next.customer.name })
            : t('modern.moveJobNoCustomer', {
                from: customer.name,
                vehicle: vehicleNameOf(next),
              }),
        confirmLabel: t('modern.moveJobConfirm'),
      })
      if (!ok) {
        setRefusedPicks((n) => n + 1)
        return
      }
    }
    setPicked(next)
    setSelectedVehicleId(next.id)
  }
  // With "Work on" or meter rows under the mileage, the labels share one
  // width so the fields line up. Without them the mileage row is as it was.
  const extraRows =
    !vehicleChanged && (Boolean(initialData.equipment) || (initialData.meters?.length ?? 0) > 0)
  const rowLabel = extraRows ? cn(factLabel, 'w-28 shrink-0') : factLabel
  // A reading typed on this visit, on the vehicle the last reading was read
  // for: far above it is a question to answer before it is saved; below it
  // is a quiet notice.
  const readingKind = serviceType === 'marine' ? 'hours' : 'distance'
  const typedValue =
    readingTyped === null || readingTyped.trim() === '' ? null : Number(readingTyped)
  const askReading =
    readingTyped !== null &&
    !vehicleChanged &&
    initialData.lastReading != null &&
    readingNeedsAnswer({
      value: typedValue,
      saved: initialData.mileage,
      last: initialData.lastReading,
      kind: readingKind,
      confirmed: confirmedReading,
    })
  const readingNotice = useReadingNotice(readingTyped ?? '', initialData.lastReading)
  const showReadingNotice = readingTyped !== null && !vehicleChanged && readingNotice === 'lower'
  const readingDescribedBy = askReading
    ? 'reading-question'
    : showReadingNotice
      ? 'mileage-notice'
      : undefined

  return (
    <section
      data-testid="job-facts"
      className="@container rounded-lg border border-card-edge bg-card text-card-foreground shadow-[0_1px_2px_rgb(0_0_0/0.05),0_12px_32px_-16px_rgb(0_0_0/0.18)]"
    >
      {/* Two columns, and "More info" as a second row of the same grid: the
          line above the details runs straight across both halves whatever
          height each summary is. Narrow, each list stays under its own half
          (the order classes), and from @xl the cells fall back to their
          document order, summaries first. */}
      <div className="grid grid-cols-1 @xl:grid-cols-2">
        <div className="order-1 space-y-2 border-card-edge px-4 py-3 @xl:order-none @xl:border-r">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-sm font-semibold tracking-tight">
              {t('basicInfo.customer')}
            </h3>
            {customer && (
              <Link
                href={`/customers/${customer.id}`}
                className="text-xs font-medium text-muted-foreground transition-colors hover:text-foreground pointer-coarse:py-2"
              >
                {t('modern.openCustomer')}
              </Link>
            )}
          </div>
          {customer ? (
            <>
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold">
                  {initials(customer.name)}
                </div>
                <div className="min-w-0">
                  <Link
                    href={`/customers/${customer.id}`}
                    className={cn(nameLink, 'line-clamp-2 text-sm font-semibold leading-tight')}
                  >
                    {customer.name}
                  </Link>
                  {customer.company && (
                    <p className="truncate text-xs text-muted-foreground">{customer.company}</p>
                  )}
                </div>
              </div>
              <dl className="grid grid-cols-1 gap-x-3 gap-y-1 @xs:grid-cols-2">
                <div className="min-w-0">
                  <dt className={factLabel}>{t('modern.phone')}</dt>
                  <dd className="truncate text-sm">
                    {customer.phone ? (
                      <span className="flex min-w-0 items-center gap-0.5">
                        <a
                          href={`tel:${customer.phone}`}
                          className="truncate hover:underline pointer-coarse:py-1.5"
                        >
                          {customer.phone}
                        </a>
                        <CopyValue value={customer.phone} label={t('modern.phone')} />
                      </span>
                    ) : (
                      <span className="text-muted-foreground">{t('modern.notSet')}</span>
                    )}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className={factLabel}>{t('modern.email')}</dt>
                  <dd className="truncate text-sm">
                    {customer.email ? (
                      <span className="flex min-w-0 items-center gap-0.5">
                        <a
                          href={`mailto:${customer.email}`}
                          className="truncate hover:underline pointer-coarse:py-1.5"
                        >
                          {customer.email}
                        </a>
                        <CopyValue value={customer.email} label={t('modern.email')} />
                      </span>
                    ) : (
                      <span className="text-muted-foreground">{t('modern.notSet')}</span>
                    )}
                  </dd>
                </div>
              </dl>
            </>
          ) : vehicle && canSetCustomer && !locked ? (
            // The owner is the vehicle's, so a job with no vehicle (or one the
            // viewer may not edit, or a locked invoice) keeps the sentence alone.
            <AddJobCustomer
              vehicleId={vehicle.id}
              onAdded={(added) => {
                setAddedCustomer({ vehicleId: vehicle.id, customer: added })
                onCustomerAdded?.()
              }}
            />
          ) : (
            <p className="text-sm text-muted-foreground">{t('modern.noCustomer')}</p>
          )}
          {/* Under the customer, whose number it is. Not inside a locked
              fieldset: a PO that arrives after the invoice went out is typed
              here all the same, and saves on its own. */}
          {referenceEnabled && (
            <fieldset disabled={viewOnly} className="contents">
              <CustomerReferenceField
                value={record.customerReference ?? null}
                required={Boolean(customer?.poRequired)}
                labelClassName={factLabel}
                onSave={(reference) => setServiceRecordReference(record.id, reference)}
                onValueChange={onReferenceChange}
                onSaved={onReferenceSaved}
              />
            </fieldset>
          )}
        </div>

        {/* A counter sale has no vehicle and nothing to pick, but choosing one
            turns the sale into a vehicle job, so the picker stays. */}
        <div className="order-3 space-y-2 border-t border-card-edge px-4 py-3 @xl:order-none @xl:border-t-0">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-sm font-semibold tracking-tight">
              {t('basicInfo.vehicle')}
            </h3>
            <div className="flex items-center gap-3">
              {selectedVehicleId && (
                <Link
                  href={`/vehicles/${selectedVehicleId}`}
                  className="text-xs font-medium text-muted-foreground transition-colors hover:text-foreground pointer-coarse:py-2"
                >
                  {t('modern.serviceHistory')}
                </Link>
              )}
              {vehicle && !changingVehicle && (
                <button
                  type="button"
                  disabled={locked}
                  onClick={() => setChangingVehicle(true)}
                  className="cursor-pointer text-xs font-medium text-muted-foreground transition-colors hover:text-foreground disabled:cursor-default disabled:opacity-50 pointer-coarse:py-2"
                >
                  {t('modern.changeVehicle')}
                </button>
              )}
            </div>
          </div>

          {vehicle && (
            <div className="flex items-center gap-2.5">
              {vehicle.licensePlate && (
                <CopyPlate
                  plate={vehicle.licensePlate}
                  label={isMarine ? tv('licensePlateMarine') : tv('licensePlate')}
                />
              )}
              <div className="min-w-0">
                <Link
                  href={`/vehicles/${vehicle.id}`}
                  className={cn(nameLink, 'line-clamp-2 text-sm font-semibold leading-tight')}
                >
                  {vehicleNameOf(vehicle)}
                </Link>
                {vehicle.vin && (
                  <p className="flex min-w-0 items-center gap-0.5 font-mono text-xs text-muted-foreground">
                    <span className="truncate">{vehicle.vin}</span>
                    <CopyValue value={vehicle.vin} label={isMarine ? tv('vinMarine') : tv('vin')} />
                  </p>
                )}
                {/* The owner's own number for it, where the workshop uses one:
                    the read leaves it null otherwise. */}
                {vehicle.fleetNumber && (
                  <p className="truncate text-xs text-muted-foreground">
                    {tv('fleetNumber')}:{' '}
                    <span className="font-mono text-foreground">{vehicle.fleetNumber}</span>
                  </p>
                )}
              </div>
            </div>
          )}

          <fieldset disabled={locked} className="contents">
            {(!vehicle || changingVehicle) && (
              <VehicleCombobox
                key={refusedPicks}
                value={selectedVehicleId ?? ''}
                initialVehicle={
                  picked ??
                  (initialVehicle ? { ...initialVehicle, customerId: null, customer: null } : null)
                }
                placeholder={vehicleName || t('basicInfo.searchVehicles')}
                allowNone={false}
                emptyLabel={t('basicInfo.noVehicleFound')}
                onChange={(_, next) => {
                  if (next) void pickVehicle(next)
                }}
              />
            )}

            {selectedVehicleId && (
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Label htmlFor="mileage" className={rowLabel}>
                    {serviceType === 'marine'
                      ? t('basicInfo.mileageMarine')
                      : t('basicInfo.mileage')}
                  </Label>
                  <Input
                    id="mileage"
                    name="mileage"
                    type="number"
                    min={0}
                    max={READING_MAX}
                    // The last reading known for this vehicle, so the one
                    // typed can be read against it; none when nothing is known.
                    placeholder={
                      !vehicleChanged && initialData.lastReading != null
                        ? String(initialData.lastReading)
                        : undefined
                    }
                    className="h-8 w-32"
                    defaultValue={initialData.mileage ?? ''}
                    onChange={(e) => setReadingTyped(e.target.value)}
                    ref={readingInput}
                    aria-describedby={readingDescribedBy}
                  />
                </div>
                {/* Only for a reading typed on this visit, on the vehicle
                    the last reading was read for. It stays after the page
                    saves by itself, or it would be gone in five seconds. */}
                {askReading && typedValue != null && initialData.lastReading != null && (
                  <ReadingQuestion
                    entered={typedValue}
                    last={initialData.lastReading}
                    unit={distanceUnit}
                    onConfirm={() => onConfirmReading?.(typedValue)}
                    onChange={() => {
                      readingInput.current?.focus()
                      readingInput.current?.select()
                    }}
                  />
                )}
                {showReadingNotice && (
                  <ReadingNotice
                    id="mileage-notice"
                    entered={readingTyped ?? ''}
                    last={initialData.lastReading}
                    unit={distanceUnit}
                  />
                )}
                {/* The equipment the job works on, whose meters follow. */}
                {!vehicleChanged && initialData.equipment && (
                  <WorkOnPicker
                    target={{ kind: 'job', id: initialData.id }}
                    equipment={initialData.equipment}
                    locked={locked}
                    labelClassName={rowLabel}
                  />
                )}
                {/* The vehicle's other meters, read on this job. Only on the
                    vehicle they were loaded for. */}
                {!vehicleChanged && (
                  <JobMeters
                    jobId={initialData.id}
                    meters={initialData.meters ?? []}
                    locked={locked}
                    labelClassName={rowLabel}
                  />
                )}
              </div>
            )}
          </fieldset>
        </div>

        {infoOpen && (
          <>
            <div className="order-2 border-t border-card-edge px-4 py-3 @xl:order-none @xl:border-r">
              {customer && (
                <CustomerDetails
                  customer={customer}
                  formatDate={formatDate}
                  formatCurrency={(amount) => formatCurrency(amount, currencyCode)}
                />
              )}
            </div>
            <div className="order-4 border-t border-card-edge px-4 py-3 @xl:order-none">
              {vehicle && (
                <VehicleDetails
                  vehicle={vehicle}
                  isMarine={isMarine}
                  rows={{ tv, tInfo, t }}
                  formatDate={formatDate}
                  formatCurrency={(amount) => formatCurrency(amount, currencyCode)}
                  timeZone={timezone}
                  notRegisteredLabel={tDetail('notRegistered')}
                />
              )}
            </div>
          </>
        )}
      </div>

      {/* One switch for both halves: the customer and the car are read
          together, and the two lists line up under their own heading. */}
      {(customer || vehicle) && (
        <button
          type="button"
          onClick={toggleInfo}
          aria-expanded={infoOpen}
          aria-controls="customer-details vehicle-details"
          className="flex w-full cursor-pointer items-center justify-center gap-1 border-t border-card-edge py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground pointer-coarse:py-2.5"
        >
          {infoOpen ? tInfo('less') : tInfo('more')}
          <ChevronDown
            className={cn('h-3.5 w-3.5 transition-transform', infoOpen && 'rotate-180')}
            aria-hidden="true"
          />
        </button>
      )}

      <input type="hidden" name="techName" value={techName} />
    </section>
  )
}

type Vehicle = NonNullable<ServiceDetail['vehicle']>
type Translate = (key: string, values?: Record<string, string | number>) => string

/**
 * Everything the vehicle page knows about the car, readable (and copyable)
 * without leaving the job. Fields the vehicle does not have are left out
 * rather than listed as empty.
 */
function VehicleDetails({
  vehicle,
  isMarine,
  rows: { tv, tInfo, t },
  formatDate,
  formatCurrency,
  timeZone,
  notRegisteredLabel,
}: {
  vehicle: Vehicle
  isMarine: boolean
  rows: { tv: Translate; tInfo: Translate; t: Translate }
  formatDate: (date: Date | string) => string
  formatCurrency: (amount: number) => string
  timeZone: string
  notRegisteredLabel: string
}) {
  const typeKeyEnabled = useTypeKeyEnabled()
  const inspection = vehicle.inspectionStatus
  const dueAt = inspection?.dueAt
    ? inspectionDisplayDate(inspection.dueAt, inspection.source, timeZone)
    : null
  const lastAt = inspection?.lastAt
    ? inspectionDisplayDate(inspection.lastAt, inspection.source, timeZone)
    : null
  const daysLeft = dueAt ? (dueAt.getTime() - Date.now()) / 86_400_000 : null
  const dueTone =
    daysLeft === null
      ? undefined
      : daysLeft < 0
        ? 'text-destructive'
        : daysLeft < 30
          ? 'text-amber-700 dark:text-amber-400'
          : undefined

  const fuel = vehicle.fuelType
    ? FUEL_LABELS[vehicle.fuelType]
      ? tv(FUEL_LABELS[vehicle.fuelType])
      : vehicle.fuelType
    : null
  const transmission = vehicle.transmission
    ? TRANSMISSION_LABELS[vehicle.transmission]
      ? tv(TRANSMISSION_LABELS[vehicle.transmission])
      : vehicle.transmission
    : null

  const rows: {
    key: string
    label: string
    value: string | null
    copy?: boolean
    tone?: string
  }[] = [
    { key: 'vin', label: isMarine ? tv('vinMarine') : tv('vin'), value: vehicle.vin, copy: true },
    {
      key: 'plate',
      label: isMarine ? tv('licensePlateMarine') : tv('licensePlate'),
      value: vehicle.licensePlate,
      copy: true,
    },
    {
      key: 'vehicle',
      label: t('basicInfo.vehicle'),
      value: vehicleNameOf(vehicle),
      copy: true,
    },
    { key: 'color', label: tv('color'), value: vehicle.color ?? null },
    { key: 'engineCode', label: tv('engineCode'), value: vehicle.engineCode ?? null, copy: true },
    // Null for a workshop that has the fleet number off: the read gates it.
    {
      key: 'fleetNumber',
      label: tv('fleetNumber'),
      value: vehicle.fleetNumber ?? null,
      copy: true,
    },
    {
      key: 'typeKey',
      label: tv('typeKey'),
      value: typeKeyEnabled ? formatTypeKey(vehicle.hsn, vehicle.tsn) || null : null,
      copy: true,
    },
    {
      key: 'engineSize',
      label: isMarine ? tv('engineSizeMarine') : tv('engineSize'),
      value: vehicle.engineSize ?? null,
    },
    { key: 'fuel', label: tv('fuelType'), value: fuel },
    {
      key: 'transmission',
      label: isMarine ? tv('transmissionMarine') : tv('transmission'),
      value: transmission,
    },
    {
      key: 'inspectionDue',
      label: tv('inspectionDue'),
      value: dueAt
        ? daysLeft !== null && daysLeft < 0
          ? `${formatDate(dueAt)} (${tInfo('overdue')})`
          : formatDate(dueAt)
        : null,
      tone: dueTone,
    },
    {
      key: 'inspectionLast',
      label: tInfo('lastInspection'),
      value: lastAt ? formatDate(lastAt) : null,
    },
    {
      key: 'purchaseDate',
      label: tInfo('purchaseDate'),
      value: vehicle.purchaseDate ? formatDate(vehicle.purchaseDate) : null,
    },
    {
      key: 'purchasePrice',
      label: tInfo('purchasePrice'),
      value: vehicle.purchasePrice ? formatCurrency(vehicle.purchasePrice) : null,
    },
  ]

  return (
    <div id="vehicle-details" data-testid="vehicle-details">
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-1">
        {rows
          .filter((row) => row.value)
          .map((row) => (
            <div key={row.key} className="contents" data-testid={`vehicle-detail-${row.key}`}>
              <dt className={factLabel}>{row.label}</dt>
              <dd className={cn('flex min-w-0 items-center gap-0.5 text-sm', row.tone)}>
                <span className={cn('truncate', row.copy && 'font-mono text-[13px]')}>
                  {row.value}
                </span>
                {row.copy && row.value && <CopyValue value={row.value} label={row.label} />}
              </dd>
            </div>
          ))}
      </dl>
      {inspection?.registered === false && (
        <p className="mt-1 text-xs font-medium text-destructive">{notRegisteredLabel}</p>
      )}
    </div>
  )
}

type Customer = NonNullable<ServiceDetail['customer']>

/**
 * What the customer page would otherwise be opened for mid-job: the number
 * the customer quotes on the phone, the address and VAT number for a company
 * invoice, whether they are taken off campaigns, and the workshop's notes.
 */
function CustomerDetails({
  customer,
  formatDate,
  formatCurrency,
}: {
  customer: Customer
  formatDate: (date: Date | string) => string
  formatCurrency: (amount: number) => string
}) {
  const t = useTranslations('service.modern.vehicleInfo')
  const tForm = useTranslations('customers.form')
  const tDetail = useTranslations('customers.detail')
  const tCommon = useTranslations('common.form')
  const referenceEnabled = useCustomerReferenceEnabled()

  const rows: {
    key: string
    label: string
    value: string | null
    copy?: boolean
    multiline?: boolean
  }[] = [
    {
      key: 'number',
      label: tForm('customerNumber'),
      value: customer.customerNumber ?? null,
      copy: true,
    },
    {
      key: 'address',
      label: tCommon('address'),
      value: customer.address ?? null,
      copy: true,
      multiline: true,
    },
    { key: 'taxId', label: tDetail('taxIdLabel'), value: customer.taxId ?? null, copy: true },
    {
      key: 'since',
      label: t('customerSince'),
      value: customer.createdAt ? formatDate(customer.createdAt) : null,
    },
    { key: 'notes', label: tCommon('notes'), value: customer.notes ?? null, multiline: true },
  ]

  const badges = [
    customer.taxExempt ? tDetail('taxExemptBadge') : null,
    customer.reminderOptOut ? tForm('reminderOptOut') : null,
    referenceEnabled && customer.poRequired ? tForm('poRequiredBadge') : null,
    customer.laborRate != null
      ? tDetail('laborRateBadge', { rate: formatCurrency(customer.laborRate) })
      : null,
  ].filter((badge): badge is string => Boolean(badge))

  return (
    <div id="customer-details" data-testid="customer-details">
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-4 gap-y-1">
        {rows
          .filter((row) => row.value?.trim())
          .map((row) => (
            <div key={row.key} className="contents" data-testid={`customer-detail-${row.key}`}>
              <dt className={cn(factLabel, 'pt-1')}>{row.label}</dt>
              <dd className="flex min-w-0 items-start gap-0.5 text-sm">
                <span
                  className={cn(
                    'min-w-0 pt-0.5',
                    row.multiline ? 'line-clamp-4 whitespace-pre-line break-words' : 'truncate'
                  )}
                >
                  {row.value}
                </span>
                {row.copy && row.value && <CopyValue value={row.value} label={row.label} />}
              </dd>
            </div>
          ))}
      </dl>
      {badges.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {badges.map((badge) => (
            <span
              key={badge}
              className="rounded-md border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-400"
            >
              {badge}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
