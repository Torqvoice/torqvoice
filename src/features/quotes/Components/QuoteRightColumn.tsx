'use client'

import { WorkOnPicker } from '@/features/equipment/Components/WorkOnPicker'
import { memo, useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { DateInput } from '@/components/ui/date-input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { ArrowRight, Car, ClipboardCheck, Pencil, Ship, Users, X } from 'lucide-react'
import { SharedLinkCard } from '@/components/shared-link-card'
import { useFormatCurrency } from '@/components/currency-settings-context'
import { TotalsSection } from '@/features/vehicles/Components/service-edit/TotalsSection'
import { CustomFieldsForm } from '@/features/custom-fields/Components/CustomFieldsForm'
import { type LockReason, quoteStatusKeepsLock } from '@/lib/document-lock'
import type { WarrantyTexts } from '@/lib/warranty'
import { WarrantySection } from '@/features/vehicles/Components/service-page/WarrantySection'
import type { QuoteFormState } from './useQuoteFormState'
import type { QuoteRecord } from './quote-page-types'
import { VehicleCombobox } from './VehicleCombobox'
import { WAITING_STATUSES } from '../Lib/quoteStatus'
import { useDateSettings } from '@/components/date-settings-context'
import { zonedDateInput } from '@/lib/timezone'
import { CustomerComboboxWithAdd } from './CustomerComboboxWithAdd'
import { vehicleName } from '@/lib/vehicle-name'
import { useServiceType } from '@/components/service-type-context'
import { quoteInspectionId, typedVehicleLabel, typedVehicleOf } from '../Lib/typedVehicle'
import {
  type TypedVehicleDraft,
  TypedVehicleFields,
  UseOnThisQuoteOnly,
  useTypedVehicleCheck,
  useTypedVehicleText,
} from './TypedVehicleFields'
import { useCustomerReferenceEnabled } from '@/components/customer-reference-context'
import { CustomerReferenceField } from '@/features/customer-reference/Components/CustomerReferenceField'
import { setQuoteReference } from '@/features/customer-reference/Actions/setQuoteReference'

interface QuoteRightColumnProps {
  state: QuoteFormState
  quote: QuoteRecord
  organizationId: string
  currencyCode: string
  warrantyTexts: WarrantyTexts
  distanceUnit: string
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  t: (key: string, values?: any) => string
  onRevoke: () => Promise<boolean>
  /**
   * Why the quote is locked, or null when it edits. A lock disables the fields
   * that edit the quote; its actions, and any status that keeps it locked, stay
   * usable.
   */
  lockReason: LockReason | null
}

export const QuoteRightColumn = memo(function QuoteRightColumn({
  state,
  quote,
  organizationId,
  currencyCode,
  warrantyTexts,
  distanceUnit,
  t,
  onRevoke,
  lockReason,
}: QuoteRightColumnProps) {
  const formatCurrency = useFormatCurrency()
  const referenceEnabled = useCustomerReferenceEnabled()
  const text = useTypedVehicleText()
  const checkTyped = useTypedVehicleCheck()
  const VehicleIcon = useServiceType() === 'marine' ? Ship : Car
  const typedVehicle = state.typed.vehicle
  // While the list is looked through, the quote still has the one it was saved with.
  const keptVehicle =
    typedVehicle ?? (state.vehicleId || state.typed.cleared ? null : typedVehicleOf(quote))
  const [validUntil, setValidUntil] = useState(state.defaultValidDate)
  const locked = lockReason !== null
  // By the day in the box, so picking a new date takes the notice away at once.
  const { timezone } = useDateSettings()
  const expired =
    WAITING_STATUSES.includes(state.status) &&
    !!validUntil &&
    validUntil < zonedDateInput(new Date(), timezone)
  const statusAllowed = (value: string) => !lockReason || quoteStatusKeepsLock(lockReason, value)
  return (
    // Gaps rather than space-y: the fieldsets below are display:contents, and
    // a margin on one of those spaces nothing.
    <div className="flex flex-col gap-3">
      {/* Convert to Work Order */}
      {quote.status !== 'converted' && (
        <div className="rounded-lg border p-3">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="w-full"
            onClick={() => state.setShowConvertDialog(true)}
          >
            <ArrowRight className="mr-1 h-3.5 w-3.5" /> {t('page.convertToWorkOrder')}
          </Button>
        </div>
      )}
      {quote.status === 'converted' && quote.convertedJob && (
        <div className="rounded-lg border p-3">
          <Button asChild variant="outline" size="sm" className="w-full">
            <Link
              href={
                quote.convertedJob.vehicleId
                  ? `/vehicles/${quote.convertedJob.vehicleId}/service/${quote.convertedJob.id}`
                  : `/sales/${quote.convertedJob.id}`
              }
            >
              <ArrowRight className="mr-1 h-3.5 w-3.5" /> {t('page.openWorkOrder')}
            </Link>
          </Button>
        </div>
      )}

      {/* Shared Link */}
      {quote.publicToken && (
        <SharedLinkCard
          documentId={quote.id}
          publicToken={quote.publicToken}
          organizationId={organizationId}
          type="quote"
          sharedAt={quote.sharedAt}
          viewCount={quote.viewCount}
          lastViewedAt={quote.lastViewedAt}
          onRevoke={onRevoke}
        />
      )}

      {/* The fields that edit the quote sit in fieldsets a lock disables. The
          actions do not: converting, the shared link and the status, because a
          disabled fieldset disables the buttons inside it too. */}
      <fieldset disabled={locked} className="contents">
        {/* Vehicle & Customer */}
        <div className="rounded-lg border p-3 space-y-3">
          <div className="space-y-1">
            <Label className="text-xs">{t('details.customer')}</Label>
            <CustomerComboboxWithAdd
              value={state.customerId}
              initialCustomer={state.selectedCustomer}
              placeholder={t('details.selectCustomer')}
              noneLabel={t('details.none')}
              onChange={(id, customer) => {
                state.setCustomerId(id)
                state.setSelectedCustomer(customer)
                // A vehicle belonging to another customer no longer fits. One
                // that is nobody's yet stays: the work order is the customer's.
                state.typed.customerChanged(id)
                const owner = state.selectedVehicle?.customerId
                if (id && owner && owner !== id) {
                  state.typed.clear()
                  state.setVehicleId('')
                  state.setSelectedVehicle(null)
                }
                state.markDirty()
              }}
            />
          </div>
          {state.selectedCustomer && (
            <div className="flex items-center gap-2 rounded-md bg-muted/50 px-3 py-2">
              <Users className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <Link
                href={`/customers/${state.selectedCustomer.id}`}
                target="_blank"
                className="min-w-0 flex-1 text-sm hover:underline"
              >
                <span className="font-medium">{state.selectedCustomer.name}</span>
                {state.selectedCustomer.company && (
                  <span className="ml-1.5 text-muted-foreground">
                    {state.selectedCustomer.company}
                  </span>
                )}
              </Link>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="-my-1 -mr-1.5 h-9 w-9 shrink-0 text-muted-foreground hover:text-foreground"
                onClick={() => {
                  state.setCustomerId('')
                  state.setSelectedCustomer(null)
                  state.markDirty()
                }}
                aria-label={t('details.clearCustomer')}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          )}
          {state.typed.editing && state.typed.draft ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                <Label className="text-xs">{text('vehicle')}</Label>
                <button
                  type="button"
                  className="text-xs font-medium underline underline-offset-4 hover:text-muted-foreground"
                  onClick={state.typed.chooseSaved}
                >
                  {text('chooseSaved')}
                </button>
              </div>
              <div className="space-y-3 rounded-lg border p-3">
                <TypedVehicleFields
                  draft={state.typed.draft}
                  onChange={state.typed.change}
                  errors={state.typed.errors}
                  autoFocus
                  compact
                />
                <p className="text-xs text-muted-foreground">{text('hint')}</p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="w-full"
                  onClick={() => {
                    const checked = checkTyped(state.typed.draft as TypedVehicleDraft)
                    if (checked.errors) state.typed.showErrors(checked.errors)
                    else state.typed.done()
                  }}
                >
                  {text('done')}
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-1">
              <Label className="text-xs">{text('vehicle')}</Label>
              <VehicleCombobox
                value={state.vehicleId}
                customerId={state.customerId || undefined}
                initialVehicle={state.selectedVehicle}
                placeholder={text('selectVehicle')}
                noneLabel={t('details.none')}
                emptyLabel={text('noVehicles')}
                autoPick={!state.typed.hadTyped}
                standIn={keptVehicle && typedVehicleLabel(keptVehicle)}
                onChange={(id, vehicle) => {
                  if (id) state.typed.replace()
                  else state.typed.clear()
                  state.setVehicleId(id)
                  state.setSelectedVehicle(vehicle)
                  if (vehicle?.customerId) {
                    state.setCustomerId(vehicle.customerId)
                    if (vehicle.customer) {
                      state.setSelectedCustomer({
                        id: vehicle.customer.id,
                        name: vehicle.customer.name,
                        company: null,
                        laborRate: vehicle.customer.laborRate,
                      })
                    }
                  }
                  state.markDirty()
                }}
                footer={(close, search) => (
                  <UseOnThisQuoteOnly
                    search={search}
                    onClick={() => {
                      close()
                      state.typed.start(search)
                    }}
                  />
                )}
              />
            </div>
          )}
          {typedVehicle && !state.typed.editing && (
            <div className="flex items-start gap-2 rounded-md bg-muted/50 py-2 pr-2 pl-3">
              <VehicleIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1 text-sm wrap-break-word">
                <span className="mr-1.5 font-medium">{vehicleName(typedVehicle)}</span>
                {typedVehicle.licensePlate && (
                  <span className="inline-block max-w-full text-muted-foreground">
                    {typedVehicle.licensePlate}
                  </span>
                )}
                <p className="mt-0.5 text-xs text-muted-foreground">{text('thisQuoteOnly')}</p>
              </div>
              <div className="flex shrink-0">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="-my-1.5 h-9 w-9 text-muted-foreground hover:text-foreground"
                  onClick={state.typed.edit}
                  aria-label={text('edit')}
                >
                  <Pencil className="h-4 w-4" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="-my-1.5 h-9 w-9 text-muted-foreground hover:text-foreground"
                  onClick={() => {
                    state.typed.clear()
                    state.markDirty()
                  }}
                  aria-label={text('clear')}
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>
            </div>
          )}
          {state.selectedVehicle && (
            <div className="flex items-center gap-2 rounded-md bg-muted/50 px-3 py-2">
              <VehicleIcon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <Link
                href={`/vehicles/${state.selectedVehicle.id}`}
                target="_blank"
                className="min-w-0 flex-1 text-sm hover:underline"
              >
                <span className="font-medium">{vehicleName(state.selectedVehicle)}</span>
                {state.selectedVehicle.licensePlate && (
                  <span className="ml-1.5 text-muted-foreground">
                    {state.selectedVehicle.licensePlate}
                  </span>
                )}
              </Link>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="-my-1 -mr-1.5 h-9 w-9 shrink-0 text-muted-foreground hover:text-foreground"
                onClick={() => {
                  state.typed.clear()
                  state.setVehicleId('')
                  state.setSelectedVehicle(null)
                  state.markDirty()
                }}
                aria-label={text('clear')}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          )}
        </div>
      </fieldset>

      {/* Quote Details */}
      <div className="flex flex-col gap-3 rounded-lg border p-3">
        <h3 className="text-sm font-semibold">{t('details.title')}</h3>
        <fieldset disabled={locked} className="contents">
          <div className="space-y-1">
            <Label htmlFor="title" className="text-xs">
              {t('details.titleLabel')}
            </Label>
            <Input
              id="title"
              name="title"
              placeholder={t('details.titlePlaceholder')}
              defaultValue={quote.title}
              required
              onChange={state.markDirty}
            />
          </div>
        </fieldset>
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <Label className="text-xs">{t('details.status')}</Label>
            <Select
              value={state.status}
              onValueChange={state.changeStatus}
              disabled={state.changingStatus}
            >
              <SelectTrigger aria-label={t('details.status')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="draft" disabled={!statusAllowed('draft')}>
                  {t('details.statusDraft')}
                </SelectItem>
                <SelectItem value="sent" disabled={!statusAllowed('sent')}>
                  {t('details.statusSent')}
                </SelectItem>
                <SelectItem value="accepted" disabled={!statusAllowed('accepted')}>
                  {t('details.statusAccepted')}
                </SelectItem>
                <SelectItem value="rejected" disabled={!statusAllowed('rejected')}>
                  {t('details.statusRejected')}
                </SelectItem>
                {/* Statuses the customer or a conversion sets, never picked by
                      hand. Listed so the select can show them: with no option
                      to match, it reports an empty value and the page would
                      save a status the server refuses. */}
                <SelectItem value="changes_requested" disabled>
                  {t('page.changesRequested')}
                </SelectItem>
                <SelectItem value="converted" disabled>
                  {t('list.statusConverted')}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          <fieldset disabled={locked} className="contents">
            <div className="space-y-1">
              <Label htmlFor="validUntil" className="text-xs">
                {t('details.validUntil')}
              </Label>
              <DateInput
                id="validUntil"
                name="validUntil"
                value={validUntil}
                onChange={(v) => {
                  setValidUntil(v)
                  state.markDirty()
                }}
              />
            </div>
          </fieldset>
        </div>
        {expired && (
          <p className="text-xs text-destructive">
            {t('details.expired')} {!locked && t('details.expiredPickDate')}
          </p>
        )}
        {/* Outside the lock: a customer who accepts by raising a purchase
            order sends its number after the quote has locked. */}
        {referenceEnabled && (
          <CustomerReferenceField
            layout="stacked"
            labelClassName="text-xs"
            value={quote.customerReference ?? null}
            onSave={(reference) => setQuoteReference(quote.id, reference)}
          />
        )}
        <WorkOnPicker
          target={{ kind: 'quote', id: quote.id }}
          equipment={quote.equipment}
          locked={locked}
          labelClassName="text-xs font-medium"
        />
        {quoteInspectionId(quote) && (
          <Link
            href={`/inspections/${quote.inspectionId}`}
            className="flex items-center gap-2 rounded-md bg-muted/50 px-3 py-2 text-sm text-muted-foreground transition-colors hover:text-foreground"
          >
            <ClipboardCheck className="h-3.5 w-3.5 shrink-0" />
            <span>{t('details.viewInspection')}</span>
          </Link>
        )}
      </div>

      {/* Custom Fields */}
      <fieldset disabled={locked} className="contents">
        <CustomFieldsForm
          entityId={quote.id}
          entityType="quote"
          locked={locked}
          onValuesReady={state.onCustomFieldsReady}
          onChange={state.markDirty}
        />
      </fieldset>

      {/* Totals */}
      <fieldset disabled={locked} className="contents">
        {/* The same card the work order uses, so the two cannot drift apart. */}
        <TotalsSection
          partsSubtotal={state.partsSubtotal}
          partsCostSubtotal={0}
          laborSubtotal={state.laborSubtotal}
          subtotal={state.subtotal}
          discountType={state.discountType}
          setDiscountType={(value) => {
            state.setDiscountType(value)
            state.markDirty()
          }}
          discountValue={state.discountValue}
          setDiscountValue={(value) => {
            state.setDiscountValue(value)
            state.markDirty()
          }}
          discountAmount={state.discountAmount}
          taxEnabled={state.taxEnabled}
          taxRate={state.taxRate}
          setTaxRate={(value) => {
            state.setTaxRate(value)
            state.markDirty()
          }}
          taxAmount={state.taxAmount}
          taxInclusive={state.taxInclusive}
          taxComponents={state.taxComponents}
          taxableShare={state.taxableShare}
          totalAmount={state.totalAmount}
          currencyCode={currencyCode}
        />
      </fieldset>

      {/* Warranty: what the customer is offered, stated before they accept */}
      <fieldset disabled={locked} className="contents">
        <WarrantySection
          value={state.warranty}
          onChange={state.setWarranty}
          texts={warrantyTexts}
          distanceUnit={distanceUnit}
        />
      </fieldset>
    </div>
  )
})
