'use client'

import { useGuardedPush } from '@/hooks/use-guarded-push'
import { useState, useEffect, useMemo, useTransition } from 'react'
import { useTranslations } from 'next-intl'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DocsLink } from '@/components/docs-link'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { SearchableSelect } from '@/components/ui/searchable-select'
import { Loader2, Settings } from 'lucide-react'
import Link from 'next/link'
import { toast } from 'sonner'
import { useServiceType } from '@/components/service-type-context'
import { createInspection } from '../Actions/inspectionActions'
import { getTemplates } from '../Actions/templateActions'
import { VehicleCombobox } from '@/features/quotes/Components/VehicleCombobox'

interface TemplateOption {
  id: string
  name: string
  isDefault: boolean
}

interface VehicleOption {
  id: string
  make: string
  model: string
  year: number
  licensePlate: string | null
}

export function NewInspectionDialog({
  open,
  onOpenChange,
  templates: givenTemplates,
  preselectedVehicle,
  serviceRecordId,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The workshop's templates; fetched here when the opener has none to hand. */
  templates?: TemplateOption[]
  preselectedVehicle?: VehicleOption
  /** The booked job this inspection is started from; it is linked to the inspection. */
  serviceRecordId?: string
}) {
  const t = useTranslations('inspections.new')
  const tTemplates = useTranslations('inspections.templates')
  const tCertificate = useTranslations('inspections.certificate')
  const tVehicle = useTranslations('customers.detail.vehicleTable')
  const tDetails = useTranslations('quotes.details')
  const go = useGuardedPush()
  const serviceType = useServiceType()
  const [isPending, startTransition] = useTransition()
  const [fetchedTemplates, setFetchedTemplates] = useState<TemplateOption[]>([])
  const templates = givenTemplates ?? fetchedTemplates

  useEffect(() => {
    if (!open || givenTemplates) return
    getTemplates().then((result) => {
      if (result.success && result.data) {
        setFetchedTemplates(
          result.data.map((template) => ({
            id: template.id,
            name: template.name,
            isDefault: template.isDefault,
          }))
        )
      }
    })
  }, [open, givenTemplates])

  const defaultTemplate = templates.find((t) => t.isDefault)
  const [vehicleId, setVehicleId] = useState(preselectedVehicle?.id || '')
  const [templateId, setTemplateId] = useState(defaultTemplate?.id || '')
  const [mileage, setMileage] = useState('')
  // The combobox's own shape; the owner only matters to its list
  const initialVehicle = useMemo(
    () => (preselectedVehicle ? { ...preselectedVehicle, customerId: null, customer: null } : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [preselectedVehicle?.id]
  )

  useEffect(() => {
    if (open) {
      setVehicleId(preselectedVehicle?.id || '')
      setTemplateId(defaultTemplate?.id || '')
      setMileage('')
    }
    // Keyed on the id: an opener that rebuilds the vehicle object each render
    // would otherwise reset the choice while the dialog is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, preselectedVehicle?.id, defaultTemplate?.id])

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    startTransition(async () => {
      const result = await createInspection({
        vehicleId,
        templateId,
        mileage: mileage ? parseInt(mileage, 10) : undefined,
        serviceRecordId,
      }).catch(() => null)

      if (result?.success && result.data) {
        toast.success(t('created'))
        onOpenChange(false)
        go(`/inspections/${result.data.id}`)
      } else {
        toast.error(result?.error || t('createFailed'))
      }
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DocsLink href="/docs/features/inspections" variant="hint" className="self-start" />
        </DialogHeader>
        {/* min-w-0, or a long checklist name widens the form past the dialog's edge. */}
        <form onSubmit={handleSubmit} className="min-w-0 space-y-4">
          <div className="space-y-2">
            <Label>{t('vehicle')}</Label>
            <VehicleCombobox
              value={vehicleId}
              initialVehicle={initialVehicle}
              placeholder={tDetails('selectVehicle')}
              searchPlaceholder={t('searchVehicles')}
              emptyLabel={t('noVehicles')}
              allowNone={false}
              onChange={(id) => setVehicleId(id)}
            />
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label>{t('template')}</Label>
              <Link
                href="/settings/templates?tab=inspections"
                className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                onClick={() => onOpenChange(false)}
              >
                <Settings className="h-3 w-3" />
                {t('manageTemplates')}
              </Link>
            </div>
            <SearchableSelect
              value={templateId}
              onValueChange={setTemplateId}
              placeholder={t('selectTemplate')}
              options={templates.map((template) => ({
                value: template.id,
                label: `${template.name}${template.isDefault ? ` (${tTemplates('default')})` : ''}`,
              }))}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="inspection-mileage">
              {serviceType === 'marine' ? tVehicle('mileageMarine') : tVehicle('mileage')}
            </Label>
            <Input
              id="inspection-mileage"
              type="number"
              value={mileage}
              onChange={(e) => setMileage(e.target.value)}
              placeholder={tCertificate('optional')}
              min={0}
            />
          </div>

          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t('cancel')}
            </Button>
            <Button
              data-save-shortcut
              type="submit"
              disabled={isPending || !vehicleId || !templateId}
            >
              {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {t('create')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
