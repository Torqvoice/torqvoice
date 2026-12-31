'use client'

import { useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { UnitCombobox } from '@/features/inventory/Components/UnitCombobox'
import { AppCard } from '@/components/app-card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useConfirm } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { Switch } from '@/components/ui/switch'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from '@/components/ui/command'
import { toast } from 'sonner'
import { type EngineSizeUnit, engineSizeUnitOf } from '@/lib/engine-size'
import { measureSystemIn } from '@/features/inventory/Lib/units'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'
import {
  assignTechToUnassignedWorkOrders,
  countUnassignedWorkOrders,
} from '@/features/workboard/Actions/technicianActions'
import {
  Loader2,
  Percent,
  Ruler,
  Save,
  Wrench,
  Check,
  ChevronsUpDown,
  Plus,
  Tag,
  FileBadge,
} from 'lucide-react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { createTechnician } from '@/features/workboard/Actions/technicianActions'
import { cn } from '@/lib/utils'
import {
  MarkupMatrixEditor,
  draftsAreFilledIn,
  draftsFromTiers,
  startingDrafts,
  tiersFromDrafts,
} from '@/features/settings/Components/MarkupMatrixEditor'
import {
  parseMarkupTiers,
  parsePurchaseTaxPercent,
  serializeMarkupTiers,
} from '@/features/inventory/Lib/partPricing'
import { ReadOnlyBanner, SaveButton, ReadOnlyWrapper } from '../read-only-guard'
import { useSaveSettings } from '../use-save-settings'
import { useUnsavedSettings } from '../unsaved-settings'
import {
  DEFAULT_WORK_ORDER_TITLE_TEMPLATE,
  MAX_WORK_ORDER_TITLE_TEMPLATE_LENGTH,
  resolveWorkOrderTitle,
  SAMPLE_WORK_ORDER_TITLE_VALUES,
  unknownTokensIn,
  WORK_ORDER_TITLE_TOKENS,
} from '@/features/vehicles/Lib/workOrderTitle'
import { ServiceTypeSelector } from '../company/service-type-selector'

interface TechnicianOption {
  id: string
  name: string
}

export function WorkshopSettings({
  settings,
  technicians: initialTechnicians = [],
}: {
  settings: Record<string, string>
  technicians?: TechnicianOption[]
}) {
  const router = useRouter()
  const t = useTranslations('settings')
  const saveSettings = useSaveSettings()
  const [saving, setSaving] = useState(false)
  const [serviceType, setServiceType] = useState(
    settings[SETTING_KEYS.SERVICE_TYPE] || 'automotive'
  )

  const [defaultTechnicianId, setDefaultTechnicianId] = useState(
    settings[SETTING_KEYS.DEFAULT_TECHNICIAN_ID] || ''
  )
  const [technicians, setTechnicians] = useState<TechnicianOption[]>(initialTechnicians)
  const [techOpen, setTechOpen] = useState(false)
  const [techSearch, setTechSearch] = useState('')
  const [creatingTech, setCreatingTech] = useState(false)
  const [showNewInput, setShowNewInput] = useState(false)
  const [newTechName, setNewTechName] = useState('')
  const confirm = useConfirm()
  const [defaultLaborRate, setDefaultLaborRate] = useState(
    settings[SETTING_KEYS.DEFAULT_LABOR_RATE] || ''
  )
  const [unitSystem, setUnitSystem] = useState(settings[SETTING_KEYS.UNIT_SYSTEM] || 'imperial')
  const [measureSystem, setMeasureSystem] = useState<'metric' | 'imperial'>(
    measureSystemIn(settings)
  )
  const [engineSizeUnit, setEngineSizeUnit] = useState<EngineSizeUnit>(
    engineSizeUnitOf(settings[SETTING_KEYS.ENGINE_SIZE_UNIT])
  )
  const [defaultUnit, setDefaultUnit] = useState(
    settings[SETTING_KEYS.INVENTORY_DEFAULT_UNIT] || ''
  )
  // Unset means the default; a template saved empty means the plain name,
  // so the two are kept apart here rather than folded into one falsy value.
  const [titleTemplate, setTitleTemplate] = useState(
    settings[SETTING_KEYS.WORK_ORDER_TITLE_TEMPLATE] ?? DEFAULT_WORK_ORDER_TITLE_TEMPLATE
  )
  const titleTemplateInput = useRef<HTMLInputElement>(null)
  const insertTitleTag = (token: string) => {
    const tag = `{${token}}`
    const input = titleTemplateInput.current
    const at = input?.selectionStart ?? titleTemplate.length
    const before = titleTemplate.slice(0, at)
    const after = titleTemplate.slice(input?.selectionEnd ?? at)
    // A space between two tags typed back to back, so "{a}{b}" does not
    // print two values glued together.
    const glue = before && !/\s$/.test(before) && !after.startsWith(' ') ? ' ' : ''
    const next = `${before}${glue}${tag}${after}`.slice(0, MAX_WORK_ORDER_TITLE_TEMPLATE_LENGTH)
    setTitleTemplate(next)
    requestAnimationFrame(() => {
      input?.focus()
      const caret = Math.min(next.length, before.length + glue.length + tag.length)
      input?.setSelectionRange(caret, caret)
    })
  }
  const titlePreview = resolveWorkOrderTitle(titleTemplate, SAMPLE_WORK_ORDER_TITLE_VALUES)
  const unknownTitleTags = unknownTokensIn(titleTemplate)
  const [defaultMarkupPercent, setDefaultMarkupPercent] = useState(
    settings[SETTING_KEYS.PARTS_DEFAULT_MARKUP_PERCENT] || '0'
  )
  const [typeKeyEnabled, setTypeKeyEnabled] = useState(
    settings[SETTING_KEYS.VEHICLE_TYPE_KEY_ENABLED] === 'true'
  )
  const [markupAppliesToInventory, setMarkupAppliesToInventory] = useState(
    settings[SETTING_KEYS.PARTS_MARKUP_APPLIES_TO_INVENTORY] === 'true'
  )
  // The matrix is on when it has bands. Switched off, the bands are kept in a
  // setting of their own, so switching it back on loses nothing.
  const matrixInUse = parseMarkupTiers(settings[SETTING_KEYS.PARTS_MARKUP_TIERS]).length > 0
  const [markupBands, setMarkupBands] = useState(() =>
    draftsFromTiers(
      parseMarkupTiers(
        settings[
          matrixInUse ? SETTING_KEYS.PARTS_MARKUP_TIERS : SETTING_KEYS.PARTS_MARKUP_TIERS_OFF
        ]
      )
    )
  )
  const [purchaseTaxPercent, setPurchaseTaxPercent] = useState(
    settings[SETTING_KEYS.PARTS_PURCHASE_TAX_PERCENT] ?? ''
  )
  const [useMarkupMatrix, setUseMarkupMatrix] = useState(matrixInUse)
  const toggleMarkupMatrix = (on: boolean) => {
    setUseMarkupMatrix(on)
    if (on && markupBands.length === 0) setMarkupBands(startingDrafts(defaultMarkupPercent))
  }

  const selectedTechName = technicians.find((t) => t.id === defaultTechnicianId)?.name || ''

  const handleTechSelect = (techId: string, name: string) => {
    setDefaultTechnicianId(techId)
    setTechOpen(false)
    if (techId) handleAssignUnassigned(techId, name)
  }

  const handleAssignUnassigned = async (techId: string, name: string) => {
    // Nothing waiting for somebody, nothing to ask.
    const waiting = await countUnassignedWorkOrders().catch(() => null)
    if (!waiting?.success || !waiting.data?.count) return
    const ok = await confirm({
      title: t('workshop.assignDialogTitle'),
      description: t('workshop.assignDialogDescription', {
        name,
        count: waiting.data.count,
      }),
      confirmLabel: t('workshop.assignDialogConfirm'),
      cancelLabel: t('workshop.assignDialogSkip'),
      // It rewrites every unassigned work order, so Enter must not do it.
      defaultFocus: 'cancel',
    })
    if (!ok) return
    const result = await assignTechToUnassignedWorkOrders(techId)
    if (result.success && result.data) {
      toast.success(t('workshop.assignedUnassigned', { count: result.data.updated }))
    } else {
      toast.error(result.error || t('workshop.assignFailed'))
    }
  }

  const doCreateTechnician = async (name: string) => {
    if (!name.trim()) return
    setCreatingTech(true)
    const res = await createTechnician({ name: name.trim() })
    setCreatingTech(false)
    if (res.success && res.data) {
      const newTech = { id: res.data.id, name: res.data.name }
      setTechnicians((prev) => [...prev, newTech])
      setTechSearch('')
      setNewTechName('')
      setShowNewInput(false)
      handleTechSelect(newTech.id, newTech.name)
    } else {
      toast.error(t('workshop.failedCreateTech'))
    }
  }

  const searchLower = techSearch.toLowerCase()
  const exactMatch = technicians.some((tech) => tech.name.toLowerCase() === searchLower)

  const markSaved = useUnsavedSettings(
    [
      serviceType,
      defaultTechnicianId,
      defaultLaborRate,
      unitSystem,
      measureSystem,
      engineSizeUnit,
      defaultUnit,
      titleTemplate,
      defaultMarkupPercent,
      typeKeyEnabled,
      markupAppliesToInventory,
      markupBands,
      purchaseTaxPercent,
      useMarkupMatrix,
    ],
    saving
  )

  const purchaseTaxInvalid =
    purchaseTaxPercent.trim() !== '' && parsePurchaseTaxPercent(purchaseTaxPercent) === null

  const handleSave = async () => {
    if (purchaseTaxInvalid) {
      toast.error(t('workshop.purchaseTaxPercentInvalid'))
      document.getElementById('purchaseTaxPercent')?.focus()
      return
    }
    // A row without its markup was left out of the saved table without a word.
    if (useMarkupMatrix && !draftsAreFilledIn(markupBands)) {
      toast.error(t('workshop.markupMatrix.incomplete'))
      return
    }
    const markupTiers = serializeMarkupTiers(tiersFromDrafts(markupBands))
    setSaving(true)
    const saved = await saveSettings({
      [SETTING_KEYS.SERVICE_TYPE]: serviceType,
      [SETTING_KEYS.DEFAULT_TECHNICIAN_ID]: defaultTechnicianId,
      [SETTING_KEYS.DEFAULT_TECHNICIAN]: selectedTechName,
      [SETTING_KEYS.DEFAULT_LABOR_RATE]: defaultLaborRate,
      [SETTING_KEYS.UNIT_SYSTEM]: unitSystem,
      [SETTING_KEYS.MEASURE_SYSTEM]: measureSystem,
      [SETTING_KEYS.ENGINE_SIZE_UNIT]: engineSizeUnit,
      [SETTING_KEYS.INVENTORY_DEFAULT_UNIT]: defaultUnit.trim(),
      [SETTING_KEYS.WORK_ORDER_TITLE_TEMPLATE]: titleTemplate.trim(),
      [SETTING_KEYS.PARTS_DEFAULT_MARKUP_PERCENT]: defaultMarkupPercent,
      [SETTING_KEYS.PARTS_MARKUP_APPLIES_TO_INVENTORY]: markupAppliesToInventory ? 'true' : 'false',
      [SETTING_KEYS.PARTS_PURCHASE_TAX_PERCENT]:
        parsePurchaseTaxPercent(purchaseTaxPercent)?.toString() ?? '',
      [SETTING_KEYS.PARTS_MARKUP_TIERS]: useMarkupMatrix ? markupTiers : '',
      [SETTING_KEYS.PARTS_MARKUP_TIERS_OFF]: useMarkupMatrix ? '' : markupTiers,
      [SETTING_KEYS.VEHICLE_TYPE_KEY_ENABLED]: typeKeyEnabled ? 'true' : 'false',
    })
    setSaving(false)
    if (!saved) return
    markSaved()
    router.refresh()
    toast.success(t('workshop.saved'))
  }

  return (
    <div className="space-y-6">
      <ReadOnlyBanner />
      <ReadOnlyWrapper>
        <div id="workshop-service-type">
          <ServiceTypeSelector serviceType={serviceType} onServiceTypeChange={setServiceType} />
        </div>
        <AppCard
          id="workshop-defaults"
          icon={Wrench}
          title={t('workshop.title')}
          contentClassName="space-y-6"
        >
          <p className="text-sm text-muted-foreground">{t('workshop.description')}</p>

          <div className="grid gap-4 sm:grid-cols-2">
            <div id="workshop-default-technician" className="space-y-2">
              <Label htmlFor="defaultTechnician">{t('workshop.defaultTechnician')}</Label>
              <Popover open={techOpen} onOpenChange={setTechOpen} modal={true}>
                <PopoverTrigger asChild>
                  <Button
                    id="defaultTechnician"
                    variant="outline"
                    role="combobox"
                    aria-expanded={techOpen}
                    className="w-full justify-between font-normal"
                  >
                    <span className="truncate">
                      {selectedTechName || t('workshop.technicianPlaceholder')}
                    </span>
                    <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent
                  className="w-(--radix-popover-trigger-width) min-w-64 p-0"
                  align="start"
                >
                  <Command shouldFilter={true}>
                    <CommandInput
                      placeholder={t('workshop.technicianPlaceholder')}
                      value={techSearch}
                      onValueChange={setTechSearch}
                    />
                    <CommandList className="max-h-60 overflow-y-auto">
                      <CommandEmpty className="p-0" />
                      <CommandGroup>
                        <CommandItem
                          value="__none__"
                          onSelect={() => {
                            setDefaultTechnicianId('')
                            setTechOpen(false)
                          }}
                        >
                          <Check
                            className={cn(
                              'mr-2 h-4 w-4',
                              !defaultTechnicianId ? 'opacity-100' : 'opacity-0'
                            )}
                          />
                          <span className="text-muted-foreground">
                            {t('workshop.noTechnician')}
                          </span>
                        </CommandItem>
                        {technicians.map((tech) => (
                          <CommandItem
                            key={tech.id}
                            value={tech.name}
                            onSelect={() => handleTechSelect(tech.id, tech.name)}
                          >
                            <Check
                              className={cn(
                                'mr-2 h-4 w-4',
                                defaultTechnicianId === tech.id ? 'opacity-100' : 'opacity-0'
                              )}
                            />
                            {tech.name}
                          </CommandItem>
                        ))}
                      </CommandGroup>
                      {techSearch.trim() && !exactMatch && (
                        <CommandGroup>
                          <CommandItem
                            value={`__create__${techSearch}`}
                            onSelect={() => doCreateTechnician(techSearch)}
                            disabled={creatingTech}
                          >
                            <Plus className="mr-2 h-4 w-4" />
                            {creatingTech
                              ? t('workshop.creating')
                              : t('workshop.createTechnician', { name: techSearch.trim() })}
                          </CommandItem>
                        </CommandGroup>
                      )}
                      <CommandSeparator />
                      <CommandGroup>
                        {showNewInput ? (
                          <div
                            className="flex items-center gap-1.5 px-2 py-1.5"
                            onKeyDown={(e) => e.stopPropagation()}
                          >
                            <Input
                              autoFocus
                              placeholder={t('workshop.newTechPlaceholder')}
                              value={newTechName}
                              onChange={(e) => setNewTechName(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault()
                                  doCreateTechnician(newTechName)
                                }
                                if (e.key === 'Escape') {
                                  setShowNewInput(false)
                                  setNewTechName('')
                                }
                              }}
                              className="h-7 text-sm"
                              disabled={creatingTech}
                            />
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 px-2 shrink-0"
                              disabled={creatingTech || !newTechName.trim()}
                              onClick={() => doCreateTechnician(newTechName)}
                            >
                              {creatingTech ? t('workshop.creating') : t('workshop.addTech')}
                            </Button>
                          </div>
                        ) : (
                          <CommandItem value="__add_new__" onSelect={() => setShowNewInput(true)}>
                            <Plus className="mr-2 h-4 w-4" />
                            {t('workshop.addNewTech')}
                          </CommandItem>
                        )}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
            </div>
            <div className="space-y-2">
              <Label htmlFor="defaultLaborRate">{t('workshop.defaultLaborRate')}</Label>
              <Input
                id="defaultLaborRate"
                type="number"
                placeholder={t('workshop.laborRatePlaceholder')}
                value={defaultLaborRate}
                onChange={(e) => setDefaultLaborRate(e.target.value)}
              />
            </div>
          </div>

          {/* Hours are set per weekday on their own page now, beside the
              holidays and time off that shorten them. */}
          <p className="text-sm text-muted-foreground">
            {t('workshop.openingHoursMoved')}{' '}
            <Link href="/settings/opening-hours" className="underline underline-offset-4">
              {t('workshop.openingHoursLink')}
            </Link>
          </p>

          <Separator />

          {/* What a job is called before anybody types a title. Resolved on
              the server when the draft is made, so the preview here uses
              sample values; the rules are in workOrderTitle.ts. */}
          <div id="workshop-title-template" className="space-y-4">
            <div className="flex flex-row items-center gap-3">
              <Tag className="h-5 w-5 text-muted-foreground" />
              <h3 className="text-lg font-semibold">{t('workshop.titleTemplateTitle')}</h3>
            </div>
            <p className="text-sm text-muted-foreground">
              {t('workshop.titleTemplateDescription')}
            </p>
            <div className="space-y-2">
              <Label htmlFor="workOrderTitleTemplate">{t('workshop.titleTemplate')}</Label>
              <Input
                id="workOrderTitleTemplate"
                ref={titleTemplateInput}
                value={titleTemplate}
                maxLength={MAX_WORK_ORDER_TITLE_TEMPLATE_LENGTH}
                placeholder={t('workshop.titleTemplatePlaceholder')}
                autoComplete="off"
                onChange={(e) => setTitleTemplate(e.target.value)}
              />
              <div className="flex flex-wrap gap-1.5">
                {WORK_ORDER_TITLE_TOKENS.map((token) => (
                  <Button
                    key={token}
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 px-2 font-mono text-xs"
                    data-testid={`work-order-title-tag-${token}`}
                    title={t(`workshop.titleTemplateTags.${token}`)}
                    onClick={() => insertTitleTag(token)}
                  >
                    {`{${token}}`}
                  </Button>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">{t('workshop.titleTemplateHint')}</p>
              <p className="text-sm" data-testid="work-order-title-preview">
                {t('workshop.titleTemplatePreview', { title: titlePreview })}
              </p>
              {unknownTitleTags.length > 0 && (
                <p className="text-xs text-destructive" data-testid="work-order-title-unknown">
                  {t('workshop.titleTemplateUnknown', { tags: unknownTitleTags.join(', ') })}
                </p>
              )}
            </div>
          </div>

          <Separator />

          {/* Pricing, not paperwork: the markup decides what a part costs the
              customer, which is settled here on the job, long before an
              invoice exists. */}
          <div id="workshop-parts-markup" className="space-y-4">
            <div className="flex flex-row items-center gap-3">
              <Percent className="h-5 w-5 text-muted-foreground" />
              <h3 className="text-lg font-semibold">{t('workshop.partsMarkupTitle')}</h3>
            </div>
            <p className="text-sm text-muted-foreground">{t('workshop.partsMarkupDescription')}</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="defaultMarkupPercent">{t('workshop.defaultMarkupPercent')}</Label>
                <Input
                  id="defaultMarkupPercent"
                  type="number"
                  min="0"
                  step="0.1"
                  placeholder="0"
                  value={defaultMarkupPercent}
                  onChange={(e) => setDefaultMarkupPercent(e.target.value)}
                  disabled={useMarkupMatrix}
                  className="w-32"
                />
                <p className="text-sm text-muted-foreground">
                  {useMarkupMatrix
                    ? t('workshop.defaultMarkupPercentMatrixOn')
                    : t('workshop.defaultMarkupPercentHint')}
                </p>
              </div>
              <div className="space-y-2">
                <Label
                  htmlFor="markupAppliesToInventory"
                  className="flex items-center justify-between gap-3"
                >
                  <span>{t('workshop.markupAppliesToInventory')}</span>
                  <Switch
                    id="markupAppliesToInventory"
                    checked={markupAppliesToInventory}
                    onCheckedChange={setMarkupAppliesToInventory}
                  />
                </Label>
                <p className="text-sm text-muted-foreground">
                  {t('workshop.markupAppliesToInventoryHint')}
                </p>
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="purchaseTaxPercent">{t('workshop.purchaseTaxPercent')}</Label>
              <div className="flex items-center gap-2">
                <Input
                  id="purchaseTaxPercent"
                  type="number"
                  min="0"
                  max="100"
                  step="0.1"
                  placeholder="0"
                  value={purchaseTaxPercent}
                  onChange={(e) => setPurchaseTaxPercent(e.target.value)}
                  aria-invalid={purchaseTaxInvalid || undefined}
                  className="w-32"
                />
                <span className="text-sm text-muted-foreground">%</span>
              </div>
              {purchaseTaxInvalid && (
                <p className="text-sm text-destructive">
                  {t('workshop.purchaseTaxPercentInvalid')}
                </p>
              )}
              <p className="text-sm text-muted-foreground">
                {t('workshop.purchaseTaxPercentHint')}
              </p>
            </div>
            <div id="markupMatrix" className="space-y-3 rounded-lg border p-4">
              <Label htmlFor="useMarkupMatrix" className="flex items-start justify-between gap-3">
                <span className="space-y-1">
                  <span className="block">{t('workshop.markupMatrix.title')}</span>
                  <span className="block text-sm font-normal text-muted-foreground">
                    {t('workshop.markupMatrix.description')}
                  </span>
                </span>
                <Switch
                  id="useMarkupMatrix"
                  checked={useMarkupMatrix}
                  onCheckedChange={toggleMarkupMatrix}
                />
              </Label>
              {useMarkupMatrix && (
                <MarkupMatrixEditor drafts={markupBands} onChange={setMarkupBands} />
              )}
            </div>
          </div>

          {serviceType !== 'marine' && (
            <>
              <Separator />

              <div className="space-y-4">
                <div className="flex flex-row items-center gap-3">
                  <FileBadge className="h-5 w-5 text-muted-foreground" />
                  <h3 className="text-lg font-semibold">{t('workshop.typeKeyTitle')}</h3>
                </div>
                <div className="space-y-2">
                  <Label
                    htmlFor="typeKeyEnabled"
                    className="flex items-center justify-between gap-3"
                  >
                    <span>{t('workshop.typeKeyEnabled')}</span>
                    <Switch
                      id="typeKeyEnabled"
                      checked={typeKeyEnabled}
                      onCheckedChange={setTypeKeyEnabled}
                    />
                  </Label>
                  <p className="text-sm text-muted-foreground">{t('workshop.typeKeyHint')}</p>
                </div>
              </div>
            </>
          )}

          <Separator />

          <div id="workshop-units" className="space-y-4">
            <div className="flex flex-row items-center gap-3">
              <Ruler className="h-5 w-5 text-muted-foreground" />
              <h3 className="text-lg font-semibold">{t('workshop.unitsTitle')}</h3>
            </div>
            <p className="text-sm text-muted-foreground">{t('workshop.unitsDescription')}</p>

            <div className="grid gap-4 sm:grid-cols-2">
              <div id="workshop-unit-system" className="space-y-2">
                <Label htmlFor="unitSystem">{t('workshop.distanceLabel')}</Label>
                <Select value={unitSystem} onValueChange={setUnitSystem}>
                  <SelectTrigger id="unitSystem" className="w-full sm:w-56">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="metric">{t('workshop.kilometers')}</SelectItem>
                    <SelectItem value="imperial">{t('workshop.miles')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="measureSystem">{t('workshop.measureSystem')}</Label>
                <Select
                  value={measureSystem}
                  onValueChange={(value) =>
                    setMeasureSystem(value === 'metric' ? 'metric' : 'imperial')
                  }
                >
                  <SelectTrigger id="measureSystem" className="w-full sm:w-56">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="metric">{t('workshop.measureMetric')}</SelectItem>
                    <SelectItem value="imperial">{t('workshop.measureImperial')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* A marine workshop's engine field holds a model and power, not a displacement. */}
            {serviceType !== 'marine' && (
              <div className="space-y-2">
                <Label htmlFor="engineSizeUnit">{t('workshop.engineSizeUnit')}</Label>
                <Select
                  value={engineSizeUnit}
                  onValueChange={(value) => setEngineSizeUnit(engineSizeUnitOf(value))}
                >
                  <SelectTrigger id="engineSizeUnit" className="w-48">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="litres">{t('workshop.engineSizeLitres')}</SelectItem>
                    <SelectItem value="cc">{t('workshop.engineSizeCc')}</SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-sm text-muted-foreground">{t('workshop.engineSizeUnitHint')}</p>
              </div>
            )}

            <div className="space-y-2">
              <Label htmlFor="defaultUnit">{t('workshop.defaultStockUnit')}</Label>
              {/* Suggestions follow the (unsaved) system picked above, so
                  switching to imperial immediately offers qt/gal/lb. */}
              <UnitCombobox
                id="defaultUnit"
                className="w-48"
                value={defaultUnit}
                onChange={setDefaultUnit}
                unitSystem={measureSystem}
              />
              <p className="text-sm text-muted-foreground">{t('workshop.defaultStockUnitHint')}</p>
            </div>
          </div>

          <SaveButton>
            <Separator />
            <div className="flex items-center gap-3">
              <Button data-save-shortcut onClick={handleSave} disabled={saving}>
                {saving ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Save className="mr-2 h-4 w-4" />
                )}
                {t('workshop.saveWorkshop')}
              </Button>
            </div>
          </SaveButton>
        </AppCard>
      </ReadOnlyWrapper>
    </div>
  )
}
