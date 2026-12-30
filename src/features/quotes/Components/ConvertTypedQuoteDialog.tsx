'use client'

import { type ComponentProps, Fragment, type ReactNode, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { useFieldErrorText } from '@/components/field-errors'
import { usePlateLookupAccess } from '@/components/plate-lookup-context'
import { handleGated } from '@/components/upgrade-gate'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { fieldErrorsFromZod } from '@/lib/field-errors'
import { vehicleName } from '@/lib/vehicle-name'
import { createVehicleSchema } from '@/features/vehicles/Schema/vehicleSchema'
import { convertQuoteWithTypedVehicle } from '../Actions/convertTypedQuote'
import { findSavedVehicle, type SavedVehicleMatch } from '../Actions/findSavedVehicle'
import { missingToSave, type TypedVehicle } from '../Lib/typedVehicle'
import { ConvertTargetChoice } from './ConvertTargetChoice'
import { useTypedVehicleText } from './TypedVehicleFields'
import { useConvertTargets } from './useConvertTargets'
import { VehicleCombobox } from './VehicleCombobox'

type Choice = 'match' | 'save' | 'saved'
type PickedVehicle = NonNullable<Parameters<ComponentProps<typeof VehicleCombobox>['onChange']>[1]>

/** Whether the vehicle is another person's than the quote is for. */
function ownedByAnother(owner: { id: string } | null, customerId: string | undefined): boolean {
  return !!owner && !!customerId && owner.id !== customerId
}

/** How long the dialog waits for the workshop's own vehicles before it goes on without. */
const MATCH_WAIT_MS = 8000

/**
 * Converts a quote whose vehicle is only on the quote. A work order needs a
 * saved vehicle, so the dialog asks which: the one on the quote saved now, or
 * one the workshop has. Opened from the quote and from the dashboard.
 */
export function ConvertTypedQuoteDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  quoteId: string
  vehicle: TypedVehicle
  /** Whose vehicle it will be. */
  customer: { id: string; name: string } | null
  currencyCode: string
  distanceUnit: string
  /** How many of the quote's lines are left out of the total, where that is known. */
  leftOutCount?: number
  /** Saves what is being edited first; a save refused stops the conversion. */
  saveFirst?: () => Promise<boolean>
}) {
  const t = useTranslations('quotes')
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-md" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('page.convertTitle')}</DialogTitle>
        </DialogHeader>
        {/* Mounted with the dialog, so every opening starts from what the
            quote and the vehicle list say now. */}
        {props.open && <ConvertTypedQuote {...props} />}
      </DialogContent>
    </Dialog>
  )
}

function ConvertTypedQuote({
  onOpenChange,
  quoteId,
  vehicle,
  customer,
  currencyCode,
  distanceUnit,
  leftOutCount,
  saveFirst,
}: Parameters<typeof ConvertTypedQuoteDialog>[0]) {
  const t = useTranslations('quotes')
  const text = useTypedVehicleText()
  const tTyped = useTranslations('quotes.typedVehicle')
  const errorText = useFieldErrorText()
  const router = useRouter()
  const { canCreate } = usePlateLookupAccess()

  // undefined until the workshop's vehicles have been asked: the choice that
  // is preselected depends on the answer.
  const [match, setMatch] = useState<SavedVehicleMatch | null | undefined>(undefined)
  const [choice, setChoice] = useState<Choice>(canCreate ? 'save' : 'saved')
  const [picked, setPicked] = useState<PickedVehicle | null>(null)
  // What the quote does not say and a saved vehicle has to.
  const [missing] = useState(() => missingToSave(vehicle))
  const [fill, setFill] = useState({ year: '', make: '', model: '' })
  const [errors, setErrors] = useState<Partial<Record<'year' | 'make' | 'model', string>>>({})
  const [converting, setConverting] = useState(false)

  const { licensePlate, vin } = vehicle
  const customerId = customer?.id
  useEffect(() => {
    // Answered once: by the search, or without it when it fails or takes too
    // long. A late answer does not move the choice under the person's hand.
    let answered = false
    const settle = (found: SavedVehicleMatch | null) => {
      if (answered) return
      answered = true
      setMatch(found)
      // One that is somebody else's is offered, never chosen for them.
      if (found && !ownedByAnother(found.customer, customerId)) setChoice('match')
    }
    if (!licensePlate && !vin) settle(null)
    else {
      findSavedVehicle({ plate: licensePlate, vin, customerId })
        .then((result) => settle((result.success && result.data) || null))
        .catch(() => settle(null))
    }
    const timer = setTimeout(() => settle(null), MATCH_WAIT_MS)
    return () => {
      answered = true
      clearTimeout(timer)
    }
  }, [licensePlate, vin, customerId])

  const chosen = choice === 'match' ? match : choice === 'saved' ? picked : null
  // A work order on somebody else's vehicle would be theirs, so it is said
  // and goes no further.
  const another = chosen && ownedByAnother(chosen.customer, customerId) ? chosen.customer : null
  const vehicleId = chosen && !another ? chosen.id : ''
  const targets = useConvertTargets({ quoteId, open: match !== undefined, vehicleId })
  const addToExisting = choice !== 'save' && targets.convertMode === 'existing'

  const ready =
    match !== undefined &&
    (choice === 'save' || !!vehicleId) &&
    (!addToExisting ||
      (!!targets.convertTargetId &&
        !targets.loadingConvertConflicts &&
        !targets.convertConflictsUnresolved))

  /** What was asked for, checked by the vehicle form's own rules. */
  const checkFill = () => {
    const parsed = createVehicleSchema.safeParse({
      year: vehicle.year ?? (fill.year.trim() || undefined),
      make: vehicle.make ?? fill.make.trim(),
      model: vehicle.model ?? fill.model.trim(),
    })
    const found: typeof errors = {}
    if (!parsed.success) {
      for (const error of fieldErrorsFromZod(parsed.error)) {
        const field = error.field as keyof typeof errors
        const empty = !fill[field]?.trim()
        found[field] = errorText(empty ? { issue: 'required' } : error)
      }
    }
    setErrors(found)
    return Object.keys(found).length === 0
  }

  const convert = async () => {
    if (choice === 'save' && !checkFill()) return
    setConverting(true)
    // Stays busy once it went through: the page is already on its way to the job.
    let done = false
    try {
      if (saveFirst && !(await saveFirst())) return
      const result = await convertQuoteWithTypedVehicle({
        quoteId,
        vehicle:
          choice === 'save'
            ? {
                kind: 'save',
                ...Object.fromEntries(missing.map((field) => [field, fill[field].trim()])),
              }
            : { kind: 'saved', vehicleId },
        ...(addToExisting
          ? {
              workOrder: {
                id: targets.convertTargetId,
                resolutions: targets.convertResolutions,
              },
            }
          : {}),
      })
      if (!result.success || !('data' in result) || !result.data) {
        if (handleGated(result)) return
        toast.error(
          'forbidden' in result && result.forbidden && choice === 'save'
            ? text('cannotSave')
            : result.error || t('page.failedConvert')
        )
        return
      }
      // The job kept its own Reference / PO over the quote's: said, with both.
      const kept = result.data.referenceKept
      if (kept) {
        toast.info(t('page.convertReferenceKept', { job: kept.job, quote: kept.quote }), {
          duration: 15000,
        })
      }
      done = true
      router.push(`/vehicles/${result.data.vehicleId}/service/${result.data.id}`)
      router.refresh()
    } catch {
      toast.error(t('page.failedConvert'))
    } finally {
      if (!done) setConverting(false)
    }
  }

  const named = (name: string, plate: string | null) => (
    <Fragment key="vehicle">
      {name}
      {plate && (
        <>
          {' '}
          <span className="font-normal text-muted-foreground">{plate}</span>
        </>
      )}
    </Fragment>
  )

  /** Who the work order will be for, where the vehicle does not already say it. */
  const whoseJob =
    chosen && customer ? (
      another ? (
        <p role="alert" className="pl-5 text-xs text-destructive">
          {text('belongsToAnother', { owner: another.name, customer: customer.name })}
        </p>
      ) : !chosen.customer ? (
        <p className="pl-5 text-xs text-muted-foreground">
          {text('jobFor', { customer: customer.name })}
        </p>
      ) : null
    ) : null

  const description = match
    ? text(match.matchedBy === 'vin' ? 'matchVin' : 'matchPlate')
    : text('convertDescription')

  const askMissing = choice === 'save' && missing.length > 0 && (
    <div className="space-y-2 pl-5">
      <p className="text-xs text-muted-foreground">{text('missing')}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {missing.map((field, index) => (
          <div key={field} className="space-y-1">
            <Label htmlFor={`convert-${field}`} className="text-xs">
              {text(field)}
            </Label>
            <Input
              id={`convert-${field}`}
              value={fill[field]}
              autoFocus={index === 0}
              autoComplete="off"
              inputMode={field === 'year' ? 'numeric' : undefined}
              maxLength={field === 'year' ? 4 : 200}
              aria-invalid={errors[field] ? true : undefined}
              aria-describedby={errors[field] ? `convert-${field}-error` : undefined}
              onChange={(e) => {
                setFill((prev) => ({ ...prev, [field]: e.target.value }))
                setErrors((prev) => ({ ...prev, [field]: undefined }))
              }}
            />
            {errors[field] && (
              <p id={`convert-${field}-error`} className="text-xs text-destructive">
                {errors[field]}
              </p>
            )}
          </div>
        ))}
      </div>
    </div>
  )

  return (
    <>
      <DialogBody className="space-y-4">
        {/* Nothing is offered until the workshop's own vehicles have been
            asked: the first choice depends on the answer. */}
        {match === undefined ? (
          <p className="text-sm text-muted-foreground" aria-busy="true">
            {text('convertDescription')}
          </p>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">{description}</p>
            <fieldset className="space-y-2">
              <legend className="mb-2 text-sm font-medium">{text('vehicle')}</legend>
              {match && (
                <VehicleChoice
                  checked={choice === 'match'}
                  onChoose={() => setChoice('match')}
                  title={tTyped.rich('useSaved', {
                    vehicle: () => named(vehicleName(match), match.licensePlate),
                  })}
                  detail={
                    match.customer
                      ? text('matchOwner', { customer: match.customer.name, count: match.jobs })
                      : text('matchNoOwner', { count: match.jobs })
                  }
                >
                  {choice === 'match' && whoseJob}
                </VehicleChoice>
              )}
              {canCreate && (
                <VehicleChoice
                  checked={choice === 'save'}
                  onChoose={() => setChoice('save')}
                  title={
                    match
                      ? text('saveNew')
                      : tTyped.rich('save', {
                          vehicle: () => named(vehicleName(vehicle), vehicle.licensePlate),
                        })
                  }
                  detail={
                    match
                      ? match.matchedBy === 'plate'
                        ? text('saveNewHint')
                        : null
                      : customer
                        ? text('savedFor', { customer: customer.name })
                        : text('savedNoOwner')
                  }
                >
                  {askMissing}
                </VehicleChoice>
              )}
              <VehicleChoice
                checked={choice === 'saved'}
                onChoose={() => setChoice('saved')}
                title={text(match ? 'useAnother' : 'useExisting')}
                detail={canCreate ? null : text('cannotSave')}
              >
                {choice === 'saved' && (
                  <VehicleCombobox
                    value={picked?.id ?? ''}
                    initialVehicle={picked}
                    placeholder={text('selectVehicle')}
                    emptyLabel={text('noVehicles')}
                    allowNone={false}
                    excludeId={match?.id}
                    onChange={(_id, vehicle) => setPicked(vehicle)}
                  />
                )}
                {choice === 'saved' && whoseJob}
              </VehicleChoice>
            </fieldset>
            <fieldset>
              <legend className="mb-2 text-sm font-medium">{text('workOrder')}</legend>
              <ConvertTargetChoice
                state={targets}
                showNone={choice === 'save' || !!vehicleId}
                currencyCode={currencyCode}
                distanceUnit={distanceUnit}
                leftOutCount={leftOutCount}
              />
            </fieldset>
          </>
        )}
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
          {t('page.cancel')}
        </Button>
        <Button type="button" onClick={convert} disabled={converting || !ready}>
          {converting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          {choice === 'save'
            ? text('saveAndConvert')
            : t(addToExisting ? 'page.convertAdd' : 'page.convert')}
        </Button>
      </DialogFooter>
    </>
  )
}

/** One answer to which vehicle the work order is for, with what it asks below it. */
function VehicleChoice({
  checked,
  onChoose,
  title,
  detail,
  children,
}: {
  checked: boolean
  onChoose: () => void
  title: ReactNode
  detail: string | null
  children?: ReactNode
}) {
  return (
    <div className="space-y-3 rounded-lg border p-3 text-sm">
      <label className="flex cursor-pointer items-start gap-2">
        <input
          type="radio"
          name="convert-vehicle"
          className="mt-0.5"
          checked={checked}
          onChange={onChoose}
        />
        <span className="min-w-0">
          <span className="font-medium wrap-break-word">{title}</span>
          {detail && <span className="mt-0.5 block text-xs text-muted-foreground">{detail}</span>}
        </span>
      </label>
      {children}
    </div>
  )
}
