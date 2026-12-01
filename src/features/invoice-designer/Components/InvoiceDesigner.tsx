'use client'

import { useMeterTypes } from '@/components/meter-types-context'
import { useEquipmentTypes } from '@/components/equipment-types-context'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Eye, EyeOff, FileText, Info, Lock, PenLine, Trash2 } from 'lucide-react'
import { useMessages, useTranslations } from 'next-intl'
import { withOrgNumberLabel } from '../Lib/labelOverrides'
import { RAIL_FOCUS, railArrow } from './railKeys'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { useConfirm } from '@/components/confirm-dialog'
import { useFormatDate } from '@/lib/use-format-date'
import { useSaveShortcut } from '@/hooks/use-save-shortcut'
import { DocsLink } from '@/components/docs-link'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import {
  buildLayoutFromPreset,
  layoutPresets,
  presetsFor,
} from '@/features/settings/Schema/layoutPresets'
import { certificateLabels } from '@/features/inspections/Lib/certificateLabels'
import {
  COLUMN_ELIGIBLE_SECTIONS,
  DESIGNER_LAYOUT_VERSION,
  layoutDocumentType,
  getDefaultInvoiceLayout,
  getDefaultLayout,
  materializeHiddenSection,
  mergeWithDefaults,
  type InvoiceDocumentStyle,
  type InvoiceLayoutConfig,
  type InvoiceSection,
  type InvoiceSectionStyle,
} from '@/features/settings/Schema/invoiceLayoutSchema'
import {
  saveCertificateLayoutConfig,
  saveInvoiceLayoutConfig,
  saveQuoteLayoutConfig,
  saveWorkOrderLayoutConfig,
} from '@/features/settings/Actions/invoiceLayoutActions'
import { invoiceLabels } from '../Lib/invoiceLabels'
import { workOrderLabels } from '../Lib/workOrderLabels'
import { setSettings } from '@/features/settings/Actions/settingsActions'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'
import {
  deleteDocumentDesign,
  getDocumentDesignUsage,
  saveDocumentDesign,
} from '../Actions/documentDesignActions'
import { SpecCanvas } from '../Render/SpecCanvas'
import { SpecThumbnail } from '../Render/SpecThumbnail'
import { buildDocumentSpec, type DocumentData } from '../Spec/buildSpec'
import { buildSampleData, type PrintLabels } from './sample'
import { useSampleFormat } from './useSampleFormat'
import { useTypeKeyEnabled } from '@/components/type-key-context'
import { useCustomerReferenceEnabled } from '@/components/customer-reference-context'
import { useFleetNumberEnabled } from '@/components/fleet-number-context'
import { useServiceType } from '@/components/service-type-context'
import { specForPreset } from './presetSpec'
import { themeOf } from './designTheme'
import type { InvoiceAnchor } from '@/features/settings/Schema/invoiceLayoutSchema'
import { DesignerInspector, type DesignerFieldDef } from './DesignerInspector'
import type { DesignerTemplate, DesignerWorkshop, DocumentType, SavedDesign } from './types'
import { DesignerSearch } from './DesignerSearch'
import {
  buildDesignerSearchIndex,
  customFieldHome,
  type DesignerSearchEntry,
  stylingGroupTitleKey,
} from '../Lib/designerSearch'
import { designerFieldName } from '../Lib/sectionFields'
import { type DesignerRecord, recordDocument } from '../Lib/recordDocument'
import { saveTargetOf } from '../Lib/saveTarget'
import { DesignerRecordBar } from './DesignerRecordBar'
import { reapplyDesignToInvoice } from '@/features/invoices/Actions/invoiceDesignActions'

/** The template fields a preset carries, over whatever is already set. */
function presetTemplatePatch(preset: (typeof layoutPresets)[number]) {
  return {
    primaryColor: preset.template.primaryColor,
    headerStyle: preset.template.headerStyle,
    fontFamily: preset.template.fontFamily,
    frameSide: preset.template.frameSide ?? 'left',
    backgroundColor: preset.template.backgroundColor ?? '',
    textColor: preset.template.textColor ?? '',
  }
}

export function InvoiceDesigner({
  initialDocumentType,
  initialView,
  invoiceLayout,
  quoteLayout,
  certificateLayout,
  workOrderLayout,
  invoiceTemplate,
  quoteTemplate,
  certificateTemplate,
  workOrderTemplate,
  initialSavedDesigns = [],
  initialPresetId,
  initialDesignId,
  initialActiveDesigns,
  workshop: companyWorkshop,
  customFields: serviceCustomFields,
  quoteCustomFields = [],
  telegramBotLink,
  record,
}: {
  initialDocumentType: DocumentType
  initialView: 'gallery' | 'designer'
  invoiceLayout?: InvoiceLayoutConfig
  quoteLayout?: InvoiceLayoutConfig
  certificateLayout?: InvoiceLayoutConfig
  workOrderLayout?: InvoiceLayoutConfig
  invoiceTemplate: DesignerTemplate
  quoteTemplate: DesignerTemplate
  /** The certificate's look; it falls back to the invoice's when never set. */
  certificateTemplate?: DesignerTemplate
  /** The work order's look; it falls back to the invoice's when never set. */
  workOrderTemplate?: DesignerTemplate
  initialSavedDesigns?: SavedDesign[]
  /** A preset to arrive with already applied, from settings' starting points. */
  initialPresetId?: string
  /** A saved design to arrive with already applied, from settings' cards. */
  initialDesignId?: string
  /** What each document's design is based on: "preset:<id>" or "design:<id>". */
  initialActiveDesigns?: Record<DocumentType, string>
  workshop: DesignerWorkshop
  customFields: DesignerFieldDef[]
  quoteCustomFields?: DesignerFieldDef[]
  /** The connected Telegram bot's t.me link, or nothing when no bot is set up. */
  telegramBotLink?: string
  /** A real document to design with, opened from its share page. */
  record?: DesignerRecord | null
}) {
  const router = useRouter()
  const t = useTranslations('settings.designer')
  const typeKeyEnabled = useTypeKeyEnabled()
  const customerReferenceEnabled = useCustomerReferenceEnabled()
  const fleetNumberEnabled = useFleetNumberEnabled()
  const meterTypes = useMeterTypes()
  const equipmentTypes = useEquipmentTypes()
  const tSection = useTranslations('settings.layoutEditor.sections')
  const tPreset = useTranslations('settings.layoutEditor.presets')
  const tField = useTranslations('settings.layoutEditor.fields')
  const tAlias = useTranslations('settings.designer.search.aliases')
  const isMarine = useServiceType() === 'marine'
  const { formatDate } = useFormatDate()
  const messages = useMessages() as {
    pdf?: Record<string, Record<string, string>>
  }
  // Arriving with ?preset= or ?design= means a starting point was picked in
  // settings: land in the designer with it applied, as unsaved work. A named
  // design wins over a preset when a link somehow carries both.
  const initialDesign = initialDesignId
    ? initialSavedDesigns.find((d) => d.id === initialDesignId)
    : undefined
  const initialPreset =
    !initialDesign && initialPresetId
      ? presetsFor(initialDocumentType).find((p) => p.id === initialPresetId)
      : undefined
  const arrivedWith = initialDesign ?? initialPreset
  // The open document's own design is what the canvas starts from. Unlike an
  // arrival with ?design= it is already in use, so nothing is unsaved yet.
  const recordRow =
    !arrivedWith && record?.design
      ? initialSavedDesigns.find((d) => d.id === record.design?.id)
      : undefined
  const openedDesign = initialDesign ?? recordRow
  const [view, setView] = useState<'gallery' | 'designer'>(arrivedWith ? 'designer' : initialView)
  const [docType, setDocType] = useState<DocumentType>(initialDocumentType)
  // Each document places its own entity's fields: quotes carry quote fields.
  // A certificate has no workshop-defined fields of its own.
  const customFields =
    docType === 'quote' ? quoteCustomFields : docType === 'certificate' ? [] : serviceCustomFields
  const [layouts, setLayouts] = useState<Record<DocumentType, InvoiceLayoutConfig>>(() => {
    const base = {
      invoice: invoiceLayout ?? getDefaultInvoiceLayout(),
      quote: quoteLayout ?? getDefaultInvoiceLayout(),
      certificate: certificateLayout ?? getDefaultLayout('certificate'),
      work_order: workOrderLayout ?? getDefaultLayout('work_order'),
    }
    if (openedDesign) base[initialDocumentType] = mergeWithDefaults(openedDesign.layout)
    else if (initialPreset) base[initialDocumentType] = buildLayoutFromPreset(initialPreset)
    return base
  })
  const [templates, setTemplates] = useState<Record<DocumentType, DesignerTemplate>>(() => {
    const base = {
      invoice: invoiceTemplate,
      quote: quoteTemplate,
      certificate: certificateTemplate ?? invoiceTemplate,
      work_order: workOrderTemplate ?? invoiceTemplate,
    }
    if (openedDesign) {
      base[initialDocumentType] = { ...openedDesign.template }
    } else if (initialPreset) {
      base[initialDocumentType] = {
        ...base[initialDocumentType],
        ...presetTemplatePatch(initialPreset),
      }
    }
    return base
  })
  const [selected, setSelected] = useState<string | null>(null)
  const [zoom, setZoom] = useState(1)
  const [rulers, setRulers] = useState(false)
  const [saving, setSaving] = useState(false)
  // Per document, because Save only writes the sheet being looked at: one
  // shared flag let saving the quote clear the invoice's unsaved edits.
  const [dirty, setDirty] = useState<Record<DocumentType, boolean>>({
    invoice: !!arrivedWith && initialDocumentType === 'invoice',
    quote: !!arrivedWith && initialDocumentType === 'quote',
    certificate: !!arrivedWith && initialDocumentType === 'certificate',
    work_order: !!arrivedWith && initialDocumentType === 'work_order',
  })
  // The preset or design in the URL is a one-shot instruction, consumed
  // above. Left in the address bar it would re-apply itself on every refresh,
  // overriding whatever the user picked since, so it is stripped once acted
  // on.
  useEffect(() => {
    if (!initialPresetId && !initialDesignId) return
    const url = new URL(window.location.href)
    url.searchParams.delete('preset')
    url.searchParams.delete('design')
    url.searchParams.set('view', 'designer')
    window.history.replaceState(null, '', url.toString())
  }, [initialPresetId, initialDesignId])

  // A reload or a closed tab throws away everything since the last Save —
  // including a template just carried in from settings — and then shows the
  // saved layout, which reads as the design changing by itself. The browser
  // asks first, so losing the work is a choice rather than a surprise.
  const leaving = useRef(false)
  useEffect(() => {
    if (!dirty.invoice && !dirty.quote && !dirty.certificate && !dirty.work_order) return
    const warn = (event: BeforeUnloadEvent) => {
      // Already asked, and answered, in the designer's own words.
      if (leaving.current) return
      event.preventDefault()
      // Chrome still wants the legacy channel to show the dialog.
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  /** What the sheet being edited is based on, per document, for the gallery. */
  const [activeDesigns, setActiveDesigns] = useState<Record<DocumentType, string>>(() => {
    const base = {
      invoice: initialActiveDesigns?.invoice ?? '',
      quote: initialActiveDesigns?.quote ?? '',
      certificate: initialActiveDesigns?.certificate ?? '',
      work_order: initialActiveDesigns?.work_order ?? '',
    }
    if (openedDesign) base[initialDocumentType] = `design:${openedDesign.id}`
    else if (initialPreset) base[initialDocumentType] = `preset:${initialPreset.id}`
    return base
  })
  /** What each document's workshop default is based on, moved only by a Save that writes it. */
  const [defaultDesigns, setDefaultDesigns] = useState<Record<DocumentType, string>>(() => ({
    invoice: initialActiveDesigns?.invoice ?? '',
    quote: initialActiveDesigns?.quote ?? '',
    certificate: initialActiveDesigns?.certificate ?? '',
    work_order: initialActiveDesigns?.work_order ?? '',
  }))
  /** The document on the canvas: the one the designer was opened with, on its own tab only. */
  const showing = record && record.type === docType ? record : null
  // Its saved design, until that is deleted here: what it resolves to then is
  // the server's to say, so nothing is assumed about it any more.
  const [recordDesign, setRecordDesign] = useState(
    recordRow ? { id: recordRow.id, name: recordRow.name } : null
  )
  const [recordDesignLost, setRecordDesignLost] = useState(Boolean(record?.design && !recordRow))
  const [savedDesigns, setSavedDesigns] = useState<SavedDesign[]>(initialSavedDesigns)
  // An invoice design is a starting point for a quote and the other way
  // round; a certificate's and a work order's sections are their own, so
  // their designs and the others' never appear on each other's canvas.
  const galleryDesigns = savedDesigns.filter((design) =>
    docType === 'certificate' || docType === 'work_order'
      ? design.documentType === docType
      : design.documentType !== 'certificate' && design.documentType !== 'work_order'
  )
  /** Open state and draft name for the save-design dialog. */
  const [namingDesign, setNamingDesign] = useState(false)
  const [designName, setDesignName] = useState(openedDesign?.name ?? '')
  const confirm = useConfirm()

  const layout = layouts[docType]
  const template = templates[docType]
  // What the canvas is filling in for the workshop: a slogan and payment terms
  // nobody has written show a stand-in that prints as nothing, and are marked
  // as such. The rest of the sample stands in for a job, which a real sheet
  // will have. The slogan is a block of its own; the terms are one row of the
  // payment panel, and marking the whole panel for them would be a lie about
  // the bank account beside them.
  const placeholderIds = useMemo(() => {
    const ids: string[] = []
    // A real document has no stand-ins: what it does not have, it prints nothing for.
    if (showing) return new Set(ids)
    if (!companyWorkshop.slogan?.trim()) ids.push('slogan')
    if (!companyWorkshop.paymentTerms?.trim()) ids.push('payment_terms')
    if (!telegramBotLink) ids.push('telegram_qr')
    if (!companyWorkshop.signatureUrl) ids.push('signature')
    return new Set(ids)
  }, [
    companyWorkshop.slogan,
    companyWorkshop.paymentTerms,
    companyWorkshop.signatureUrl,
    telegramBotLink,
    showing,
  ])
  // What this document actually prints: its own mark when it has one, the
  // company logo otherwise. The same fallback the print routes apply, so the
  // canvas cannot promise a picture the paper will not carry.
  // What the organisation number is called on paper ("ABN", "CVR", "VAT
  // no."). A company fact rather than a design choice, so it is one value
  // for both documents and is written to the company setting on save, the
  // same place the company page writes it. Edited here all the same, because
  // the number is looked at where it prints.
  const [orgNumberLabel, setOrgNumberLabelState] = useState(companyWorkshop.orgNumberLabel ?? '')
  const savedOrgNumberLabel = useRef((companyWorkshop.orgNumberLabel ?? '').trim())
  const setOrgNumberLabel = useCallback(
    (next: string) => {
      setOrgNumberLabelState(next)
      setDirty((prev) => ({ ...prev, [docType]: true }))
    },
    [docType]
  )
  const workshop = useMemo(
    () => ({
      ...companyWorkshop,
      logoUrl: template.logoUrl || companyWorkshop.logoUrl || '',
      orgNumberLabel,
    }),
    [companyWorkshop, template.logoUrl, orgNumberLabel]
  )

  /**
   * The labels the printed sheet uses, resolved from the same `pdf.json` the
   * print path reads. Without this the preview named its columns and panels in
   * English while the document it stands for printed in the reader's language.
   * Quote wording wins over the invoice's where the two differ.
   */
  const printLabels = useMemo<PrintLabels>(() => {
    const pdf = messages.pdf ?? {}
    if (docType === 'certificate') return certificateLabels(pdf)
    if (docType === 'work_order') {
      return withOrgNumberLabel(workOrderLabels(pdf), workshop.orgNumberLabel)
    }
    return withOrgNumberLabel(invoiceLabels(pdf, docType), workshop.orgNumberLabel)
  }, [messages, docType, workshop.orgNumberLabel])
  const L = useCallback(
    (key: string, fallback: string) => printLabels[key] || fallback,
    [printLabels]
  )
  /** A section's name, or its id spaced out when nothing has named it. */
  const sectionName = useCallback(
    (id: string) => (tSection.has(id) ? tSection(id) : id.replace(/_/g, ' ')),
    [tSection]
  )

  const setLayout = useCallback(
    (next: InvoiceLayoutConfig) => {
      setLayouts((prev) => ({ ...prev, [docType]: next }))
      setDirty((prev) => ({ ...prev, [docType]: true }))
    },
    [docType]
  )

  const setTemplate = useCallback(
    (patch: Partial<DesignerTemplate>) => {
      setTemplates((prev) => ({ ...prev, [docType]: { ...prev[docType], ...patch } }))
      setDirty((prev) => ({ ...prev, [docType]: true }))
    },
    [docType]
  )

  // The Telegram block draws a real code: the workshop's own bot when one is
  // connected, a stand-in otherwise, marked as such. Without it the block
  // drew nothing at all and looked broken the moment it was switched on.
  // Encoded in the browser, only while the block is on the sheet.
  const telegramOn = layout.sections.some((s) => s.id === 'telegram_qr' && s.visible)
  const [telegramQrDataUri, setTelegramQrDataUri] = useState<string>()
  useEffect(() => {
    if (!telegramOn) return
    let cancelled = false
    const link = telegramBotLink || 'https://t.me/torqvoice'
    import('qrcode').then((QRCode) =>
      QRCode.toDataURL(link, { width: 200, margin: 1 }).then((uri) => {
        if (!cancelled) setTelegramQrDataUri(uri)
      })
    )
    return () => {
      cancelled = true
    }
  }, [telegramOn, telegramBotLink])

  /** What a workshop's own sheet says, with the sample standing in for a job. */
  const sampleFormat = useSampleFormat()
  const sampleData: DocumentData = useMemo(
    () => ({
      ...buildSampleData(
        {
          ...workshop,
          typeKeyEnabled,
          customerReferenceEnabled,
          fleetNumberEnabled,
          meterTypes,
          equipmentTypes,
        },
        customFields,
        t,
        printLabels,
        docType,
        sampleFormat
      ),
      telegramQr:
        telegramOn && telegramQrDataUri
          ? { dataUri: telegramQrDataUri, label: L('telegramConnect', 'Chat with us on Telegram') }
          : undefined,
    }),
    [
      workshop,
      typeKeyEnabled,
      customerReferenceEnabled,
      fleetNumberEnabled,
      meterTypes,
      equipmentTypes,
      customFields,
      t,
      printLabels,
      docType,
      sampleFormat,
      telegramOn,
      telegramQrDataUri,
      L,
    ]
  )

  /**
   * The real document for a layout and a look, or nothing while the sample
   * stands in. Worked out again for every layout, because what there is to
   * say depends on it: the totals beside a combined table, an inspection's
   * results.
   */
  const realDocument = useCallback(
    (forLayout: InvoiceLayoutConfig, forTemplate: DesignerTemplate) =>
      showing
        ? recordDocument(showing.content, forLayout, forTemplate, {
            logoUrl: forTemplate.logoUrl || companyWorkshop.logoUrl,
            orgNumberLabel,
          })
        : null,
    [showing, companyWorkshop.logoUrl, orgNumberLabel]
  )

  const { layout: sheetLayout, data } = useMemo(
    () => realDocument(layout, template) ?? { layout, data: sampleData },
    [realDocument, layout, template, sampleData]
  )

  const spec = useMemo(
    () => buildDocumentSpec(sheetLayout, themeOf(template, layout), data),
    [sheetLayout, layout, template, data]
  )

  /** A template is the whole look, not only which sections are on. */
  const applyPreset = useCallback(
    (preset: (typeof layoutPresets)[number]) => {
      setLayout(buildLayoutFromPreset(preset))
      setTemplate(presetTemplatePatch(preset))
      setActiveDesigns((prev) => ({ ...prev, [docType]: `preset:${preset.id}` }))
      // The sheet is no longer the design that name belonged to; keeping it
      // would let Save quietly overwrite that design with this template.
      setDesignName('')
      setView('designer')
    },
    [docType, setLayout, setTemplate]
  )

  /** Bring a saved design back, onto whichever document is being edited. */
  const applyDesign = useCallback(
    (design: SavedDesign) => {
      // Merged, not taken as written: a design saved a year ago predates every
      // section and field added since, and loading it verbatim would hide them
      // with no way to switch them back on.
      setLayout(mergeWithDefaults(JSON.parse(JSON.stringify(design.layout)) as InvoiceLayoutConfig))
      setTemplates((prev) => ({ ...prev, [docType]: { ...design.template } }))
      // Its name becomes the working name, so the next save updates it.
      setDesignName(design.name)
      setActiveDesigns((prev) => ({ ...prev, [docType]: `design:${design.id}` }))
      setSelected(null)
      setDirty((prev) => ({ ...prev, [docType]: true }))
      setView('designer')
    },
    [docType, setLayout]
  )

  /** What a saved design would produce, for its card in the gallery. */
  const specForDesign = useCallback(
    (design: SavedDesign) => {
      // Merged the way applying it merges, so the card is the sheet the click
      // produces rather than the one the design was saved against.
      const layout = mergeWithDefaults(
        JSON.parse(JSON.stringify(design.layout)) as InvoiceLayoutConfig
      )
      const real = realDocument(layout, design.template)
      return buildDocumentSpec(
        real?.layout ?? layout,
        themeOf(design.template, layout),
        real?.data ?? sampleData
      )
    },
    [realDocument, sampleData]
  )

  /**
   * Take one saved design out of the gallery, after asking. The sheet on the
   * canvas keeps whatever it shows; only the saved copy goes, and nothing can
   * claim to be "in use" or quietly save over the dead name afterwards.
   */
  const deleteDesign = useCallback(
    async (design: SavedDesign) => {
      // What the delete costs, so the dialog can say it: drafts and
      // customers pointing at this design go back to the default. Issued
      // invoices keep what they were issued with and are not mentioned.
      const usage = await getDocumentDesignUsage(design.id)
      const drafts = usage.success && usage.data ? usage.data.drafts : 0
      const customers = usage.success && usage.data ? usage.data.customers : 0
      const consequences = [
        drafts > 0 ? t('deleteDesignDrafts', { count: drafts }) : '',
        customers > 0 ? t('deleteDesignCustomers', { count: customers }) : '',
      ]
        .filter(Boolean)
        .join(' ')
      const ok = await confirm({
        title: t('deleteDesignTitle'),
        description: [t('deleteDesignBody', { name: design.name }), consequences]
          .filter(Boolean)
          .join(' '),
        confirmLabel: t('delete'),
        icon: Trash2,
        destructive: true,
      })
      if (!ok) return false
      const result = await deleteDocumentDesign(design.id)
      if (!result.success) {
        toast.error(t('couldNotSaveDesigns'))
        return false
      }
      setSavedDesigns((prev) => prev.filter((d) => d.id !== design.id))
      setActiveDesigns((prev) => ({
        invoice: prev.invoice === `design:${design.id}` ? '' : prev.invoice,
        quote: prev.quote === `design:${design.id}` ? '' : prev.quote,
        certificate: prev.certificate === `design:${design.id}` ? '' : prev.certificate,
        work_order: prev.work_order === `design:${design.id}` ? '' : prev.work_order,
      }))
      if (designName.trim().toLowerCase() === design.name.trim().toLowerCase()) {
        setDesignName('')
      }
      if (recordDesign?.id === design.id) {
        setRecordDesign(null)
        setRecordDesignLost(true)
      }
      return true
    },
    [confirm, t, designName, recordDesign]
  )

  /** The saved design this document is based on, when it is based on one. */
  const currentDesign = useMemo(() => {
    const active = activeDesigns[docType] ?? ''
    return active.startsWith('design:')
      ? savedDesigns.find((d) => d.id === active.slice('design:'.length))
      : undefined
  }, [activeDesigns, docType, savedDesigns])

  /** What a template would produce, for its card in the gallery. */
  const specFor = useCallback(
    (preset: (typeof layoutPresets)[number]) =>
      specForPreset(
        preset,
        realDocument(buildLayoutFromPreset(preset), {
          ...template,
          ...presetTemplatePatch(preset),
        })?.data ?? sampleData
      ),
    [realDocument, template, sampleData]
  )

  // A drop that references a section drawn while hidden (the borrowed
  // title) makes it real first, at the position it is drawn in.
  const materialize = materializeHiddenSection

  /**
   * Dropped back into the flow, before the named section (or last, on null):
   * it takes its place among the others and everything below it moves down,
   * which is what putting something back is supposed to do. It arrives full
   * width; joining a column is its own gesture.
   */
  const insertBefore = useCallback(
    (id: string, beforeId: string | null) => {
      const base = materialize(layout, beforeId)
      const anchors = { ...(base.anchors ?? {}) }
      delete anchors[id]

      const ordered = [...base.sections].sort((a, b) => a.order - b.order)
      const moved = ordered.find((s) => s.id === id)
      if (!moved) return
      const without = ordered.filter((s) => s.id !== id)
      const at = beforeId ? without.findIndex((s) => s.id === beforeId) : without.length
      // Dropping a section into the flow is asking to see it there, so a
      // hidden one (the borrowed title) becomes visible where it lands.
      without.splice(at === -1 ? without.length : at, 0, {
        ...moved,
        column: undefined,
        visible: true,
      })

      setLayout({
        ...base,
        anchors: Object.keys(anchors).length ? anchors : undefined,
        sections: without.map((s, i) => ({ ...s, order: i })),
      })
    },
    [layout, setLayout]
  )

  /**
   * Dropped into a column: the dragged section takes the given side and lands
   * before the named lane neighbour, or after the whole row when none. A
   * section it joins that had not chosen a side takes the other one, so a
   * full-width block turns into the other half of the pair.
   */
  const pairWith = useCallback(
    (id: string, side: 'left' | 'right', beforeId: string | null, afterId: string) => {
      if (id === afterId || id === beforeId) return
      const reference = beforeId ?? afterId
      const base = materialize(layout, reference)
      const anchors = { ...(base.anchors ?? {}) }
      delete anchors[id]

      const ordered = [...base.sections].sort((a, b) => a.order - b.order)
      const moved = ordered.find((s) => s.id === id)
      if (!moved || !ordered.some((s) => s.id === reference)) return
      const without = ordered.filter((s) => s.id !== id)
      const at = without.findIndex((s) => s.id === reference)
      without.splice(beforeId ? at : at + 1, 0, { ...moved, column: side, visible: true })

      setLayout({
        ...base,
        anchors: Object.keys(anchors).length ? anchors : undefined,
        sections: without.map((s, i) => ({
          ...s,
          order: i,
          column: s.id === reference && !s.column ? (side === 'left' ? 'right' : 'left') : s.column,
        })),
      })
    },
    [layout, setLayout]
  )

  /** Where a dragged block came to rest, or nothing to put it back in the flow. */
  const setAnchor = useCallback(
    (id: string, anchor: InvoiceAnchor | undefined) => {
      const anchors = { ...(layout.anchors ?? {}) }
      if (anchor) anchors[id] = anchor
      else delete anchors[id]
      // Placing a section by hand is asking to see it: the borrowed title is
      // drawn while its section is hidden, and anchoring it must not leave it
      // a ghost the generator glues back under the header.
      const hidden = anchor && layout.sections.some((s) => s.id === id && !s.visible)
      setLayout({
        ...layout,
        sections: hidden
          ? layout.sections.map((s) => (s.id === id ? { ...s, visible: true } : s))
          : layout.sections,
        anchors: Object.keys(anchors).length ? anchors : undefined,
      })
    },
    [layout, setLayout]
  )

  const patchSection = useCallback(
    (id: string, patch: Partial<InvoiceSection>) => {
      let sections = layout.sections.map((s) => (s.id === id ? { ...s, ...patch } : s))
      // The numbered items list REPLACES the separate parts and labor tables;
      // it never joins them. Toggling either arrangement on turns the other
      // off, and turning the list off brings the pair back, so the sheet
      // always says what the job cost and never says it twice.
      if (patch.visible !== undefined) {
        if (id === 'items_table') {
          sections = sections.map((s) =>
            s.id === 'parts_table' || s.id === 'labor_table' ? { ...s, visible: !patch.visible } : s
          )
        } else if ((id === 'parts_table' || id === 'labor_table') && patch.visible) {
          sections = sections.map((s) => (s.id === 'items_table' ? { ...s, visible: false } : s))
        }
      }
      setLayout({ ...layout, sections })
    },
    [layout, setLayout]
  )

  /** Back into the flow, in the column asked for. */
  const placeInFlow = useCallback(
    (id: string, column: 'left' | 'right' | undefined) => {
      const anchors = { ...(layout.anchors ?? {}) }
      delete anchors[id]
      setLayout({
        ...layout,
        anchors: Object.keys(anchors).length ? anchors : undefined,
        sections: layout.sections.map((s) => (s.id === id ? { ...s, column } : s)),
      })
    },
    [layout, setLayout]
  )

  const patchSectionStyle = useCallback(
    (id: string, style: InvoiceSectionStyle | undefined) => patchSection(id, { style }),
    [patchSection]
  )

  const patchDocument = useCallback(
    (patch: InvoiceDocumentStyle) => {
      const next = { ...(layout.document ?? {}), ...patch }
      const kept = Object.fromEntries(
        Object.entries(next).filter(([, v]) => v !== undefined && v !== '')
      )
      setLayout({ ...layout, document: Object.keys(kept).length ? kept : undefined })
    },
    [layout, setLayout]
  )

  /** Move one section to another's position, renumbering the whole order. */
  const moveSection = useCallback(
    (draggedId: string, overId: string) => {
      const ordered = [...layout.sections].sort((a, b) => a.order - b.order)
      const from = ordered.findIndex((s) => s.id === draggedId)
      const to = ordered.findIndex((s) => s.id === overId)
      if (from === -1 || to === -1) return
      const [moved] = ordered.splice(from, 1)
      ordered.splice(to, 0, moved)
      setLayout({ ...layout, sections: ordered.map((s, i) => ({ ...s, order: i })) })
    },
    [layout, setLayout]
  )

  /** What Save would write for the sheet being looked at. */
  const saveTarget = saveTargetOf({
    ownDesignId: showing ? (recordDesign?.id ?? null) : null,
    active: activeDesigns[docType] ?? '',
    defaultActive: defaultDesigns[docType] ?? '',
  })

  /**
   * Leave the way the designer was entered, asking first when there is unsaved work.
   *
   * A design is only on the sheet until Save writes it, and this tab was
   * opened fresh from settings, so walking away is the one click that can
   * throw away an afternoon with nothing to undo it.
   */
  const leave = async () => {
    if (Object.values(dirty).some(Boolean)) {
      const go = await confirm({
        title: t('leaveTitle'),
        description: t('leaveBody'),
        confirmLabel: t('leaveConfirm'),
        cancelLabel: t('leaveCancel'),
        icon: PenLine,
        defaultFocus: 'cancel',
      })
      if (!go) return
    }
    if (record?.backPath) {
      // A whole page load, because a share page is in the customer's language
      // and this page's words must not follow it there.
      leaving.current = true
      window.location.assign(record.backPath)
      return
    }
    router.push('/settings/templates')
  }
  const backLabel = record?.backPath ? t(`record.back.${record.type}`) : t('backToSettings')

  /**
   * A locked invoice keeps the look it went out with, so saving the design it
   * follows changes everything but this invoice. Asked only of someone who
   * may change it, and the invoice's own way of choosing its design is handed
   * back as it was.
   */
  const offerUpdate = async (locked: DesignerRecord, ownName: string | null) => {
    if (!locked.update) return
    const go = await confirm({
      title: t('record.updateTitle'),
      description: ownName
        ? t('record.updateBodyOwn', { name: ownName, number: locked.number })
        : t('record.updateBodyDefault', { number: locked.number }),
      consequences: [
        { text: t('record.updateOnlyLooks'), icon: FileText },
        { text: t('record.updateCustomerSees'), icon: Info },
        { text: t('record.updateNoWayBack'), icon: Lock, emphasis: true },
      ],
      confirmLabel: t('record.updateConfirm'),
      cancelLabel: t('record.updateCancel'),
      destructive: true,
    })
    if (!go) return
    try {
      const result = await reapplyDesignToInvoice(locked.id, locked.update.designId)
      if (result.success) toast.success(t('record.updated', { number: locked.number }))
      else toast.error(t('record.updateFailed'))
    } catch {
      toast.error(t('record.updateFailed'))
    }
  }

  const save = async (nameOverride?: string) => {
    // What is saved always lands in the gallery as the workshop's own design.
    // A sheet based on a template becomes a new named design, so the
    // templates themselves always stay what they came as; one already based
    // on a design updates that design in place, so its card keeps showing
    // what is actually in use.
    let active = activeDesigns[docType] ?? ''
    const activeId = active.startsWith('design:') ? active.slice('design:'.length) : null
    const existing = activeId ? savedDesigns.find((d) => d.id === activeId) : undefined

    // A new design needs its name before anything is written, so Save opens
    // the naming dialog instead of inventing one; the dialog calls back here.
    const name = existing ? existing.name : (nameOverride ?? '').trim()
    if (!existing && !name) {
      const presetId = active.startsWith('preset:') ? active.slice('preset:'.length) : null
      setDesignName(
        designName.trim() ||
          (presetId && tPreset.has(`${presetId}.name`)
            ? tPreset(`${presetId}.name`)
            : t('defaultDesignName', { doc: t(docType) }))
      )
      setNamingDesign(true)
      return
    }

    setSaving(true)
    let offer: (() => Promise<void>) | null = null
    try {
      const prefix = docType

      // The stamp that graduates this organization from the classic
      // pre-designer rendering to whatever this designer shows. The row needs
      // it as much as the settings copy below: a row saved without it printed
      // the classic header and title whenever an invoice picked the design by
      // name, while the same design as the workshop default printed correctly.
      const stamped = { ...layout, version: DESIGNER_LAYOUT_VERSION }

      // The row is the design: saved on the server under its name, which is
      // also what makes the same name update in place rather than fill the
      // gallery with near-copies.
      const savedResult = await saveDocumentDesign({
        id: existing?.id,
        documentType: docType,
        name,
        layout: JSON.parse(JSON.stringify(stamped)) as InvoiceLayoutConfig,
        template: { ...template },
      })
      if (!savedResult.success || !savedResult.data) {
        throw new Error(savedResult.success ? 'No design returned' : savedResult.error)
      }
      const saved = savedResult.data
      setSavedDesigns((prev) => [saved, ...prev.filter((d) => d.id !== saved.id)])
      if (!existing) {
        setDesignName(name)
        active = `design:${saved.id}`
        setActiveDesigns((prev) => ({ ...prev, [docType]: active }))
      }

      const own = saveTarget === 'own'
      if (own && saved.id !== existing?.id) {
        // Somebody deleted the design meanwhile, and the save kept it under a
        // new id: no document follows it.
        setActiveDesigns((prev) => ({ ...prev, [docType]: `design:${saved.id}` }))
        setRecordDesign(null)
        setRecordDesignLost(true)
      }
      // The document's own design is the row just saved and nothing else. The
      // number's caption is the one company fact edited here, written only
      // when it was changed.
      const writes = own
        ? orgNumberLabel.trim() === savedOrgNumberLabel.current
          ? []
          : [setSettings({ [SETTING_KEYS.ORG_NUMBER_LABEL]: orgNumberLabel.trim() })]
        : [
            docType === 'invoice'
              ? saveInvoiceLayoutConfig(stamped)
              : docType === 'quote'
                ? saveQuoteLayoutConfig(stamped)
                : docType === 'certificate'
                  ? saveCertificateLayoutConfig(stamped)
                  : saveWorkOrderLayoutConfig(stamped),
            setSettings({
              [`${prefix}.primaryColor`]: template.primaryColor,
              [`${prefix}.backgroundColor`]: template.backgroundColor,
              [`${prefix}.textColor`]: template.textColor,
              [`${prefix}.companyTextColor`]: template.companyTextColor,
              [`${prefix}.frameBorderColor`]: template.frameBorderColor,
              [`${prefix}.frameShadow`]: template.frameShadow,
              [`${prefix}.frameRadius`]: String(template.frameRadius),
              [`${prefix}.activeDesign`]: active,
              [`${prefix}.frameSide`]: template.frameSide,
              [`${prefix}.fontFamily`]: template.fontFamily,
              [`${prefix}.headerStyle`]: template.headerStyle,
              [`${prefix}.logoSize`]: String(template.logoSize),
              [`${prefix}.logo`]: template.logoUrl,
              [SETTING_KEYS.ORG_NUMBER_LABEL]: orgNumberLabel.trim(),
            }),
          ]
      const results = await Promise.all(writes)
      savedOrgNumberLabel.current = orgNumberLabel.trim()
      if (!own) setDefaultDesigns((prev) => ({ ...prev, [docType]: active }))
      setDirty((prev) => ({ ...prev, [docType]: false }))
      toast.success(t('saved'))
      // Only when the invoice follows what was saved, so saying yes really
      // gives it this look.
      const followed = showing && !recordDesignLost && (recordDesign?.id ?? saved.id) === saved.id
      if (showing?.update && followed && results.every((r) => r?.success !== false)) {
        offer = () => offerUpdate(showing, own ? name : null)
      }
    } catch {
      toast.error(t('couldNotSave'))
    }
    setSaving(false)
    await offer?.()
  }

  // The Equipment section only for a workshop that records equipment: for
  // anyone else it could never print a thing.
  const rail = useMemo(
    () =>
      [...layout.sections]
        .sort((a, b) => a.order - b.order)
        .filter((s) => s.id !== 'equipment' || equipmentTypes.length > 0),
    [layout.sections, equipmentTypes.length]
  )

  /**
   * What the search can find: read off the rail and the rules the inspector
   * lists a section's fields by, so it never has a list of its own to keep.
   */
  const searchIndex = useMemo(
    () =>
      buildDesignerSearchIndex({
        rail,
        documentType: layoutDocumentType(layout),
        customFields,
        gates: {
          typeKeyEnabled,
          customerReferenceEnabled,
          fleetNumberEnabled,
          metersDefined: meterTypes.length > 0,
        },
        framed: template.headerStyle === 'framed',
        sectionName,
        fieldName: (fieldId, sectionId) =>
          designerFieldName(tField, isMarine, customFields, fieldId, sectionId),
        stylingName: (id) => t(stylingGroupTitleKey(id)),
        stylingContext: t('documentStyling'),
        customFieldContext: t('yourCustomFields'),
        // The extra words a thing is also found by, in the reader's language.
        aliases: (key) => (tAlias.has(key) ? tAlias(key) : undefined),
      }),
    [
      rail,
      layout,
      customFields,
      typeKeyEnabled,
      customerReferenceEnabled,
      fleetNumberEnabled,
      meterTypes.length,
      template.headerStyle,
      sectionName,
      tField,
      isMarine,
      t,
      tAlias,
    ]
  )

  /**
   * What a search led to, for the inspector to point out. It belongs to the
   * section and the document it was found on, and goes when either changes.
   */
  const [found, setFound] = useState<{
    sectionId: string | null
    docType: DocumentType
    target: string
    nonce: number
  } | null>(null)
  const foundCount = useRef(0)
  /** Takes the designer to a search result. It only shows the way: nothing is switched. */
  const chooseResult = useCallback(
    (entry: DesignerSearchEntry) => {
      const sectionId =
        entry.kind === 'customField' ? customFieldHome(rail, selected) : entry.sectionId
      foundCount.current += 1
      setSelected(sectionId)
      setFound({ sectionId, docType, target: entry.target, nonce: foundCount.current })
    },
    [rail, selected, docType]
  )
  useEffect(() => {
    if (found && (found.sectionId !== selected || found.docType !== docType)) setFound(null)
  }, [found, selected, docType])
  // The section's place on the page and in the list, brought into view. The
  // inspector does the same for the row, and takes the keyboard to it.
  useEffect(() => {
    if (!found?.sectionId) return
    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    document
      .querySelector(`[data-node-id="${found.sectionId}"]`)
      ?.scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' })
    const row = document.querySelector(`[data-testid="rail-${found.sectionId}"]`)
    row?.scrollIntoView({ block: 'nearest' })
    if (found.target === 'section') {
      row?.querySelector<HTMLElement>('button[aria-current]')?.focus({ preventScroll: true })
    }
  }, [found])

  useSaveShortcut(
    () => {
      if (dirty[docType] && !saving) return save()
    },
    view !== 'gallery' && !namingDesign
  )

  if (view === 'gallery') {
    // A bounded height, not a minimum: the tool sits in a fixed, non-scrolling
    // frame, so a gallery that grows past the viewport has to scroll inside
    // itself. With min-h-screen it simply grew and the frame clipped it,
    // putting the last row of designs and the way back out of reach.
    return (
      <div className="flex h-full flex-col items-center overflow-y-auto px-8 py-14">
        <div className="w-full max-w-[1060px]">
          {/* The way out and the way on, both above the cards. Leaving should
              never need a scroll, and carrying on with the layout somebody
              already has is the commonest reason to open this page: below a
              screen of templates it was the hardest thing here to reach,
              while replacing that layout filled the view. */}
          <div className="mb-7 flex items-center justify-between gap-4">
            <button
              type="button"
              onClick={() => (record?.backPath ? void leave() : router.push('/settings/templates'))}
              className="text-sm text-[#71767e] hover:text-[#1a1d21]"
            >
              ◂ {backLabel}
            </button>
            {/* Outlined rather than filled: it must be easy to find without
                shouting over the templates somebody may have come to browse. */}
            <button
              type="button"
              onClick={() => setView('designer')}
              className="rounded-[7px] border border-[#c9ccd1] bg-white px-3 py-1.5 text-sm font-medium text-[#2563eb] hover:border-[#2563eb]"
            >
              {t('continueCurrent')} →
            </button>
          </div>

          <div className="text-[13px] font-semibold uppercase tracking-[0.08em] text-[#2563eb]">
            {t('eyebrow')}
          </div>
          <h1 className="mb-1.5 mt-2 text-[30px] tracking-tight">{t('galleryTitle')}</h1>
          <p className="mb-8 text-[15px] text-[#5b6068]">{t('galleryHint')}</p>

          {galleryDesigns.length > 0 && (
            <>
              <h2 className="mb-3 text-[15px] font-semibold">{t('yourDesigns')}</h2>
              <div className="mb-8 grid gap-[18px] [grid-template-columns:repeat(auto-fill,minmax(230px,1fr))]">
                {galleryDesigns.map((design) => {
                  const active = activeDesigns[docType] === `design:${design.id}`
                  return (
                    <div
                      key={design.id}
                      className="group relative rounded-[10px] border bg-white p-3.5 text-left transition-shadow hover:-translate-y-0.5 hover:shadow-[0_8px_24px_rgba(26,29,33,0.12)]"
                      style={{ borderColor: active ? '#2563eb' : '#e3e5e9' }}
                    >
                      {active && (
                        <span className="absolute left-2 top-2 z-10 rounded-full bg-[#2563eb] px-2 py-0.5 text-[10.5px] font-semibold text-white shadow">
                          {t('inUse')}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => applyDesign(design)}
                        className="block w-full text-left"
                      >
                        <SpecThumbnail spec={specForDesign(design)} />
                        <div className="mt-2.5 truncate text-sm font-semibold">{design.name}</div>
                        <div className="text-xs leading-snug text-[#71767e]">
                          {t('savedOn', { date: formatDate(design.savedAt) })}
                          {design.autoRule && ` · ${t(`autoRule.${design.autoRule}`)}`}
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => void deleteDesign(design)}
                        title={t('deleteDesign')}
                        className="absolute right-2 top-2 z-10 flex h-7 w-7 items-center justify-center rounded-full border border-[#fca5a5] bg-white text-[#dc2626] shadow hover:bg-[#dc2626] hover:text-white"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  )
                })}
              </div>
              <h2 className="mb-3 text-[15px] font-semibold">{t('templates')}</h2>
            </>
          )}

          <div className="grid gap-[18px] [grid-template-columns:repeat(auto-fill,minmax(230px,1fr))]">
            {presetsFor(docType).map((preset) => {
              const active = activeDesigns[docType] === `preset:${preset.id}`
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyPreset(preset)}
                  className="relative rounded-[10px] border bg-white p-3.5 text-left transition-shadow hover:-translate-y-0.5 hover:shadow-[0_8px_24px_rgba(26,29,33,0.12)]"
                  style={{ borderColor: active ? '#2563eb' : '#e3e5e9' }}
                >
                  {active && (
                    <span className="absolute left-2 top-2 z-10 rounded-full bg-[#2563eb] px-2 py-0.5 text-[10.5px] font-semibold text-white shadow">
                      {t('inUse')}
                    </span>
                  )}
                  <SpecThumbnail spec={specFor(preset)} />
                  <div className="mt-2.5 text-sm font-semibold">
                    {tPreset.has(`${preset.id}.name`) ? tPreset(`${preset.id}.name`) : preset.id}
                  </div>
                  <div className="text-xs leading-snug text-[#71767e]">
                    {/* The template's own words, as the Templates settings page
                        describes it. Its header style's line was shared by two
                        templates each, so different sheets read the same. */}
                    {tPreset.has(`${preset.id}.description`)
                      ? tPreset(`${preset.id}.description`)
                      : t(`headerStyle.${preset.template.headerStyle}.desc`)}
                  </div>
                </button>
              )
            })}
          </div>
        </div>
      </div>
    )
  }

  /** The keyboard's reorder: one step up or down the rail from where the section is. */
  const stepSection = (index: number, direction: -1 | 1) => {
    const over = rail[index + direction]
    if (over) moveSection(rail[index].id, over.id)
  }
  /** Sections that actually drew something with the sample data. */
  const renderedIds = new Set(spec.blocks.map((b) => b.id))

  return (
    <div className="flex h-screen flex-col overflow-hidden">
      <div className="flex h-[52px] flex-none items-center gap-4 border-b border-[#e3e5e9] bg-white px-3.5">
        <button
          type="button"
          onClick={() => setView('gallery')}
          className="rounded-[7px] border border-[#e3e5e9] px-3 py-1.5 text-[13px] font-medium hover:bg-[#f4f5f7]"
        >
          ◂ {t('templates')}
        </button>

        <div className="flex gap-0.5 rounded-lg bg-[#f0f1f4] p-[3px]">
          {(['invoice', 'quote', 'work_order', 'certificate'] as DocumentType[]).map((type) => (
            <button
              key={type}
              type="button"
              onClick={() => {
                setDocType(type)
                setSelected(null)
              }}
              className="rounded-md px-3.5 py-1 text-[13px]"
              style={{
                background: docType === type ? '#fff' : 'transparent',
                fontWeight: docType === type ? 600 : 400,
                boxShadow: docType === type ? '0 1px 2px rgba(26,29,33,0.08)' : undefined,
              }}
            >
              {t(type)}
            </button>
          ))}
        </div>

        {docType === 'quote' && (
          <button
            type="button"
            onClick={() => {
              // The quote takes the invoice's whole design: arrangement,
              // placements and look, so nobody designs the same sheet twice.
              setLayouts((prev) => ({
                ...prev,
                quote: JSON.parse(JSON.stringify(prev.invoice)) as InvoiceLayoutConfig,
              }))
              setTemplates((prev) => ({ ...prev, quote: { ...prev.invoice } }))
              setSelected(null)
              setDirty((prev) => ({ ...prev, quote: true }))
              toast.success(t('copiedToQuote'))
            }}
            className="rounded-[7px] border border-[#e3e5e9] px-3 py-1.5 text-[13px] font-medium hover:bg-[#f4f5f7]"
          >
            ⧉ {t('useInvoiceDesign')}
          </button>
        )}

        <div className="flex-1" />

        <button
          type="button"
          onClick={() => setRulers(!rulers)}
          className="rounded-[7px] border border-[#e3e5e9] px-2.5 py-1.5 text-[13px]"
          style={{ background: rulers ? '#eef2ff' : '#fff', color: rulers ? '#2563eb' : undefined }}
        >
          ⊞ {t('rulers')}
        </button>

        <div className="flex items-center overflow-hidden rounded-[7px] border border-[#e3e5e9]">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.5, z - 0.1))}
            className="px-2.5 py-1.5 hover:bg-[#f4f5f7]"
          >
            −
          </button>
          <div className="w-12 border-x border-[#eceef1] py-1.5 text-center text-[12.5px] text-[#5b6068]">
            {Math.round(zoom * 100)}%
          </div>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(1.6, z + 0.1))}
            className="px-2.5 py-1.5 hover:bg-[#f4f5f7]"
          >
            +
          </button>
        </div>

        {/* The way back out. The designer opens in its own tab, so there is no
            history to go back through, and the browser's own button would
            land somewhere else entirely. */}
        <button
          type="button"
          onClick={leave}
          className="rounded-[7px] border border-[#e3e5e9] px-3 py-1.5 text-[13px] font-medium hover:bg-[#f4f5f7]"
        >
          ◂ {backLabel}
        </button>

        {/* The tool is large enough that the manual is worth one click from
            inside it, rather than being something to go and look for. */}
        <DocsLink href="/docs/configuration/invoice-designer" variant="header" />

        {/* Only a design of the workshop's own can be deleted; the built-in
            templates are fixed starting points and always stay. */}
        {currentDesign && (
          <button
            type="button"
            onClick={async () => {
              // The sheet on the canvas was that design; with it gone, the
              // gallery is the natural place to land and pick the next one.
              if (await deleteDesign(currentDesign)) {
                setSelected(null)
                setDirty((prev) => ({ ...prev, [docType]: false }))
                setView('gallery')
              }
            }}
            title={t('deleteDesign')}
            className="flex items-center gap-1.5 rounded-[7px] border border-[#e3e5e9] px-3 py-1.5 text-[13px] font-medium text-[#dc2626] hover:border-[#fca5a5] hover:bg-[#fef2f2]"
          >
            <Trash2 size={13} /> {t('delete')}
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            // Back to what this sheet is based on: the template as it came,
            // the design as it was last saved. Only a sheet based on nothing
            // falls back to the default arrangement — resetting "Detailed" to
            // the generic default just moved things nobody had touched.
            const active = activeDesigns[docType] ?? ''
            const basisPreset = active.startsWith('preset:')
              ? presetsFor(docType).find((p) => p.id === active.slice('preset:'.length))
              : undefined
            const basisDesign = active.startsWith('design:')
              ? savedDesigns.find((d) => d.id === active.slice('design:'.length))
              : undefined
            if (basisDesign) applyDesign(basisDesign)
            else if (basisPreset) applyPreset(basisPreset)
            else setLayout(getDefaultInvoiceLayout())
            setSelected(null)
          }}
          disabled={!dirty[docType]}
          className="rounded-[7px] border border-[#e3e5e9] px-3 py-1.5 text-[13px] font-medium hover:bg-[#f4f5f7] disabled:opacity-50"
        >
          {t('discardChanges')}
        </button>

        <button
          type="button"
          onClick={() => void save()}
          disabled={saving || !dirty[docType]}
          className="rounded-[7px] bg-[#2563eb] px-4 py-[7px] text-[13px] font-semibold text-white hover:bg-[#1d4ed8] disabled:opacity-50"
        >
          {saving ? t('saving') : dirty[docType] ? `♡ ${t('saveDesign')}` : t('saved')}
        </button>
      </div>

      {showing && (
        <DesignerRecordBar
          record={showing}
          target={saveTarget}
          basis={currentDesign ?? null}
          ownDesign={
            recordDesign && defaultDesigns[docType] !== `design:${recordDesign.id}`
              ? recordDesign
              : null
          }
        />
      )}

      <div className="relative flex min-h-0 flex-1">
        <div className="flex w-[252px] flex-none flex-col border-r border-[#e3e5e9] bg-white">
          <DesignerSearch index={searchIndex} onChoose={chooseResult} />
          <div className="px-2 pt-1.5">
            {/* Colors, typeface and page setup used to hide behind clicking
                empty paper; this puts them one click away, always. */}
            <button
              type="button"
              onClick={() => setSelected(null)}
              aria-current={selected === null ? 'true' : undefined}
              className={`flex w-full items-center gap-2 rounded-[7px] py-2 pl-2 pr-2 text-left hover:bg-[#f4f5f7] ${RAIL_FOCUS}`}
              style={{ background: selected === null ? '#eef2ff' : undefined }}
            >
              <span className="text-[13px]">🎨</span>
              <span className="flex-1 text-[13.5px] font-medium">{t('documentStyling')}</span>
            </button>
          </div>
          <div className="px-3.5 pb-2.5 pt-3 text-[11.5px] font-semibold uppercase tracking-[0.07em] text-[#8a8f97]">
            {t('sections')}
          </div>
          <div className="flex flex-1 flex-col gap-[3px] overflow-y-auto px-2 pb-3.5">
            {rail.map((section, index) => (
              // The row is not itself a control: the name selects, the grip
              // moves, the eye shows or hides, each a button of its own. A
              // click anywhere else on the row still selects, for a mouse.
              <div
                key={section.id}
                data-testid={`rail-${section.id}`}
                draggable
                onDragStart={(e) => e.dataTransfer.setData('text/plain', section.id)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault()
                  const dragged = e.dataTransfer.getData('text/plain')
                  if (dragged && dragged !== section.id) moveSection(dragged, section.id)
                }}
                onClick={() => setSelected(section.id)}
                onKeyDown={(e) => {
                  // Alt with an arrow moves the section from anywhere in its row.
                  const direction = railArrow(e, true)
                  if (!direction) return
                  e.preventDefault()
                  stepSection(index, direction)
                }}
                className="flex cursor-pointer items-center gap-2 rounded-[7px] py-0.5 pl-1 pr-2 hover:bg-[#f4f5f7]"
                style={{ background: selected === section.id ? '#eef2ff' : undefined }}
              >
                <button
                  type="button"
                  aria-label={t('sectionDragHandleKeyboard', { section: sectionName(section.id) })}
                  title={t('sectionDragHandle')}
                  onKeyDown={(e) => {
                    // The grip needs no Alt: arrows are all it answers to.
                    const direction = railArrow(e, false)
                    if (!direction) return
                    e.preventDefault()
                    e.stopPropagation()
                    stepSection(index, direction)
                  }}
                  className={`cursor-grab rounded px-0.5 py-1 text-[13px] tracking-tighter text-[#b3b7bd] ${RAIL_FOCUS}`}
                >
                  ⠿
                </button>
                <button
                  type="button"
                  aria-current={selected === section.id ? 'true' : undefined}
                  onClick={() => setSelected(section.id)}
                  className={`min-w-0 flex-1 truncate rounded py-1.5 text-left text-[13.5px] ${RAIL_FOCUS}`}
                  // A hidden section is told by its greyed name and its crossed
                  // eye. The row is not faded as a whole: that took the eye,
                  // the one thing to click to bring it back, out of sight. The
                  // grey is dark enough to read on a selected or hovered row.
                  style={{ color: section.visible ? undefined : '#656a72' }}
                >
                  {sectionName(section.id)}
                </button>
                {section.column && (
                  <span
                    data-testid={`rail-column-${section.id}`}
                    className="rounded bg-[#eef2ff] px-1.5 py-0.5 text-[10.5px] font-semibold uppercase text-[#2563eb]"
                  >
                    {section.column[0]}
                  </span>
                )}
                {/* A visible section can still have nothing to print, like a
                    slogan the company details have not filled in: name the
                    state instead of leaving an eye that seems to do nothing. */}
                {section.visible && !renderedIds.has(section.id) && (
                  <span
                    className="rounded bg-[#f4f5f7] px-1.5 py-0.5 text-[10px] text-[#8a8f97]"
                    title={t('sectionEmptyHint')}
                  >
                    {t('sectionEmpty')}
                  </span>
                )}
                <button
                  type="button"
                  data-testid={`rail-eye-${section.id}`}
                  aria-pressed={section.visible}
                  onClick={(e) => {
                    e.stopPropagation()
                    patchSection(section.id, { visible: !section.visible })
                  }}
                  className={`rounded px-0.5 ${RAIL_FOCUS}`}
                  style={{ color: '#5b6068' }}
                  title={section.visible ? t('sectionShownHint') : t('sectionHiddenHint')}
                >
                  {section.visible ? <Eye size={14} /> : <EyeOff size={14} />}
                </button>
              </div>
            ))}
          </div>
          <div className="border-t border-[#eceef1] px-3.5 py-2.5 text-[11.5px] leading-relaxed text-[#8a8f97]">
            {t('railHint')}
          </div>
        </div>

        {selected && layout.anchors?.[selected] && (
          <button
            type="button"
            onClick={() => setAnchor(selected, undefined)}
            className="absolute bottom-4 left-1/2 z-10 -translate-x-1/2 rounded-md bg-[#1a1d21] px-3 py-1.5 text-xs font-medium text-white shadow-lg"
          >
            {t('returnToFlow', { section: sectionName(selected) })}
          </button>
        )}
        <SpecCanvas
          spec={spec}
          selected={selected}
          onSelect={setSelected}
          onAnchor={setAnchor}
          onInsert={insertBefore}
          onPair={pairWith}
          pairable={COLUMN_ELIGIBLE_SECTIONS}
          placeholderIds={placeholderIds}
          zoom={zoom}
          rulers={rulers}
        />

        <DesignerInspector
          layout={layout}
          template={template}
          customFields={customFields}
          selected={selected}
          onSelect={setSelected}
          onSection={patchSection}
          onPlaceInFlow={placeInFlow}
          onSectionStyle={patchSectionStyle}
          onDocument={patchDocument}
          onTemplate={setTemplate}
          logoUrl={workshop.logoUrl}
          ownLogo={!!template.logoUrl}
          sloganSet={!!companyWorkshop.slogan?.trim()}
          paymentTermsSet={!!companyWorkshop.paymentTerms?.trim()}
          documentTitleDefault={data.meta.title}
          equipmentTitleDefault={L('equipmentTitle', 'Equipment')}
          orgNumberLabel={orgNumberLabel}
          orgNumberLabelDefault={messages.pdf?.invoice?.orgNumberLabel ?? 'Org. Number'}
          onOrgNumberLabel={setOrgNumberLabel}
          telegramBotLink={telegramBotLink}
          signatureSet={Boolean(companyWorkshop.signatureUrl)}
          found={found}
          onLogo={(url) => setTemplate({ logoUrl: url })}
        />
      </div>

      <Dialog open={namingDesign} onOpenChange={setNamingDesign}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t('saveDialogTitle')}</DialogTitle>
            <DialogDescription>{t('saveDialogBody')}</DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (!designName.trim()) return
              setNamingDesign(false)
              void save(designName)
            }}
          >
            <Input
              value={designName}
              onChange={(e) => setDesignName(e.target.value)}
              placeholder={t('designNamePlaceholder')}
              maxLength={60}
              autoFocus
            />
            {savedDesigns.some(
              (d) => d.name.trim().toLowerCase() === designName.trim().toLowerCase()
            ) && <p className="mt-2 text-xs text-muted-foreground">{t('nameExists')}</p>}
            <DialogFooter className="mt-4">
              <Button type="button" variant="outline" onClick={() => setNamingDesign(false)}>
                {t('cancel')}
              </Button>
              <Button data-save-shortcut type="submit" disabled={!designName.trim()}>
                {savedDesigns.some(
                  (d) => d.name.trim().toLowerCase() === designName.trim().toLowerCase()
                )
                  ? t('updateDesign')
                  : t('saveDesign')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
