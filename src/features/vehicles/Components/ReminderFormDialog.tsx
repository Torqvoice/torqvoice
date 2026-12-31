'use client'

import { useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { useDateSettings } from '@/components/date-settings-context'
import { zonedDateInput, zonedTimeInput } from '@/lib/timezone'
import { useFormatDate } from '@/lib/use-format-date'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Checkbox } from '@/components/ui/checkbox'
import { Calendar } from '@/components/ui/calendar'
import { CustomerCombobox } from '@/features/quotes/Components/CustomerCombobox'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DocsLink } from '@/components/docs-link'
import { CalendarIcon, Check, ChevronsUpDown, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { useGlassModal } from '@/components/glass-modal'
import { createReminder, updateReminder } from '../Actions/reminderActions'
import { searchVehicles } from '../Actions/vehicleActions'
import { useDialogGuard } from '@/hooks/use-dialog-guard'
import { clearableInput } from '@/lib/clearable'
import { vehicleName } from '@/lib/vehicle-name'

export interface ReminderFormVehicle {
  id: string
  make: string
  model: string
  year: number
  licensePlate: string | null
  /** Null unless the workshop uses the fleet / unit number. */
  fleetNumber?: string | null
  customerName: string | null
  customerId: string | null
}

export interface ReminderFormValues {
  id: string
  title: string
  description: string | null
  dueDate: Date | null
  /** True when the time inside dueDate was chosen */
  hasDueTime?: boolean
  dueMileage: number | null
  notifyInApp: boolean
  notifyEmail: boolean
  customer: { id: string; name: string } | null
  /** The details name the vehicle in the selector without loading every vehicle */
  vehicle: {
    id: string
    make?: string
    model?: string
    year?: number
    licensePlate?: string | null
  } | null
}

/** How many vehicles the selector shows at once; typing narrows it on the server. */
const VEHICLE_PAGE_SIZE = 50

interface ReminderFormDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Set to edit an existing reminder; left out, the dialog creates a new one */
  reminder?: ReminderFormValues
  /** Seeds the due date of a new reminder, e.g. the calendar day that was right-clicked */
  defaultDueDate?: Date
  /** HH:MM to seed the time with, when the calendar was clicked on a time slot */
  defaultDueTime?: string
  onSaved?: () => void
}

/**
 * YYYY-MM-DD from the local calendar day, never the UTC one.
 *
 * The day picker holds a Date, and this reads the day off it. What goes into
 * the picker is always local noon of the day meant, so the reading is exact
 * either way: see the seeding below.
 */
function toLocalDateStr(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function ReminderFormDialog({
  open,
  onOpenChange,
  reminder,
  defaultDueDate,
  defaultDueTime,
  onSaved,
}: ReminderFormDialogProps) {
  const t = useTranslations('reminders')
  const { formatDay } = useFormatDate()
  const { timezone } = useDateSettings()
  const tv = useTranslations('vehicles.reminders')
  const tc = useTranslations('common.buttons')
  const modal = useGlassModal()

  const [formVehicleId, setFormVehicleId] = useState('')
  const [formTitle, setFormTitle] = useState('')
  const [formDescription, setFormDescription] = useState('')
  const [formDueDate, setFormDueDate] = useState<Date | undefined>()
  // '' means a day-only reminder
  const [formDueTime, setFormDueTime] = useState('')
  const [formDueMileage, setFormDueMileage] = useState('')
  const [formNotifyInApp, setFormNotifyInApp] = useState(true)
  const [formNotifyEmail, setFormNotifyEmail] = useState(false)
  const [formCustomerId, setFormCustomerId] = useState('')
  const [formCustomer, setFormCustomer] = useState<{
    id: string
    name: string
    company: string | null
  } | null>(null)
  const [formLoading, setFormLoading] = useState(false)
  const [vehicleOpen, setVehicleOpen] = useState(false)
  // Vehicles are searched on the server: a workshop can have tens of
  // thousands, and loading them all slowed every page that offers this form.
  const [selectedVehicle, setSelectedVehicle] = useState<ReminderFormVehicle | null>(null)
  const [vehicleSearch, setVehicleSearch] = useState('')
  const [vehicleOptions, setVehicleOptions] = useState<ReminderFormVehicle[]>([])
  const [vehiclesLoading, setVehiclesLoading] = useState(false)
  const vehicleRequestRef = useRef(0)
  const [calendarOpen, setCalendarOpen] = useState(false)

  const isEdit = !!reminder
  const guard = useDialogGuard({
    open,
    onOpenChange,
    values: () => [
      formVehicleId,
      formCustomerId,
      formTitle,
      formDescription,
      formDueDate,
      formDueTime,
      formDueMileage,
      formNotifyInApp,
      formNotifyEmail,
    ],
  })

  // Re-seed on every open so the last session's values never leak in
  useEffect(() => {
    if (!open) return
    if (reminder) {
      setFormVehicleId(reminder.vehicle?.id ?? '')
      setSelectedVehicle(
        reminder.vehicle
          ? {
              id: reminder.vehicle.id,
              make: reminder.vehicle.make ?? '',
              model: reminder.vehicle.model ?? '',
              year: reminder.vehicle.year ?? 0,
              licensePlate: reminder.vehicle.licensePlate ?? null,
              customerName: reminder.customer?.name ?? null,
              customerId: reminder.customer?.id ?? null,
            }
          : null
      )
      setFormTitle(reminder.title)
      setFormDescription(reminder.description || '')
      // The workshop's day and clock, because that is how these two fields
      // are read back on save. Noon of that day, so the day picker cannot
      // drift across a boundary. Filled from the browser's clock instead, a
      // reminder due at 14:00 opened from another zone showed a different
      // time and was moved by saving the form.
      const due = reminder.dueDate ? new Date(reminder.dueDate) : null
      setFormDueDate(due ? new Date(`${zonedDateInput(due, timezone)}T12:00:00`) : undefined)
      setFormDueTime(due && reminder.hasDueTime ? zonedTimeInput(due, timezone) : '')
      setFormDueMileage(reminder.dueMileage ? String(reminder.dueMileage) : '')
      setFormNotifyInApp(reminder.notifyInApp ?? true)
      setFormNotifyEmail(reminder.notifyEmail ?? false)
      setFormCustomerId(reminder.customer?.id ?? '')
      setFormCustomer(reminder.customer ? { ...reminder.customer, company: null } : null)
    } else {
      setFormVehicleId('')
      setSelectedVehicle(null)
      setFormTitle('')
      setFormDescription('')
      setFormDueDate(defaultDueDate)
      setFormDueTime(defaultDueTime ?? '')
      setFormDueMileage('')
      setFormNotifyInApp(true)
      setFormNotifyEmail(false)
      setFormCustomerId('')
      setFormCustomer(null)
    }
  }, [open, reminder, defaultDueDate, defaultDueTime, timezone])

  // Another customer's list must not stay on offer: picking from it would
  // switch the customer back. Drop it, and any search still on its way.
  useEffect(() => {
    vehicleRequestRef.current++
    setVehicleOptions([])
  }, [formCustomerId])

  // Search as the user types, within the chosen customer's vehicles if there is one
  useEffect(() => {
    if (!vehicleOpen) return
    const query = vehicleSearch.trim()
    const request = ++vehicleRequestRef.current
    setVehiclesLoading(true)
    const timer = setTimeout(
      async () => {
        try {
          const result = await searchVehicles(
            query || undefined,
            VEHICLE_PAGE_SIZE,
            0,
            formCustomerId || undefined
          )
          if (request !== vehicleRequestRef.current) return
          setVehicleOptions(
            result.success && result.data
              ? result.data.map((v) => ({
                  id: v.id,
                  make: v.make,
                  model: v.model,
                  year: v.year,
                  licensePlate: v.licensePlate,
                  fleetNumber: v.fleetNumber ?? null,
                  customerName: v.customer?.name ?? null,
                  customerId: v.customerId,
                }))
              : []
          )
        } catch {
          if (request === vehicleRequestRef.current) setVehicleOptions([])
        } finally {
          if (request === vehicleRequestRef.current) setVehiclesLoading(false)
        }
      },
      query ? 300 : 0
    )
    return () => clearTimeout(timer)
  }, [vehicleOpen, vehicleSearch, formCustomerId])

  const shownVehicles = formCustomerId
    ? vehicleOptions.filter((v) => v.customerId === formCustomerId)
    : vehicleOptions

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setFormLoading(true)

    const payload = {
      vehicleId: formVehicleId || null,
      customerId: formCustomerId || null,
      title: formTitle,
      // When editing, emptied fields are sent as cleared ('' or null) so the
      // update action drops the old value.
      description: clearableInput(formDescription, isEdit),
      // The workshop's wall clock, read in its zone on the server. A
      // day-only reminder sits at midday so it stays on its day everywhere.
      dueDate: formDueDate
        ? `${toLocalDateStr(formDueDate)}T${formDueTime || '12:00'}:00`
        : isEdit
          ? ''
          : undefined,
      hasDueTime: Boolean(formDueDate && formDueTime),
      dueMileage: formDueMileage ? Number(formDueMileage) : isEdit ? null : undefined,
      notifyInApp: formNotifyInApp,
      notifyEmail: formNotifyEmail,
    }

    const result = reminder
      ? await updateReminder({ ...payload, id: reminder.id })
      : await createReminder(payload)

    if (result.success) {
      toast.success(isEdit ? tv('reminderUpdated') : tv('reminderCreated'))
      onOpenChange(false)
      onSaved?.()
    } else {
      modal.open('error', 'Error', result.error || tv('saveError'))
    }
    setFormLoading(false)
  }

  return (
    <Dialog open={open} onOpenChange={guard.onOpenChange}>
      <DialogContent
        className="sm:max-w-md"
        aria-describedby={undefined}
        onInteractOutside={guard.onInteractOutside}
      >
        <DialogHeader>
          <DialogTitle>{isEdit ? tv('editTitle') : tv('addTitle')}</DialogTitle>
          <DocsLink href="/docs/features/reminders" variant="hint" className="self-start" />
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Target: workshop (nothing), customer, or vehicle */}
          <div className="space-y-2">
            <Label>{t('relatesTo')}</Label>
            <CustomerCombobox
              value={formCustomerId}
              initialCustomer={formCustomer}
              placeholder={t('selectCustomer')}
              noneLabel={t('noneOption')}
              onChange={(id) => {
                setFormCustomerId(id)
                // A vehicle belonging to another customer no longer fits
                const current = selectedVehicle?.id === formVehicleId ? selectedVehicle : null
                if (id && current && current.customerId !== id) {
                  setFormVehicleId('')
                  setSelectedVehicle(null)
                }
              }}
            />
            {/* modal: the list portals out of this dialog, and the dialog's
                scroll lock would otherwise swallow wheel events over it. */}
            <Popover open={vehicleOpen} onOpenChange={setVehicleOpen} modal>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  role="combobox"
                  aria-expanded={vehicleOpen}
                  className="w-full justify-between font-normal"
                >
                  {selectedVehicle && formVehicleId
                    ? `${vehicleName(selectedVehicle)}${selectedVehicle.licensePlate ? ` · ${selectedVehicle.licensePlate}` : ''}`
                    : t('selectVehicle')}
                  <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0">
                <Command shouldFilter={false}>
                  <CommandInput
                    placeholder={t('searchVehicle')}
                    value={vehicleSearch}
                    onValueChange={setVehicleSearch}
                  />
                  <CommandList>
                    {vehiclesLoading && shownVehicles.length === 0 ? (
                      <div className="flex items-center justify-center py-6">
                        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                      </div>
                    ) : (
                      <CommandEmpty>{t('noVehicle')}</CommandEmpty>
                    )}
                    <CommandGroup>
                      <CommandItem
                        value="__none__"
                        onSelect={() => {
                          setFormVehicleId('')
                          setSelectedVehicle(null)
                          setVehicleOpen(false)
                        }}
                      >
                        <Check
                          className={cn(
                            'mr-2 h-4 w-4',
                            !formVehicleId ? 'opacity-100' : 'opacity-0'
                          )}
                        />
                        {t('noneOption')}
                      </CommandItem>
                      {shownVehicles.map((v) => (
                        <CommandItem
                          key={v.id}
                          value={v.id}
                          onSelect={() => {
                            setFormVehicleId(v.id)
                            setSelectedVehicle(v)
                            // The vehicle's customer follows automatically
                            if (v.customerId) {
                              setFormCustomerId(v.customerId)
                              setFormCustomer({
                                id: v.customerId,
                                name: v.customerName || '',
                                company: null,
                              })
                            }
                            setVehicleOpen(false)
                          }}
                        >
                          <Check
                            className={cn(
                              'mr-2 h-4 w-4',
                              formVehicleId === v.id ? 'opacity-100' : 'opacity-0'
                            )}
                          />
                          <div>
                            <p className="text-sm">
                              {vehicleName(v)}
                              {v.licensePlate && (
                                <span className="ml-1.5 text-muted-foreground">
                                  · {v.licensePlate}
                                </span>
                              )}
                              {v.fleetNumber && (
                                <span className="ml-1.5 text-muted-foreground">
                                  · {v.fleetNumber}
                                </span>
                              )}
                            </p>
                            {v.customerName && (
                              <p className="text-xs text-muted-foreground">{v.customerName}</p>
                            )}
                          </div>
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
            {!formVehicleId && !formCustomerId && (
              <p className="text-xs text-muted-foreground">{t('workshopHint')}</p>
            )}
          </div>

          {/* Title */}
          <div className="space-y-2">
            <Label htmlFor="reminder-title">{tv('titleLabel')}</Label>
            <Input
              id="reminder-title"
              value={formTitle}
              onChange={(e) => setFormTitle(e.target.value)}
              placeholder={tv('titlePlaceholder')}
              required
            />
          </div>

          {/* Description */}
          <div className="space-y-2">
            <Label htmlFor="reminder-desc">{tv('descriptionLabel')}</Label>
            <Textarea
              id="reminder-desc"
              value={formDescription}
              onChange={(e) => setFormDescription(e.target.value)}
              placeholder={tv('descriptionPlaceholder')}
              rows={2}
            />
          </div>

          {/* Due date, time + mileage */}
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>{tv('dueDateLabel')}</Label>
              <Popover open={calendarOpen} onOpenChange={setCalendarOpen}>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    className={cn(
                      'w-full justify-start text-left font-normal',
                      !formDueDate && 'text-muted-foreground'
                    )}
                  >
                    <CalendarIcon className="mr-2 h-4 w-4" />
                    {formDueDate ? formatDay(formDueDate) : t('pickDate')}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0" align="start">
                  <Calendar
                    mode="single"
                    selected={formDueDate}
                    onSelect={(date) => {
                      setFormDueDate(date)
                      setCalendarOpen(false)
                    }}
                    initialFocus
                  />
                </PopoverContent>
              </Popover>
            </div>
            <div className="space-y-2">
              <Label htmlFor="reminder-time">{tv('dueTimeLabel')}</Label>
              <Input
                id="reminder-time"
                type="time"
                value={formDueTime}
                onChange={(e) => setFormDueTime(e.target.value)}
                disabled={!formDueDate}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="reminder-mileage">{tv('dueMileageLabel')}</Label>
              <Input
                id="reminder-mileage"
                type="number"
                value={formDueMileage}
                onChange={(e) => setFormDueMileage(e.target.value)}
                placeholder={tv('dueMileagePlaceholder')}
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label>{tv('notifyLabel')}</Label>
            <div className="flex gap-6">
              <label className="flex items-center gap-2 text-sm font-normal">
                <Checkbox
                  checked={formNotifyInApp}
                  onCheckedChange={(v) => setFormNotifyInApp(v === true)}
                />
                {tv('notifyInApp')}
              </label>
              <label className="flex items-center gap-2 text-sm font-normal">
                <Checkbox
                  checked={formNotifyEmail}
                  onCheckedChange={(v) => setFormNotifyEmail(v === true)}
                />
                {tv('notifyEmail')}
              </label>
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <Button type="button" variant="outline" onClick={() => guard.onOpenChange(false)}>
              {tc('cancel')}
            </Button>
            <Button data-save-shortcut type="submit" disabled={formLoading}>
              {formLoading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {isEdit ? tc('saveChanges') : tv('addTitle')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
