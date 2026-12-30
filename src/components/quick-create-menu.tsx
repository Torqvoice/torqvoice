'use client'

import { useGuardedPush } from '@/hooks/use-guarded-push'
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Plus,
  Loader2,
  CalendarPlus,
  Wrench,
  Users,
  Car,
  FileText,
  Package,
  ClipboardCheck,
  UserPlus,
} from 'lucide-react'
import { VehiclePickerDialog } from '@/components/vehicle-picker-dialog'
import { NewInspectionDialog } from '@/features/inspections/Components/NewInspectionDialog'
import { getTemplates } from '@/features/inspections/Actions/templateActions'
import { openBooking, useBookingAccess } from '@/components/booking-launcher'
import { useViewerRights } from '@/components/viewer-rights-context'
import { ShortcutKeys } from '@/features/shortcuts/Components/ShortcutKeys'
import { useShortcut } from '@/features/shortcuts/Components/ShortcutsProvider'

interface TemplateOption {
  id: string
  name: string
  isDefault: boolean
}

export function QuickCreateMenu() {
  const t = useTranslations('navigation')
  // Through the save guard: the menu is in the header of every page, an
  // open work order or quote with unsaved edits included.
  const go = useGuardedPush()
  const { canBook } = useBookingAccess()
  const { may, fullAccess } = useViewerRights()
  // Each choice needs the right to make the thing, and to open the list or
  // the page it is made on.
  const canMake = (subject: string) => may('create', subject) && may('read', subject)
  const canWorkOrder = canMake('services')
  const canCustomer = canMake('customers')
  const canVehicle = canMake('vehicles')
  const canQuote = canMake('quotes')
  const canPart = canMake('inventory')
  const canInspection = canMake('inspections')
  const [vehicleDialogOpen, setVehicleDialogOpen] = useState(false)
  const [inspectionDialogOpen, setInspectionDialogOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [templates, setTemplates] = useState<TemplateOption[]>([])

  // The picker searches vehicles itself, so there is nothing to load first.
  const handleNewWorkOrder = () => {
    setVehicleDialogOpen(true)
  }

  const handleNewInspection = async () => {
    setLoading(true)
    try {
      const result = await getTemplates()
      setTemplates(
        result.success && result.data
          ? result.data.map((t) => ({
              id: t.id,
              name: t.name,
              isDefault: t.isDefault,
            }))
          : []
      )
      setInspectionDialogOpen(true)
    } finally {
      setLoading(false)
    }
  }

  // The same two dialogs on their shortcuts. The rest of the menu opens a
  // page, which the shortcut registry does on its own.
  useShortcut('create.workOrder', handleNewWorkOrder, canWorkOrder)
  useShortcut('create.inspection', () => void handleNewInspection(), canInspection)
  useShortcut('create.appointment', () => openBooking(), canBook)

  // Somebody who may make nothing here gets no button at all.
  if (
    ![canWorkOrder, canBook, canCustomer, canVehicle, canQuote, canPart, canInspection].some(
      Boolean
    )
  ) {
    return null
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" disabled={loading}>
            {loading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Plus className="h-3.5 w-3.5" />
            )}
            {/* On a phone a running clock needs the width the word takes. */}
            <span className="max-sm:group-has-data-[slot=running-clock]/header-actions:sr-only">
              {t('quickCreate.title')}
            </span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuLabel>{t('quickCreate.title')}</DropdownMenuLabel>
          <DropdownMenuSeparator />
          {canWorkOrder && (
            <DropdownMenuItem onSelect={handleNewWorkOrder}>
              <Wrench className="h-4 w-4" />
              {t('quickCreate.workOrder')}
              <ShortcutKeys id="create.workOrder" className="ml-auto" />
            </DropdownMenuItem>
          )}
          {/* Beside the work order: the same car, for another day. */}
          {canBook && (
            <DropdownMenuItem onSelect={() => openBooking()}>
              <CalendarPlus className="h-4 w-4" />
              {t('quickCreate.appointment')}
              <ShortcutKeys id="create.appointment" className="ml-auto" />
            </DropdownMenuItem>
          )}
          {canCustomer && (
            <DropdownMenuItem onSelect={() => go('/customers?create=true')}>
              <Users className="h-4 w-4" />
              {t('quickCreate.customer')}
              <ShortcutKeys id="create.customer" className="ml-auto" />
            </DropdownMenuItem>
          )}
          {canVehicle && (
            <DropdownMenuItem onSelect={() => go('/vehicles?create=true')}>
              <Car className="h-4 w-4" />
              {t('quickCreate.vehicle')}
              <ShortcutKeys id="create.vehicle" className="ml-auto" />
            </DropdownMenuItem>
          )}
          {canQuote && (
            <DropdownMenuItem onSelect={() => go('/quotes?create=true')}>
              <FileText className="h-4 w-4" />
              {t('quickCreate.quote')}
              <ShortcutKeys id="create.quote" className="ml-auto" />
            </DropdownMenuItem>
          )}
          {canPart && (
            <DropdownMenuItem onSelect={() => go('/inventory?create=true')}>
              <Package className="h-4 w-4" />
              {t('quickCreate.part')}
              <ShortcutKeys id="create.part" className="ml-auto" />
            </DropdownMenuItem>
          )}
          {canInspection && (
            <DropdownMenuItem onSelect={handleNewInspection}>
              <ClipboardCheck className="h-4 w-4" />
              {t('quickCreate.inspection')}
              <ShortcutKeys id="create.inspection" className="ml-auto" />
            </DropdownMenuItem>
          )}

          {/* Everything above creates a record. This creates a person, which
              is a different kind of act and belongs behind its own heading:
              adding a mechanic is not the same errand as booking a car in. */}
          {fullAccess && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>{t('quickCreate.shopActions')}</DropdownMenuLabel>
              <DropdownMenuItem onSelect={() => go('/settings/team?add=true')}>
                <UserPlus className="mr-2 h-4 w-4" />
                {t('quickCreate.person')}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <VehiclePickerDialog open={vehicleDialogOpen} onOpenChange={setVehicleDialogOpen} />
      <NewInspectionDialog
        open={inspectionDialogOpen}
        onOpenChange={setInspectionDialogOpen}
        templates={templates}
      />
    </>
  )
}
