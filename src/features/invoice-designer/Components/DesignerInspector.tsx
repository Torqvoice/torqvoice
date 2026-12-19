'use client'

import { useServiceType } from '@/components/service-type-context'
import { useMeterTypes } from '@/components/meter-types-context'
import { useEquipmentTypes } from '@/components/equipment-types-context'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { useTypeKeyEnabled } from '@/components/type-key-context'
import { useCustomerReferenceEnabled } from '@/components/customer-reference-context'
import { useFleetNumberEnabled } from '@/components/fleet-number-context'
import { toast } from 'sonner'
import type {
  InvoiceDocumentStyle,
  InvoiceFieldConfig,
  InvoiceLayoutConfig,
  InvoiceSection,
  InvoiceSectionStyle,
} from '@/features/settings/Schema/invoiceLayoutSchema'
import {
  BOXED_ELIGIBLE_SECTIONS,
  COLUMN_ELIGIBLE_SECTIONS,
  equipmentScopeOf,
  fieldHasFixedSlot,
  FOOTER_SPECIAL_FIELD_IDS,
  SECTIONS_WITH_FIELDS,
  footerColumnsOf,
  layoutDocumentType,
  photoStyleOf,
  isCustomFieldId,
  toCustomFieldId,
} from '@/features/settings/Schema/invoiceLayoutSchema'
import { BASE_FONT_SIZE } from '@/features/vehicles/Components/invoice-pdf/styles'
import { FONT_OPTIONS, fontStack } from './types'
import { RAIL_FOCUS, railArrow } from './railKeys'
import {
  designerFieldName,
  type FieldGates,
  type FieldSetting,
  fieldOffered,
  fieldWaitingOnSetting,
  resolveSectionFields,
} from '../Lib/sectionFields'
import { type StylingGroupId, stylingGroupTitleKey } from '../Lib/designerSearch'
import type { DesignerTemplate } from './types'

/** Sections whose body is a table, and so offer line controls. */
const TABLE_SECTIONS = new Set([
  'items_table',
  'parts_table',
  'labor_table',
  'findings',
  'equipment',
])

/**
 * Tables of lines that can be divided by the parts' category. The labor table
 * is not one: labor lines carry no category.
 */
const GROUPABLE_SECTIONS = new Set(['items_table', 'parts_table'])

/** Sections that print a small heading of their own, which can be hidden. */
const HEADED_SECTIONS = new Set([
  'customer',
  'vehicle',
  'service',
  'general',
  'notes',
  'attached_documents',
  'warranty',
  'bank_account',
  'parts_table',
  'labor_table',
  'findings',
  'equipment',
])

const SWATCHES = [
  '#d97706',
  '#2563eb',
  '#059669',
  '#dc2626',
  '#7c3aed',
  '#475569',
  '#e11d48',
  '#ee7623',
]

/**
 * How the thing a search led to is pointed out: a pale wash with a blue line
 * around it, drawn as a shadow so nothing in the panel moves when it fades.
 */
const FOUND_MARK = 'rounded-[3px] bg-[#eef2ff] shadow-[0_0_0_5px_#eef2ff,0_0_0_7px_#2563eb]'
const FOUND_FADE =
  'transition-[background-color,box-shadow] duration-500 motion-reduce:transition-none'

/** Where a workshop switches on a field the designer cannot offer yet. */
const SETTING_HREF: Record<FieldSetting, string> = {
  customerReference: '/settings/invoice?tab=customFields#reference-po',
  fleetNumber: '/settings/invoice?tab=customFields#fleet-number',
  meters: '/settings/invoice?tab=customFields#meters',
}

function Group({
  title,
  children,
  target,
  marked,
}: {
  title: string
  children: ReactNode
  /** What the designer's search calls this group, when it can lead here. */
  target?: string
  /** A search just led here. */
  marked?: boolean
}) {
  return (
    <div
      data-search-target={target}
      data-search-marked={marked || undefined}
      className={`border-t border-[#eceef1] pt-2 ${FOUND_FADE} ${marked ? FOUND_MARK : ''}`}
    >
      <div className="pb-2 text-[11.5px] font-semibold uppercase tracking-[0.07em] text-[#8a8f97]">
        {title}
      </div>
      <div className="space-y-2">{children}</div>
    </div>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-[13px] font-medium">{label}</span>
      {children}
    </div>
  )
}

function Toggle({
  on,
  onChange,
  testId,
  label,
}: {
  on: boolean
  onChange: (on: boolean) => void
  /** What the switch turns on or off, for a reader who cannot see the row. */
  label?: string
  /** Named where it matters, so a test can reach this one rather than the
   *  fifth switch in the panel. */
  testId?: string
}) {
  return (
    <button
      type="button"
      // It behaves as a switch, so it says so: screen readers announce the
      // state, and it can be found by role rather than by shape.
      role="switch"
      aria-checked={on}
      aria-label={label}
      data-testid={testId}
      onClick={() => onChange(!on)}
      className={`relative h-[22px] w-[38px] shrink-0 rounded-full transition-colors ${RAIL_FOCUS} focus-visible:ring-offset-2`}
      style={{ background: on ? '#2563eb' : '#d7dade' }}
    >
      <span
        className="absolute top-[3px] h-4 w-4 rounded-full bg-white transition-all"
        style={{ left: on ? 19 : 3 }}
      />
    </button>
  )
}

/** A color with its hex beside it, and a clear when the value is optional. */
function Color({
  label,
  value,
  fallback,
  onChange,
  clearable = true,
}: {
  label: string
  value: string
  fallback: string
  onChange: (value: string) => void
  clearable?: boolean
}) {
  const t = useTranslations('settings.designer')
  return (
    <div className="flex items-center gap-2.5">
      <input
        type="color"
        value={value || fallback}
        onChange={(e) => onChange(e.target.value)}
        className="h-[30px] w-[34px] cursor-pointer rounded-md border border-[#e3e5e9] bg-white p-0.5"
      />
      <span className="flex-1 text-[13px] font-medium">{label}</span>
      <span className="font-mono text-[11px] text-[#8a8f97]">{value || t('auto')}</span>
      {clearable && (
        <button
          type="button"
          onClick={() => onChange('')}
          disabled={!value}
          className="text-[13px] text-[#8a8f97] hover:text-[#1a1d21] disabled:opacity-30"
        >
          ×
        </button>
      )}
    </div>
  )
}

/**
 * Give this document a mark of its own, without leaving the designer.
 *
 * A workshop's paperwork does not always want the badge the app wears: a
 * wider version for a letterhead, or one with the address set into it. So
 * what is uploaded here belongs to this document, and the company logo is
 * what prints until something is. Changing it here never touches the picture
 * in the sidebar, which is the surprise this exists to avoid.
 *
 * Put where the logo is being looked at, because somebody adjusting the
 * letterhead can see the file is wrong precisely because it is in front of
 * them, and sending them to another screen loses the layout in progress.
 */
function LogoUpload({
  value,
  own,
  onChange,
}: {
  value: string
  own: boolean
  onChange: (url: string) => void
}) {
  const t = useTranslations('settings.designer')
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)

  const upload = async (file: File) => {
    setBusy(true)
    try {
      const body = new FormData()
      body.append('file', file)
      const res = await fetch('/api/protected/upload/logo', { method: 'POST', body })
      if (!res.ok) {
        const error = await res.json().catch(() => ({}))
        toast.error(error.error || t('logoFailed'))
        return
      }
      const { url } = await res.json()
      onChange(url)
    } catch {
      toast.error(t('logoFailed'))
    } finally {
      setBusy(false)
      // Cleared so choosing the same file again still fires a change.
      if (input.current) input.current.value = ''
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2.5">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-[6px] border border-[#e3e5e9] bg-white">
          {value ? (
            // Not next/image: an uploaded URL the loader cannot size.
            <img src={value} alt="" className="max-h-full max-w-full object-contain" />
          ) : (
            <span className="text-[15px] text-[#c3c7cd]">◫</span>
          )}
        </div>
        <div className="flex min-w-0 flex-1 gap-1.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => input.current?.click()}
            className="flex-1 rounded-[6px] border border-[#d7dade] bg-white px-2 py-1.5 text-[12.5px] font-medium hover:bg-[#f6f7f8] disabled:opacity-60"
          >
            {busy ? t('logoUploading') : value ? t('logoReplace') : t('logoUpload')}
          </button>
          {/* Clearing this document's own mark returns it to the company
              logo; it never deletes the company logo itself, which belongs
              to the app rather than to any sheet. */}
          {own && (
            <button
              type="button"
              disabled={busy}
              onClick={() => onChange('')}
              className="rounded-[6px] border border-[#d7dade] bg-white px-2 py-1.5 text-[12.5px] text-[#8a8f97] hover:text-[#dc2626] disabled:opacity-60"
            >
              {t('logoReset')}
            </button>
          )}
        </div>
      </div>
      <p className="text-[11.5px] leading-snug text-[#8a8f97]">
        {own ? t('logoOwn') : t('logoInherited')}
      </p>
      <input
        ref={input}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (file) void upload(file)
        }}
      />
    </div>
  )
}

function Slider({
  label,
  value,
  min,
  max,
  suffix,
  onChange,
}: {
  label: string
  value: number
  min: number
  max: number
  suffix: string
  onChange: (value: number) => void
}) {
  return (
    <div>
      <div className="mb-1.5 flex justify-between text-[13px] font-medium">
        <span>{label}</span>
        <span className="font-normal text-[#8a8f97]">
          {value}
          {suffix}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-[#2563eb]"
      />
    </div>
  )
}

function Choice({
  options,
  value,
  onChange,
}: {
  options: { value: string; label: string }[]
  value: string
  onChange: (value: string) => void
}) {
  return (
    <div className="flex gap-0.5 rounded-md bg-[#f0f1f4] p-[3px]">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          onClick={() => onChange(option.value)}
          className="flex-1 rounded-[5px] py-1.5 text-[12.5px] transition-colors"
          style={{
            background: value === option.value ? '#fff' : 'transparent',
            fontWeight: value === option.value ? 600 : 400,
            boxShadow: value === option.value ? '0 1px 2px rgba(26,29,33,0.08)' : undefined,
          }}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

const HEADER_STYLES = ['standard', 'compact', 'modern', 'framed']

export interface DesignerFieldDef {
  id: string
  label: string
  name: string
  isActive: boolean
}

export function DesignerInspector({
  layout,
  template,
  customFields,
  selected,
  onSelect,
  onSection,
  onPlaceInFlow,
  onSectionStyle,
  onDocument,
  onTemplate,
  logoUrl,
  ownLogo,
  onLogo,
  sloganSet,
  paymentTermsSet,
  documentTitleDefault,
  equipmentTitleDefault,
  paymentTitleDefault = '',
  orgNumberLabel,
  orgNumberLabelDefault,
  onOrgNumberLabel,
  telegramBotLink,
  signatureSet,
  found,
}: {
  layout: InvoiceLayoutConfig
  template: DesignerTemplate
  customFields: DesignerFieldDef[]
  selected: string | null
  onSelect: (id: string | null) => void
  onSection: (id: string, patch: Partial<InvoiceSection>) => void
  /** Puts a block in the flow, in a column, discarding any hand placement. */
  onPlaceInFlow: (id: string, column: 'left' | 'right' | undefined) => void
  onSectionStyle: (id: string, style: InvoiceSectionStyle | undefined) => void
  onDocument: (patch: InvoiceDocumentStyle) => void
  onTemplate: (patch: Partial<DesignerTemplate>) => void
  /** The picture this document will print, whichever it comes from. */
  logoUrl: string
  /** Whether that picture is this document's own rather than the company's. */
  ownLogo: boolean
  onLogo: (url: string) => void
  /** Whether the workshop has a slogan, or the canvas is showing a stand-in. */
  sloganSet: boolean
  /** Whether payment terms are set, or the panel is showing a stand-in. */
  paymentTermsSet: boolean
  /** What the title strip prints when the workshop has not renamed it. */
  documentTitleDefault: string
  /** What the Equipment section is headed when the workshop has not worded it. */
  equipmentTitleDefault: string
  /** What the payment block is headed when the workshop has not worded it. */
  paymentTitleDefault?: string
  /** What the organisation number is called on paper, empty for the default. */
  orgNumberLabel: string
  /** The default caption in the reader's language, shown as the placeholder. */
  orgNumberLabelDefault: string
  onOrgNumberLabel: (value: string) => void
  /** The connected Telegram bot's link; the block is a stand-in without one. */
  telegramBotLink?: string
  /** Whether the person designing has saved a signature, or the canvas shows a stand-in. */
  signatureSet: boolean
  /**
   * What the designer's search just led to: the `data-search-target` of a
   * row, note, chip or group in this panel. A new `nonce` is a new arrival,
   * so choosing the same result twice points it out twice.
   */
  found?: { target: string; nonce: number } | null
}) {
  const t = useTranslations('settings.designer')
  const isMarine = useServiceType() === 'marine'
  const tSection = useTranslations('settings.layoutEditor.sections')
  const tField = useTranslations('settings.layoutEditor.fields')
  /** A field's name, whether it is one of ours or one the workshop defined. */
  const fieldName = (fieldId: string, sectionId?: string) =>
    designerFieldName(tField, isMarine, customFields, fieldId, sectionId)
  /** A section's name, or its id spaced out when nothing has named it. */
  const sectionName = (id: string) => (tSection.has(id) ? tSection(id) : id.replace(/_/g, ' '))
  /** The panel, to find and scroll to what a search led to. */
  const panelRef = useRef<HTMLDivElement>(null)
  /** The target wearing the mark. It fades after a moment. */
  const [marked, setMarked] = useState<string | null>(null)
  const foundTarget = found?.target ?? null
  const foundNonce = found?.nonce ?? 0
  // The nonce is the arrival: the same target chosen again is pointed out again.
  useEffect(() => {
    setMarked(foundTarget)
    if (!foundTarget) return
    const el = panelRef.current?.querySelector<HTMLElement>(`[data-search-target="${foundTarget}"]`)
    if (el) {
      el.scrollIntoView({ block: 'center' })
      // The keyboard lands on what the row is for: its switch, or the first
      // thing in it that can be pressed.
      const control = el.matches('button, a')
        ? el
        : (el.querySelector<HTMLElement>('[role="switch"]') ??
          el.querySelector<HTMLElement>('a, button, input, select'))
      control?.focus({ preventScroll: true })
    }
    const timer = window.setTimeout(() => setMarked(null), 4000)
    return () => window.clearTimeout(timer)
  }, [foundTarget, foundNonce])
  /** A Document styling group's title and its name for the search, from one list. */
  const styling = (id: StylingGroupId) => ({
    title: t(stylingGroupTitleKey(id)),
    target: `styling:${id}`,
    marked: marked === `styling:${id}`,
  })
  /**
   * The caption printed before the organisation number. Offered wherever the
   * number is looked at, in the header and in the payment panel, and again
   * with the sheet's own properties, so it is found from whichever side
   * somebody approaches it. One value: it is the company's, not the block's.
   */
  const orgNumberLabelGroup = (
    <Group {...styling('orgNumberLabel')}>
      <input
        type="text"
        maxLength={40}
        value={orgNumberLabel}
        placeholder={orgNumberLabelDefault}
        onChange={(e) => onOrgNumberLabel(e.target.value)}
        className="h-7 w-full rounded-md border border-[#e3e5e9] px-2 text-[12px]"
      />
      <p className="text-[11.5px] leading-snug text-[#8a8f97]">{t('orgNumberLabelHint')}</p>
    </Group>
  )
  const typeKeyEnabled = useTypeKeyEnabled()
  const customerReferenceEnabled = useCustomerReferenceEnabled()
  const fleetNumberEnabled = useFleetNumberEnabled()
  const metersDefined = useMeterTypes().length > 0
  const equipmentDefined = useEquipmentTypes().length > 0
  /** The field row being dragged to a new spot in the list, if any. */
  const [dragFieldId, setDragFieldId] = useState<string | null>(null)
  const section = selected ? layout.sections.find((s) => s.id === selected) : undefined
  const doc = layout.document ?? {}

  if (section) {
    const style = section.style ?? {}
    /**
     * The fields this section shows, resolved the way the generator resolves
     * them: no list of its own means every built-in field, visible.
     */
    const documentType = layoutDocumentType(layout)
    const { resolvedFields, availableCustomFields } = resolveSectionFields(
      section,
      documentType,
      customFields
    )
    // The footer prints its mark only when the field is switched on, and the
    // controls that dress that mark follow it.
    const footerLogoOn = resolvedFields.some((f) => f.id === 'logo' && f.visible)
    const setFields = (fields: InvoiceFieldConfig[]) => onSection(section.id, { fields })
    // Which rows can take an explicit weight: the payment block sets all its
    // values bold by design, and the letterhead's built-in lines are display
    // typography of their own.
    const boldable = (id: string) =>
      id !== 'vehicle_photo' &&
      section.id !== 'bank_account' &&
      section.id !== 'equipment' &&
      (section.id !== 'header' || isCustomFieldId(id))
    // Until the workshop chooses weights, the automatic leads show as bold:
    // a panel's first line, a footer column's head. One choice anywhere in
    // the section hands the whole section over to the choices.
    const autoBold = !resolvedFields.some((f) => f.bold !== undefined)
    const defaultBoldIds: Set<string> = (() => {
      if (!autoBold) return new Set<string>()
      if (section.id === 'footer') {
        // The same column flow the sheet prints, so the B marks the same
        // lines the footer sets bold.
        const detailIds = resolvedFields
          .filter((f) => f.visible && !FOOTER_SPECIAL_FIELD_IDS.has(f.id))
          .map((f) => f.id)
        const leads = footerColumnsOf(detailIds)
          .map((column) => column[0])
          .filter((id): id is string => Boolean(id) && !isCustomFieldId(id))
        return new Set(leads)
      }
      if (['customer', 'vehicle', 'service', 'general'].includes(section.id)) {
        // The photo is never a line, so never the one that leads.
        const first = resolvedFields.find((f) => f.visible && f.id !== 'vehicle_photo')
        if (first && !isCustomFieldId(first.id)) return new Set([first.id])
      }
      return new Set<string>()
    })()
    /** Slides the dragged row to the spot the pointer is over, live. */
    const moveField = (fieldId: string, overId: string) => {
      if (fieldId === overId) return
      const from = resolvedFields.findIndex((f) => f.id === fieldId)
      const to = resolvedFields.findIndex((f) => f.id === overId)
      if (from === -1 || to === -1) return
      const next = [...resolvedFields]
      const [moved] = next.splice(from, 1)
      next.splice(to, 0, moved)
      setFields(next)
    }
    const dragFieldOver = (overId: string) => {
      if (dragFieldId) moveField(dragFieldId, overId)
    }
    // The rows on screen: what the workshop has switched on decides which.
    const gates: FieldGates = {
      typeKeyEnabled,
      customerReferenceEnabled,
      fleetNumberEnabled,
      metersDefined,
    }
    // The vehicle's photo, on the invoice, the quote and the work order.
    const photoOffered = fieldOffered('vehicle', 'vehicle_photo', documentType, gates)
    // Off, or the style it prints in: the same switch the field list shows,
    // so the two can never disagree.
    const photoChoice = resolvedFields.some((f) => f.id === 'vehicle_photo' && f.visible)
      ? photoStyleOf(section)
      : 'off'
    const setPhotoChoice = (choice: string) =>
      onSection(section.id, {
        fields: resolvedFields.map((f) =>
          f.id === 'vehicle_photo' ? { ...f, visible: choice !== 'off' } : f
        ),
        photoStyle: choice === 'faded' ? 'faded' : undefined,
      })
    const shownFields = resolvedFields.filter((field) =>
      fieldOffered(section.id, field.id, documentType, gates)
    )
    // The field a search led to that the workshop has not switched on. Asked
    // again here, so the note is only there while it is true.
    const settingFieldId = foundTarget?.startsWith('setting:')
      ? foundTarget.slice('setting:'.length)
      : null
    const settingFor = settingFieldId
      ? fieldWaitingOnSetting(section.id, settingFieldId, documentType, gates)
      : null
    const settingNote =
      settingFieldId && settingFor ? { fieldId: settingFieldId, setting: settingFor } : null
    /**
     * The keyboard's reorder: past the next row up or down that can move, as
     * a drag would. A row printed in a place of its own is stepped over, the
     * same way a drag cannot drop onto it.
     */
    const stepField = (fieldId: string, direction: -1 | 1) => {
      const at = shownFields.findIndex((f) => f.id === fieldId)
      for (let i = at + direction; i >= 0 && i < shownFields.length; i += direction) {
        if (fieldHasFixedSlot(section.id, shownFields[i].id)) continue
        moveField(fieldId, shownFields[i].id)
        return
      }
    }
    const setStyle = (patch: InvoiceSectionStyle) => {
      const next = { ...style, ...patch }
      const kept = Object.fromEntries(
        Object.entries(next).filter(([, v]) => v !== undefined && v !== '')
      )
      onSectionStyle(section.id, Object.keys(kept).length ? kept : undefined)
    }

    return (
      <div
        ref={panelRef}
        className="w-[296px] shrink-0 overflow-y-auto border-l border-[#e3e5e9] bg-white p-4"
      >
        <button
          type="button"
          onClick={() => onSelect(null)}
          className="mb-2 text-[12.5px] font-medium text-[#2563eb] hover:underline"
        >
          ◂ {t('documentStyling')}
        </button>
        <div className="mb-0.5 flex items-center justify-between">
          <div className="text-[15px] font-bold">{sectionName(section.id)}</div>
          <button
            type="button"
            onClick={() => onSelect(null)}
            className="text-[15px] text-[#8a8f97]"
          >
            ✕
          </button>
        </div>
        <div className="mb-4 text-xs text-[#8a8f97]">{t('sectionSettings')}</div>

        <div className="space-y-3">
          {section.id === 'bank_account' && (
            <Group title={t('panelStyle')}>
              <Choice
                value={
                  section.variant ?? (template.headerStyle === 'framed' ? 'outline' : 'accent')
                }
                options={[
                  { value: 'accent', label: t('variant.accent') },
                  { value: 'panel', label: t('variant.panel') },
                  { value: 'outline', label: t('variant.outline') },
                  { value: 'lines', label: t('variant.lines') },
                  { value: 'supplier', label: t('variant.supplier') },
                ]}
                onChange={(variant) => onSection(section.id, { variant })}
              />
              <p className="text-[11.5px] leading-snug text-[#8a8f97]">
                {section.variant === 'supplier' ? t('variant.supplierHint') : t('variant.hint')}
              </p>
            </Group>
          )}

          {/* Which equipment the table lists. The vehicle's is the default:
              the attached equipment a fleet's paperwork asks for. */}
          {section.id === 'equipment' && (
            <Group title={t('equipmentList')}>
              <Choice
                value={equipmentScopeOf(section)}
                options={[
                  {
                    value: 'vehicle',
                    label: t(isMarine ? 'equipmentListVehicleMarine' : 'equipmentListVehicle'),
                  },
                  { value: 'job', label: t('equipmentListJob') },
                ]}
                onChange={(scope) =>
                  onSection(section.id, { scope: scope === 'job' ? 'job' : undefined })
                }
              />
              <p className="text-[11.5px] leading-snug text-[#8a8f97]">
                {equipmentDefined
                  ? t(isMarine ? 'equipmentListHintMarine' : 'equipmentListHint')
                  : t(isMarine ? 'equipmentNoneHintMarine' : 'equipmentNoneHint')}
              </p>
            </Group>
          )}

          {/* The vehicle's lines stacked, or side by side in one row. */}
          {section.id === 'vehicle' && (
            <Group title={t('vehicleLayout')}>
              <Choice
                value={section.variant === 'line' ? 'line' : 'stacked'}
                options={[
                  { value: 'stacked', label: t('vehicleLayoutStacked') },
                  { value: 'line', label: t('vehicleLayoutLine') },
                ]}
                onChange={(v) =>
                  onSection(section.id, { variant: v === 'line' ? 'line' : undefined })
                }
              />
            </Group>
          )}

          {/* The vehicle's own photo on the sheet: off, sharp beside the
              lines, or washed out behind the block. */}
          {section.id === 'vehicle' && photoOffered && (
            <Group title={t(isMarine ? 'vehiclePhotoMarine' : 'vehiclePhoto')}>
              <Choice
                value={photoChoice}
                options={[
                  { value: 'off', label: t('vehiclePhotoOff') },
                  { value: 'beside', label: t('vehiclePhotoBeside') },
                  { value: 'faded', label: t('vehiclePhotoFaded') },
                ]}
                onChange={setPhotoChoice}
              />
              <p className="text-[11.5px] leading-snug text-[#8a8f97]">
                {t(isMarine ? 'vehiclePhotoHintMarine' : 'vehiclePhotoHint')}
              </p>
            </Group>
          )}

          {section.id === 'condition_map' && (
            <Group title={t('conditionMapDrawing')}>
              <div>
                <div className="mb-1.5 text-[13px] font-medium">{t('conditionMapViews')}</div>
                <Choice
                  value={section.variant ?? 'all'}
                  options={[
                    { value: 'all', label: t('conditionMapViewsAll') },
                    { value: 'top', label: t('conditionMapViewsTop') },
                    { value: 'sides', label: t('conditionMapViewsSides') },
                  ]}
                  onChange={(variant) => onSection(section.id, { variant })}
                />
              </div>
              <Row label={t('totalsWidth')}>
                <input
                  type="number"
                  min={140}
                  max={515}
                  value={style.width ?? ''}
                  placeholder={t('auto')}
                  onChange={(e) =>
                    setStyle({ width: e.target.value ? Number(e.target.value) : undefined })
                  }
                  className="h-7 w-20 rounded-md border border-[#e3e5e9] px-2 text-[12px]"
                />
              </Row>
              <div>
                <div className="mb-1.5 text-[13px] font-medium">{t('alignment')}</div>
                <Choice
                  value={style.align ?? 'left'}
                  options={[
                    { value: 'left', label: t('columnLeft') },
                    { value: 'center', label: t('alignCenter') },
                    { value: 'right', label: t('columnRight') },
                  ]}
                  onChange={(align) => setStyle({ align: align as 'left' | 'center' | 'right' })}
                />
              </div>
              <p className="text-[11.5px] leading-snug text-[#8a8f97]">
                {t('conditionMapWidthHint')}
              </p>
              <Row label={t('conditionMapDense')}>
                <Toggle
                  on={style.dense === true}
                  onChange={(on) => setStyle({ dense: on ? true : undefined })}
                  testId="condition-map-dense"
                />
              </Row>
              <p className="text-[11.5px] leading-snug text-[#8a8f97]">
                {t('conditionMapDenseHint')}
              </p>
            </Group>
          )}

          {section.id === 'result' && (
            <Group title={t('panelStyle')}>
              <div>
                <div className="mb-1.5 text-[13px] font-medium">{t('alignment')}</div>
                <Choice
                  value={style.align ?? 'left'}
                  options={[
                    { value: 'left', label: t('columnLeft') },
                    { value: 'center', label: t('alignCenter') },
                    { value: 'right', label: t('columnRight') },
                  ]}
                  onChange={(align) => setStyle({ align: align as 'left' | 'center' | 'right' })}
                />
              </div>
              <Row label={t('totalsWidth')}>
                <input
                  type="number"
                  min={140}
                  max={515}
                  value={style.width ?? ''}
                  placeholder={t('auto')}
                  onChange={(e) =>
                    setStyle({ width: e.target.value ? Number(e.target.value) : undefined })
                  }
                  className="h-7 w-20 rounded-md border border-[#e3e5e9] px-2 text-[12px]"
                />
              </Row>
              <p className="text-[11.5px] leading-snug text-[#8a8f97]">{t('resultWidthHint')}</p>
            </Group>
          )}

          {section.id === 'totals' && (
            <Group title={t('panelStyle')}>
              <Choice
                value={section.variant ?? 'classic'}
                options={[
                  { value: 'classic', label: t('variant.classic') },
                  { value: 'box', label: t('variant.box') },
                  { value: 'panel', label: t('variant.panel') },
                  { value: 'accent', label: t('variant.accent') },
                ]}
                onChange={(variant) => onSection(section.id, { variant })}
              />
              <p className="text-[11.5px] leading-snug text-[#8a8f97]">{t('variant.totalsHint')}</p>
              <Row label={t('totalsWidth')}>
                <input
                  type="number"
                  min={140}
                  max={515}
                  value={style.width ?? ''}
                  placeholder={t('auto')}
                  onChange={(e) =>
                    setStyle({ width: e.target.value ? Number(e.target.value) : undefined })
                  }
                  className="h-7 w-20 rounded-md border border-[#e3e5e9] px-2 text-[12px]"
                />
              </Row>
              <p className="text-[11.5px] leading-snug text-[#8a8f97]">{t('totalsWidthHint')}</p>
            </Group>
          )}

          <Group title={t('placement')}>
            <Row label={t('visible')}>
              <Toggle
                testId="section-visible"
                on={section.visible}
                onChange={(visible) => onSection(section.id, { visible })}
              />
            </Row>
            {(section.id === 'items_table' ||
              section.id === 'parts_table' ||
              section.id === 'labor_table') && (
              <p className="text-[11.5px] leading-snug text-[#8a8f97]">
                {section.id === 'items_table' ? t('itemsTableHint') : t('tablesExclusiveHint')}
              </p>
            )}
            {GROUPABLE_SECTIONS.has(section.id) && (
              <div>
                <div className="mb-1.5 text-[13px] font-medium">{t('groupLines')}</div>
                <Choice
                  value={section.groupBy ?? 'none'}
                  options={[
                    { value: 'none', label: t('groupLinesOff') },
                    { value: 'category', label: t('groupLinesCategory') },
                  ]}
                  onChange={(v) =>
                    onSection(section.id, { groupBy: v === 'category' ? 'category' : undefined })
                  }
                />
                <p className="mt-1.5 text-[11.5px] leading-snug text-[#8a8f97]">
                  {t('groupLinesHint')}
                </p>
              </div>
            )}
            {GROUPABLE_SECTIONS.has(section.id) && (
              <Row label={t('showPartNumbers')}>
                <Toggle
                  testId="section-part-numbers"
                  label={t('showPartNumbers')}
                  on={section.partNumbers !== false}
                  onChange={(partNumbers) => onSection(section.id, { partNumbers })}
                />
              </Row>
            )}
            {COLUMN_ELIGIBLE_SECTIONS.has(section.id) && (
              <Choice
                value={section.column ?? 'full'}
                options={[
                  { value: 'full', label: t('columnFull') },
                  { value: 'left', label: t('columnLeft') },
                  { value: 'right', label: t('columnRight') },
                ]}
                onChange={(v) =>
                  // Choosing a column is choosing to be in the flow, so a block
                  // that had been dragged somewhere comes back to take it.
                  onPlaceInFlow(section.id, v === 'full' ? undefined : (v as 'left' | 'right'))
                }
              />
            )}
            {BOXED_ELIGIBLE_SECTIONS.has(section.id) && (
              <Row label={t('drawBox')}>
                <Toggle
                  testId="section-boxed"
                  on={section.boxed !== false}
                  onChange={(boxed) => onSection(section.id, { boxed })}
                />
              </Row>
            )}
            {HEADED_SECTIONS.has(section.id) && (
              <Row label={t('showHeading')}>
                <Toggle
                  testId="section-heading"
                  on={section.heading !== false}
                  onChange={(heading) => onSection(section.id, { heading })}
                />
              </Row>
            )}
          </Group>

          <Group title={t('spacing')}>
            {(layout.anchors?.[section.id] ||
              (section.id === 'header' && template.headerStyle === 'framed')) && (
              <p className="rounded-md bg-[#fef3c7] px-2.5 py-2 text-[11.5px] leading-snug text-[#92400e]">
                {t('placedByHand')}{' '}
                {section.id === 'header' && template.headerStyle === 'framed'
                  ? t('placedByHandFramed')
                  : t('placedByHandDrag')}
              </p>
            )}
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  ['marginTop', 'marginTop'],
                  ['marginBottom', 'marginBottom'],
                  ['marginLeft', 'marginLeft'],
                  ['marginRight', 'marginRight'],
                ] as const
              ).map(([key, labelKey]) => (
                <label key={key} className="flex items-center justify-between gap-1.5">
                  <span className="text-[12.5px] font-medium">{t(labelKey)}</span>
                  <input
                    type="number"
                    min={0}
                    max={key === 'marginLeft' || key === 'marginRight' ? 200 : 120}
                    value={style[key] ?? ''}
                    placeholder="0"
                    onChange={(e) =>
                      setStyle({ [key]: e.target.value ? Number(e.target.value) : undefined })
                    }
                    className="h-7 w-16 rounded-md border border-[#e3e5e9] px-2 text-[12px]"
                  />
                </label>
              ))}
            </div>
            <p className="text-[11.5px] leading-snug text-[#8a8f97]">{t('spacingHint')}</p>
            {(BOXED_ELIGIBLE_SECTIONS.has(section.id) ||
              section.id === 'bank_account' ||
              section.id === 'totals') && (
              <Slider
                label={t('innerPadding')}
                value={
                  style.padding ??
                  (section.id === 'totals' ? 0 : section.id === 'bank_account' ? 12 : 10)
                }
                min={0}
                max={40}
                suffix="pt"
                onChange={(padding) => setStyle({ padding })}
              />
            )}
          </Group>

          {/* What this document calls itself. It is the workshop's to write,
              because the right word is a matter of local law and local habit:
              a business registered for GST in Australia must head the sheet
              "Tax Invoice" and one that is not registered must not. Kept with
              the design rather than in settings, so a sheet sent last year
              keeps the name it was sent under. */}
          {section.id === 'document_title' && (
            <Group title={t('titleText')}>
              <input
                type="text"
                data-testid="section-title-text"
                maxLength={60}
                value={section.text ?? ''}
                placeholder={documentTitleDefault}
                onChange={(e) => onSection(section.id, { text: e.target.value || undefined })}
                className="h-7 w-full rounded-md border border-[#e3e5e9] px-2 text-[12px]"
              />
              <p className="text-[11.5px] leading-snug text-[#8a8f97]">{t('titleTextHint')}</p>
            </Group>
          )}

          {/* The table's heading is the workshop's to word, the way a fleet's
              paperwork may call it "Attached equipment details". */}
          {section.id === 'equipment' && (
            <Group title={t('equipmentTitle')}>
              <input
                type="text"
                data-testid="section-equipment-title"
                maxLength={60}
                value={section.text ?? ''}
                placeholder={equipmentTitleDefault}
                onChange={(e) => onSection(section.id, { text: e.target.value || undefined })}
                className="h-7 w-full rounded-md border border-[#e3e5e9] px-2 text-[12px]"
              />
              <p className="text-[11.5px] leading-snug text-[#8a8f97]">{t('equipmentTitleHint')}</p>
            </Group>
          )}

          {/* The payment block's heading, for a block that gathers who is
              paid with the account and may want to say so. */}
          {section.id === 'bank_account' && (
            <Group title={t('equipmentTitle')}>
              <input
                type="text"
                data-testid="section-payment-title"
                maxLength={60}
                value={section.text ?? ''}
                placeholder={paymentTitleDefault}
                onChange={(e) => onSection(section.id, { text: e.target.value || undefined })}
                className="h-7 w-full rounded-md border border-[#e3e5e9] px-2 text-[12px]"
              />
              <p className="text-[11.5px] leading-snug text-[#8a8f97]">{t('paymentTitleHint')}</p>
            </Group>
          )}

          {/* The slogan is the workshop's own words, kept in company settings
              rather than here, because it is the same line wherever it is
              printed. When there is none the canvas shows a stand-in so the
              block can be found and placed, and that has to say so: it looks
              exactly like a real slogan otherwise, and it prints as nothing.
              Opened in a new tab so a layout in progress is not lost. */}
          {section.id === 'slogan' && (
            <Group title={t('slogan')}>
              <p className="text-[11.5px] leading-snug text-[#8a8f97]">
                {sloganSet ? t('sloganSetHint') : t('sloganPlaceholderHint')}{' '}
                <a
                  href="/settings/company"
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium text-[#2563eb] underline underline-offset-2"
                >
                  {t('sloganLink')}
                </a>
              </p>
            </Group>
          )}

          {/* Payment terms live in payment settings, the same line on every
              invoice, so they are not edited here. When there is none the
              panel shows a stand-in so the row can be seen and switched, and
              that has to say so: it reads as a real term otherwise, and it
              prints as nothing. */}
          {section.id === 'bank_account' && (
            <Group title={t('paymentTerms')}>
              <p className="text-[11.5px] leading-snug text-[#8a8f97]">
                {paymentTermsSet ? t('paymentTermsSetHint') : t('paymentTermsPlaceholderHint')}{' '}
                <a
                  href="/settings/payment"
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium text-[#2563eb] underline underline-offset-2"
                >
                  {t('paymentTermsLink')}
                </a>
              </p>
            </Group>
          )}
          {section.id === 'bank_account' && orgNumberLabelGroup}

          {/* The code is only as real as the bot behind it. Connected, the
              sheet shows the workshop's own link; otherwise a stand-in that
              prints as nothing, and the way to the integration. */}
          {section.id === 'telegram_qr' && (
            <Group title={t('telegramQr')}>
              <p className="text-[11.5px] leading-snug text-[#8a8f97]">
                {telegramBotLink
                  ? t('telegramQrConnectedHint', {
                      link: telegramBotLink.replace(/^https?:\/\//, ''),
                    })
                  : t('telegramQrPlaceholderHint')}{' '}
                <a
                  href="/settings/integrations"
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium text-[#2563eb] underline underline-offset-2"
                >
                  {t('telegramQrLink')}
                </a>
              </p>
            </Group>
          )}

          {/* Whose hand it is depends on the document, so nothing here sets
              it: each person saves their own, and the sheet prints the
              signature of whoever issued it. */}
          {section.id === 'signature' && (
            <Group title={t('signatureWhose')}>
              <p className="text-[11.5px] leading-snug text-[#8a8f97]">
                {signatureSet ? t('signatureOwnHint') : t('signaturePlaceholderHint')}{' '}
                <a
                  href="/settings/account"
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium text-[#2563eb] underline underline-offset-2"
                >
                  {t('signatureLink')}
                </a>
              </p>
            </Group>
          )}

          {section.id === 'header' && (
            <Group title={t('logo')}>
              <LogoUpload value={logoUrl} own={ownLogo} onChange={onLogo} />
              {/* The logo is printed by the header, so its size is set where
                  the header is rather than in a list of sheet properties. */}
              <Slider
                label={t('size')}
                value={template.logoSize}
                min={50}
                max={200}
                suffix="%"
                onChange={(logoSize) => onTemplate({ logoSize })}
              />
              <div>
                <div className="mb-1.5 text-[13px] font-medium">{t('alignment')}</div>
                <Choice
                  value={
                    style.align ??
                    (template.headerStyle === 'modern'
                      ? 'center'
                      : template.headerStyle === 'compact'
                        ? 'left'
                        : 'right')
                  }
                  options={[
                    { value: 'left', label: t('columnLeft') },
                    { value: 'center', label: t('alignCenter') },
                    { value: 'right', label: t('columnRight') },
                  ]}
                  onChange={(align) => setStyle({ align: align as 'left' | 'center' | 'right' })}
                />
              </div>
              <p className="text-[11.5px] leading-snug text-[#8a8f97]">{t('logoHint')}</p>
            </Group>
          )}
          {section.id === 'header' && orgNumberLabelGroup}

          {/* The footer prints the same logo when it is switched on below, so
              it offers the same swap rather than sending somebody to the
              header to change a picture they are looking at down here. */}
          {section.id === 'footer' && (
            <Group title={t('logo')}>
              <LogoUpload value={logoUrl} own={ownLogo} onChange={onLogo} />
              {/* There is nothing to align until the mark is switched on, so
                  the control appears with it and the hint below tells a shop
                  where the switch is until then. */}
              {footerLogoOn && (
                <div>
                  <div className="mb-1.5 text-[13px] font-medium">{t('alignment')}</div>
                  <Choice
                    value={style.logoAlign ?? 'center'}
                    options={[
                      { value: 'left', label: t('columnLeft') },
                      { value: 'center', label: t('alignCenter') },
                      { value: 'right', label: t('columnRight') },
                    ]}
                    onChange={(logoAlign) =>
                      setStyle({ logoAlign: logoAlign as 'left' | 'center' | 'right' })
                    }
                  />
                </div>
              )}
              {!footerLogoOn && (
                <p className="text-[11.5px] leading-snug text-[#8a8f97]">{t('footerLogoHint')}</p>
              )}
            </Group>
          )}

          {SECTIONS_WITH_FIELDS.has(section.id) && (
            <Group title={t('fields')}>
              {/* The type key's row only for a workshop that records it. It stays in
                  the saved list either way, so its switch and place survive. */}
              {shownFields.map((field) => (
                <div
                  key={field.id}
                  data-testid={`field-row-${field.id}`}
                  data-search-target={`field:${field.id}`}
                  data-search-marked={marked === `field:${field.id}` || undefined}
                  data-fixed-slot={fieldHasFixedSlot(section.id, field.id) || undefined}
                  // A field the sheet prints in a place of its own offers no
                  // drag, and is no place to drop one either: the position it
                  // would take is not a position the print reads.
                  draggable={!fieldHasFixedSlot(section.id, field.id)}
                  onDragStart={(e) => {
                    if (fieldHasFixedSlot(section.id, field.id)) return
                    e.dataTransfer.effectAllowed = 'move'
                    setDragFieldId(field.id)
                  }}
                  onDragEnd={() => setDragFieldId(null)}
                  onDragOver={(e) => e.preventDefault()}
                  onDragEnter={() => {
                    if (fieldHasFixedSlot(section.id, field.id)) return
                    dragFieldOver(field.id)
                  }}
                  onDrop={(e) => {
                    e.preventDefault()
                    setDragFieldId(null)
                  }}
                  onKeyDown={(e) => {
                    // Alt with an arrow moves the field from anywhere in its row.
                    if (fieldHasFixedSlot(section.id, field.id)) return
                    const direction = railArrow(e, true)
                    if (!direction) return
                    e.preventDefault()
                    stepField(field.id, direction)
                  }}
                  className={`flex items-center justify-between gap-2 ${FOUND_FADE} ${
                    dragFieldId === field.id ? 'opacity-50' : ''
                  } ${marked === `field:${field.id}` ? FOUND_MARK : ''}`}
                >
                  {fieldHasFixedSlot(section.id, field.id) ? (
                    <span
                      className="select-none text-[13px] leading-none text-[#dcdee2]"
                      title={t('fieldFixedSlot')}
                    >
                      ·
                    </span>
                  ) : (
                    <button
                      type="button"
                      aria-label={t('fieldDragHandleKeyboard', {
                        field: fieldName(field.id, section.id),
                      })}
                      title={t('fieldDragHandle')}
                      onKeyDown={(e) => {
                        const direction = railArrow(e, false)
                        if (!direction) return
                        e.preventDefault()
                        e.stopPropagation()
                        stepField(field.id, direction)
                      }}
                      className={`cursor-grab select-none rounded text-[13px] leading-none text-[#c3c7cd] ${RAIL_FOCUS}`}
                    >
                      ⠿
                    </button>
                  )}
                  <span className="min-w-0 flex-1 truncate text-[13px] font-medium">
                    {fieldName(field.id, section.id)}
                  </span>
                  {boldable(field.id) &&
                    (() => {
                      const boldOn = field.bold ?? defaultBoldIds.has(field.id)
                      return (
                        <button
                          type="button"
                          onClick={() =>
                            setFields(
                              resolvedFields.map((f) =>
                                f.id === field.id ? { ...f, bold: !boldOn } : f
                              )
                            )
                          }
                          className={`h-5 w-5 shrink-0 rounded text-[12px] font-bold leading-none transition-colors ${
                            boldOn
                              ? 'bg-[#e8edf9] text-[#2563eb]'
                              : 'text-[#c3c7cd] hover:text-[#5b6068]'
                          }`}
                          title={t('boldField')}
                        >
                          B
                        </button>
                      )
                    })()}
                  {isCustomFieldId(field.id) && (
                    <button
                      type="button"
                      onClick={() => setFields(resolvedFields.filter((f) => f.id !== field.id))}
                      className="text-[13px] text-[#8a8f97] hover:text-[#1a1d21]"
                      title={t('removeField')}
                    >
                      ×
                    </button>
                  )}
                  <Toggle
                    testId={`field-${field.id}`}
                    label={fieldName(field.id, section.id)}
                    on={field.visible}
                    onChange={(visible) =>
                      setFields(
                        resolvedFields.map((f) => (f.id === field.id ? { ...f, visible } : f))
                      )
                    }
                  />
                </div>
              ))}
              {settingNote && (
                // A field the workshop has not switched on has no row to show.
                // The search still leads here, and this says where the switch is.
                <div
                  data-testid="field-needs-setting"
                  data-search-target={`setting:${settingNote.fieldId}`}
                  className="rounded-md bg-[#fffbeb] px-2.5 py-2 text-[12.5px] leading-snug text-[#78350f] shadow-[0_0_0_2px_#f59e0b]"
                >
                  <div className="text-[13px] font-semibold text-[#1a1d21]">
                    {fieldName(settingNote.fieldId, section.id)}
                  </div>
                  {t('search.needsSettingNote')}{' '}
                  <a
                    href={SETTING_HREF[settingNote.setting]}
                    target="_blank"
                    rel="noreferrer"
                    className={`rounded font-semibold text-[#2563eb] underline underline-offset-2 ${RAIL_FOCUS}`}
                  >
                    {t('search.openSettings')}
                  </a>
                </div>
              )}
              {availableCustomFields.length > 0 && (
                <div className="pt-1">
                  <div className="pb-1.5 text-[11.5px] text-[#8a8f97]">{t('yourCustomFields')}</div>
                  <div className="flex flex-wrap gap-1.5">
                    {availableCustomFields.map((field) => (
                      <button
                        key={field.id}
                        type="button"
                        data-search-target={`chip:${field.id}`}
                        data-search-marked={marked === `chip:${field.id}` || undefined}
                        onClick={() =>
                          setFields([
                            ...resolvedFields,
                            { id: toCustomFieldId(field.id), visible: true },
                          ])
                        }
                        className={`rounded-md border border-dashed px-2 py-1 text-[12px] hover:border-[#2563eb] hover:text-[#2563eb] ${RAIL_FOCUS} ${
                          marked === `chip:${field.id}`
                            ? 'border-[#2563eb] bg-[#eef2ff] text-[#2563eb]'
                            : 'border-[#c9ccd1] text-[#5b6068]'
                        }`}
                      >
                        + {field.label || field.name}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </Group>
          )}

          <Group title={t('appearance')}>
            {/* The header has no body text and no panel heading, so the same
                two inks get names that say what they actually color there. */}
            <Color
              label={section.id === 'header' ? t('details') : t('text')}
              value={style.textColor ?? ''}
              fallback="#111827"
              onChange={(textColor) => setStyle({ textColor })}
            />
            <Color
              label={section.id === 'header' ? t('companyName') : t('heading')}
              value={style.labelColor ?? ''}
              fallback={template.primaryColor}
              onChange={(labelColor) => setStyle({ labelColor })}
            />
            <Color
              label={t('fill')}
              value={style.backgroundColor ?? ''}
              fallback="#f3f4f6"
              onChange={(backgroundColor) => setStyle({ backgroundColor })}
            />
            <Color
              label={t('border')}
              value={style.borderColor ?? ''}
              fallback="#111827"
              onChange={(borderColor) => setStyle({ borderColor })}
            />
            <Row label={TABLE_SECTIONS.has(section.id) ? t('lineWidth') : t('borderWidth')}>
              <input
                type="number"
                min={0}
                max={4}
                step={0.25}
                value={style.borderWidth ?? ''}
                placeholder={t('auto')}
                onChange={(e) =>
                  setStyle({ borderWidth: e.target.value ? Number(e.target.value) : undefined })
                }
                className="h-7 w-20 rounded-md border border-[#e3e5e9] px-2 text-[12px]"
              />
            </Row>
            {TABLE_SECTIONS.has(section.id) && (
              <Row label={t('outerBorder')}>
                <Toggle
                  on={style.outerBorder === true}
                  onChange={(on) => setStyle({ outerBorder: on ? true : undefined })}
                />
              </Row>
            )}
            {TABLE_SECTIONS.has(section.id) && (
              <div>
                <div className="mb-1.5 text-[13px] font-medium">{t('rowBanding')}</div>
                <Choice
                  value={style.stripes === true ? 'on' : style.stripes === false ? 'off' : 'auto'}
                  options={[
                    { value: 'auto', label: t('likeSheet') },
                    { value: 'on', label: t('on') },
                    { value: 'off', label: t('off') },
                  ]}
                  onChange={(v) => setStyle({ stripes: v === 'auto' ? undefined : v === 'on' })}
                />
              </div>
            )}
            <Row label={t('size')}>
              <input
                type="number"
                min={5}
                max={24}
                value={style.fontSize ?? ''}
                placeholder={t('auto')}
                onChange={(e) =>
                  setStyle({ fontSize: e.target.value ? Number(e.target.value) : undefined })
                }
                className="h-7 w-20 rounded-md border border-[#e3e5e9] px-2 text-[12px]"
              />
            </Row>
            <Row label={t('font')}>
              <select
                value={style.fontFamily ?? ''}
                onChange={(e) => setStyle({ fontFamily: e.target.value || undefined })}
                className="h-7 rounded-md border border-[#e3e5e9] bg-white px-1.5 text-[12px]"
              >
                <option value="">{t('inherit')}</option>
                {FONT_OPTIONS.map((font) => (
                  <option key={font.value} value={font.value}>
                    {font.label}
                  </option>
                ))}
              </select>
            </Row>
          </Group>
        </div>

        <div className="mt-4 rounded-md bg-[#f8f9fa] px-3 py-2.5 text-xs leading-relaxed text-[#8a8f97]">
          {t('sectionDragHint')}
        </div>
      </div>
    )
  }

  return (
    <div
      ref={panelRef}
      className="w-[296px] shrink-0 overflow-y-auto border-l border-[#e3e5e9] bg-white p-4"
    >
      <div className="text-[15px] font-bold">{t('document')}</div>
      <div className="mb-4 text-xs text-[#8a8f97]">{t('documentSubtitle')}</div>

      <div className="space-y-3">
        <Group {...styling('headerStyle')}>
          {/* Not a property of the header section: it decides whether the sheet
              has a band and a rail at all, and what the page's insets are. */}
          <div className="flex flex-col gap-1">
            {HEADER_STYLES.map((style) => (
              <button
                key={style}
                type="button"
                onClick={() => onTemplate({ headerStyle: style })}
                className="rounded-md border px-3 py-2 text-left text-[13px]"
                style={{
                  borderColor: template.headerStyle === style ? '#2563eb' : '#e3e5e9',
                  background: template.headerStyle === style ? '#eef2ff' : '#fff',
                  fontWeight: template.headerStyle === style ? 600 : 400,
                }}
              >
                {t(`headerStyle.${style}.name`)}
                <span className="block text-[11.5px] font-normal text-[#8a8f97]">
                  {t(`headerStyle.${style}.desc`)}
                </span>
              </button>
            ))}
          </div>
        </Group>

        <Group {...styling('colors')}>
          <Color
            label={t('primary')}
            value={template.primaryColor}
            fallback="#d97706"
            clearable={false}
            onChange={(primaryColor) => onTemplate({ primaryColor })}
          />
          <div className="flex flex-wrap gap-1.5">
            {SWATCHES.map((color) => (
              <button
                key={color}
                type="button"
                onClick={() => onTemplate({ primaryColor: color })}
                className="h-6 w-6 rounded-full"
                style={{
                  background: color,
                  border:
                    template.primaryColor === color ? '2px solid #1a1d21' : '2px solid transparent',
                }}
              />
            ))}
          </div>
          <Color
            label={t('background')}
            value={template.backgroundColor}
            fallback="#ffffff"
            onChange={(backgroundColor) => onTemplate({ backgroundColor })}
          />
          <Color
            label={t('text')}
            value={template.textColor}
            fallback="#111827"
            onChange={(textColor) => onTemplate({ textColor })}
          />
          <Color
            label={t('companyName')}
            value={template.companyTextColor}
            fallback="#ffffff"
            onChange={(companyTextColor) => onTemplate({ companyTextColor })}
          />
          <Color
            label={t('accent')}
            value={doc.accentColor ?? ''}
            fallback={template.primaryColor}
            onChange={(accentColor) => onDocument({ accentColor: accentColor || undefined })}
          />
        </Group>

        {template.headerStyle === 'framed' && (
          <Group {...styling('frame')}>
            <div>
              <div className="mb-1.5 text-[13px] font-medium">{t('rail')}</div>
              <Choice
                value={template.frameSide === 'right' ? 'right' : 'left'}
                options={[
                  { value: 'left', label: t('leftEdge') },
                  { value: 'right', label: t('rightEdge') },
                ]}
                onChange={(frameSide) => onTemplate({ frameSide })}
              />
            </div>
            <Color
              label={t('frameLine')}
              value={template.frameBorderColor}
              fallback="#111827"
              onChange={(frameBorderColor) => onTemplate({ frameBorderColor })}
            />
            <Slider
              label={t('cornerRadius')}
              value={template.frameRadius}
              min={0}
              max={24}
              suffix="pt"
              onChange={(frameRadius) => onTemplate({ frameRadius })}
            />
            <div>
              <div className="mb-1.5 text-[13px] font-medium">{t('shadow')}</div>
              <Choice
                value={
                  template.frameShadow === 'false' ||
                  template.frameShadow === 'thin' ||
                  template.frameShadow === 'wide'
                    ? template.frameShadow
                    : 'true'
                }
                options={[
                  { value: 'false', label: t('off') },
                  { value: 'thin', label: t('shadowThin') },
                  { value: 'true', label: t('shadowNormal') },
                  { value: 'wide', label: t('shadowWide') },
                ]}
                onChange={(frameShadow) => onTemplate({ frameShadow })}
              />
            </div>
          </Group>
        )}

        <Group {...styling('typography')}>
          <select
            value={template.fontFamily}
            onChange={(e) => onTemplate({ fontFamily: e.target.value })}
            className="w-full rounded-md border border-[#e3e5e9] bg-white px-2.5 py-2 text-[13px]"
            style={{ fontFamily: fontStack(template.fontFamily) }}
          >
            {FONT_OPTIONS.map((font) => (
              <option
                key={font.value}
                value={font.value}
                style={{ fontFamily: fontStack(font.value) }}
              >
                {font.label}
              </option>
            ))}
          </select>
          <Slider
            label={t('baseSize')}
            value={doc.fontSize ?? BASE_FONT_SIZE}
            min={6}
            max={14}
            suffix="pt"
            onChange={(fontSize) => onDocument({ fontSize })}
          />
        </Group>

        {orgNumberLabelGroup}

        <Group {...styling('page')}>
          <Slider
            label={t('margins')}
            value={doc.margin ?? 40}
            min={12}
            max={72}
            suffix="pt"
            onChange={(margin) => onDocument({ margin })}
          />
          <Slider
            label={t('rowHeight')}
            value={doc.rowPadding ?? 5}
            min={0}
            max={12}
            suffix="pt"
            onChange={(rowPadding) => onDocument({ rowPadding })}
          />
          <Row label={t('rowBanding')}>
            <Toggle on={doc.stripes !== false} onChange={(stripes) => onDocument({ stripes })} />
          </Row>
          <Color
            label={t('band')}
            value={doc.stripeColor ?? ''}
            fallback="#f3f4f6"
            onChange={(stripeColor) => onDocument({ stripeColor: stripeColor || undefined })}
          />
        </Group>
      </div>
    </div>
  )
}
