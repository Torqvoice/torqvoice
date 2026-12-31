'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useFormatter, useTranslations } from 'next-intl'
import { useFormatDate } from '@/lib/use-format-date'
import { useDateSettings } from '@/components/date-settings-context'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu'
import { TableContextMenuHint } from '@/components/table-context-menu-hint'
import { TableCellLink } from '@/components/table-cell-link'
import {
  AlertTriangle,
  Bell,
  Car,
  Check,
  Clock,
  MoreVertical,
  Pencil,
  Plus,
  Trash2,
  Upload,
  User,
} from 'lucide-react'
import { toast } from 'sonner'
import { useConfirm } from '@/components/confirm-dialog'
import { toggleReminder, deleteReminder } from '../Actions/reminderActions'
import { ReminderFormDialog } from './ReminderFormDialog'
import { ReminderImportDialog } from './ReminderImportDialog'
import { vehicleName } from '@/lib/vehicle-name'
import { reminderUrgency } from '../Lib/reminderUrgency'

interface Reminder {
  id: string
  title: string
  description: string | null
  dueDate: Date | null
  hasDueTime?: boolean
  dueMileage: number | null
  isCompleted: boolean
  notifyInApp: boolean
  notifyEmail: boolean
  createdAt: Date
  customer: { id: string; name: string } | null
  vehicle: {
    id: string
    make: string
    model: string
    year: number
    licensePlate: string | null
    mileage: number
  } | null
}

interface RemindersPageClientProps {
  reminders: Reminder[]
  unitSystem: 'metric' | 'imperial'
}

type FilterType = 'active' | 'completed' | 'all'

export function RemindersPageClient({ reminders, unitSystem }: RemindersPageClientProps) {
  const t = useTranslations('reminders')
  const format = useFormatter()
  const tv = useTranslations('vehicles.reminders')
  const tc = useTranslations('common.buttons')
  const tcm = useTranslations('common.contextMenu')
  const router = useRouter()
  const confirm = useConfirm()
  const { formatDate, formatDateTime } = useFormatDate()
  const { timezone } = useDateSettings()
  const distUnit = unitSystem === 'metric' ? 'km' : 'mi'
  const getUrgency = (r: Reminder) => reminderUrgency(r, r.vehicle?.mileage, timezone)

  const [filter, setFilter] = useState<FilterType>('active')
  const [showForm, setShowForm] = useState(false)
  const [editingReminder, setEditingReminder] = useState<Reminder | undefined>()
  const [showImport, setShowImport] = useState(false)

  // Overdue first: one that is due by mileage often has no date, and would
  // otherwise stand last in the list.
  const filtered = reminders
    .filter((r) => {
      if (filter === 'active') return !r.isCompleted
      if (filter === 'completed') return r.isCompleted
      return true
    })
    .sort((a, b) => Number(getUrgency(b) === 'overdue') - Number(getUrgency(a) === 'overdue'))

  const overdueCount = reminders.filter((r) => getUrgency(r) === 'overdue').length

  // Ticking a reminder takes it off the list on screen, so say what happened
  // and offer the way back.
  const handleToggle = async (r: Reminder) => {
    const result = await toggleReminder(r.id)
    router.refresh()
    if (!result.success) {
      toast.error(result.error || tv('saveError'))
      return
    }
    toast.success(r.isCompleted ? t('reopened') : t('done'), {
      action: {
        label: t('undo'),
        onClick: async () => {
          await toggleReminder(r.id)
          router.refresh()
        },
      },
    })
  }

  const handleDelete = async (reminder: Reminder) => {
    const ok = await confirm({
      title: tv('deleteTitle'),
      subject: [{ label: reminder.title }],
      irreversible: true,
      confirmLabel: tc('delete'),
      icon: Trash2,
      destructive: true,
    })
    if (!ok) return
    const result = await deleteReminder(reminder.id)
    if (result.success) {
      toast.success(t('deleted'))
      router.refresh()
    } else {
      toast.error(t('deleteError'))
    }
  }

  const openAddForm = () => {
    setEditingReminder(undefined)
    setShowForm(true)
  }

  const openEditForm = (r: Reminder) => {
    setEditingReminder(r)
    setShowForm(true)
  }

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex gap-1 rounded-lg border p-1">
            {(['active', 'completed', 'all'] as const).map((f) => (
              <button
                key={f}
                type="button"
                aria-pressed={filter === f}
                onClick={() => setFilter(f)}
                className={`h-8 rounded-md px-3 text-xs font-medium transition-colors ${
                  filter === f
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {tv(f)}
              </button>
            ))}
          </div>
          {overdueCount > 0 && (
            <Badge variant="destructive" className="text-xs">
              {overdueCount} {tv('overdue').toLowerCase()}
            </Badge>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground">
            {t('showing', { count: filtered.length, total: reminders.length })}
          </span>
          <Button size="sm" variant="outline" className="h-9" onClick={() => setShowImport(true)}>
            <Upload className="mr-1 h-3.5 w-3.5" />
            {t('import.button')}
          </Button>
          <Button size="sm" className="h-9" onClick={openAddForm}>
            <Plus className="mr-1 h-3.5 w-3.5" />
            {tv('addReminder')}
          </Button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center py-12">
            <Bell className="mb-3 h-10 w-10 text-muted-foreground/40" />
            <p className="text-sm text-muted-foreground">
              {filter === 'active'
                ? tv('emptyActive')
                : filter === 'completed'
                  ? tv('emptyCompleted')
                  : tv('empty')}
            </p>
          </CardContent>
        </Card>
      ) : (
        <Card className="gap-0 overflow-hidden py-0">
          <CardContent className="p-0">
            <TableContextMenuHint />
            <div className="divide-y">
              {filtered.map((r) => {
                const urgency = getUrgency(r)
                return (
                  <ContextMenu key={r.id} modal={false}>
                    <ContextMenuTrigger asChild>
                      <div className="flex items-center gap-3 px-4 py-2.5 hover:bg-muted/50 transition-colors">
                        {/* The circle is small, the area that takes the press is not. */}
                        <button
                          type="button"
                          onClick={() => handleToggle(r)}
                          aria-label={r.isCompleted ? t('markNotDone') : t('markDone')}
                          title={r.isCompleted ? t('markNotDone') : t('markDone')}
                          className="group/tick -m-2 flex h-10 w-10 shrink-0 items-center justify-center rounded-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                        >
                          <span
                            className={`flex h-6 w-6 items-center justify-center rounded-full border-2 transition-colors ${
                              r.isCompleted
                                ? 'border-primary bg-primary/10'
                                : 'border-muted-foreground/60 group-hover/tick:border-primary'
                            }`}
                          >
                            <Check
                              className={`h-3.5 w-3.5 ${
                                r.isCompleted
                                  ? 'text-primary'
                                  : 'text-transparent group-hover/tick:text-muted-foreground'
                              }`}
                            />
                          </span>
                        </button>
                        <div className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-center sm:gap-3">
                          <div className="flex-1 min-w-0 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                            <span
                              className={`text-sm font-medium ${r.isCompleted ? 'line-through text-muted-foreground' : ''}`}
                            >
                              {r.title}
                            </span>
                            {urgency === 'overdue' && (
                              <Badge variant="destructive" className="text-[10px] px-1.5 py-0 h-4">
                                <AlertTriangle className="mr-0.5 h-2.5 w-2.5" />
                                {tv('overdue')}
                              </Badge>
                            )}
                            {urgency === 'due-soon' && (
                              <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-500/20 text-[10px] px-1.5 py-0 h-4">
                                <Clock className="mr-0.5 h-2.5 w-2.5" />
                                {tv('dueSoon')}
                              </Badge>
                            )}
                            {r.vehicle ? (
                              <span className="text-xs text-muted-foreground">
                                <TableCellLink href={`/vehicles/${r.vehicle.id}?tab=reminders`}>
                                  {vehicleName(r.vehicle)}
                                  {r.vehicle.licensePlate && ` · ${r.vehicle.licensePlate}`}
                                </TableCellLink>
                              </span>
                            ) : r.customer ? (
                              <span className="text-xs text-muted-foreground">
                                <TableCellLink href={`/customers/${r.customer.id}`}>
                                  {r.customer.name}
                                </TableCellLink>
                              </span>
                            ) : (
                              <span className="text-xs text-muted-foreground">
                                {t('workshopReminder')}
                              </span>
                            )}
                          </div>
                          <div className="shrink-0 flex items-center gap-2 text-xs text-muted-foreground">
                            {r.dueDate && (
                              <span>
                                {r.hasDueTime
                                  ? formatDateTime(new Date(r.dueDate))
                                  : formatDate(new Date(r.dueDate))}
                              </span>
                            )}
                            {r.dueMileage && (
                              <span>
                                {format.number(r.dueMileage)} {distUnit}
                              </span>
                            )}
                          </div>
                        </div>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="-mr-2 h-9 w-9 shrink-0"
                              aria-label={t('openMenu')}
                            >
                              <MoreVertical className="h-4 w-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onClick={() => handleToggle(r)}>
                              <Check className="mr-2 h-4 w-4" />
                              {r.isCompleted ? t('markNotDone') : t('markDone')}
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => openEditForm(r)}>
                              <Pencil className="mr-2 h-4 w-4" />
                              {tc('edit')}
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              className="text-destructive"
                              onClick={() => handleDelete(r)}
                            >
                              <Trash2 className="mr-2 h-4 w-4" />
                              {tc('delete')}
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </ContextMenuTrigger>
                    <ContextMenuContent className="min-w-52">
                      {r.vehicle && (
                        <ContextMenuItem
                          onClick={() => router.push(`/vehicles/${r.vehicle?.id}?tab=reminders`)}
                        >
                          <Car className="mr-2 h-4 w-4" />
                          {tcm('openVehicle')}
                        </ContextMenuItem>
                      )}
                      {r.customer && (
                        <ContextMenuItem
                          onClick={() => router.push(`/customers/${r.customer?.id}`)}
                        >
                          <User className="mr-2 h-4 w-4" />
                          {tcm('openCustomer')}
                        </ContextMenuItem>
                      )}
                      {(r.vehicle || r.customer) && <ContextMenuSeparator />}
                      <ContextMenuItem onClick={() => handleToggle(r)}>
                        <Check className="mr-2 h-4 w-4" />
                        {r.isCompleted ? t('markNotDone') : t('markDone')}
                      </ContextMenuItem>
                      <ContextMenuItem onClick={() => openEditForm(r)}>
                        <Pencil className="mr-2 h-4 w-4" />
                        {tc('edit')}
                      </ContextMenuItem>
                      <ContextMenuItem variant="destructive" onClick={() => handleDelete(r)}>
                        <Trash2 className="mr-2 h-4 w-4" />
                        {tc('delete')}
                      </ContextMenuItem>
                    </ContextMenuContent>
                  </ContextMenu>
                )
              })}
            </div>
          </CardContent>
        </Card>
      )}

      <ReminderFormDialog
        open={showForm}
        onOpenChange={setShowForm}
        reminder={editingReminder}
        onSaved={() => router.refresh()}
      />

      <ReminderImportDialog
        open={showImport}
        onOpenChange={setShowImport}
        unitSystem={unitSystem}
      />
    </>
  )
}
