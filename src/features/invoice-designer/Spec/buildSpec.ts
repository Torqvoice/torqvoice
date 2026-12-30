import {
  equipmentScopeOf,
  FOOTER_SPECIAL_FIELD_IDS,
  footerColumnsOf,
  fieldShownUnasked,
  getBuiltinFieldsForSection,
  isCustomFieldId,
  layoutDocumentType,
  photoStyleOf,
  unmentionedShownFields,
  type InvoiceLayoutConfig,
  type InvoiceSection,
  type LayoutDocumentType,
} from '@/features/settings/Schema/invoiceLayoutSchema'
import { FRAMED } from '@/features/vehicles/Components/invoice-pdf/frame'
import type { Block, DocumentSpec, Node, Placement, TextStyle } from './documentSpec'
import { DEFAULT_LINE_HEIGHT, widthOf } from '../Pdf/measure'
import { BLOCK_GAP } from '../Render/layoutEngine'
import { fitColumns } from './fitColumns'
import type { CertificateData } from './certificateData'
import type { ConditionMapPrint } from '@/features/condition-map/Lib/print'
import {
  defectsBlock,
  inspectionPhotosBlock,
  resultBlock,
  resultsTableBlock,
  testDetailsBlock,
} from './certificateBlocks'
import { signatureBlock } from './signatureBlock'
import { conditionMapBlock } from './conditionMapBlock'
import type { EquipmentPrint } from '../Pdf/equipmentPrint'
import { fadedPhotoInks } from '../Lib/photoContrast'
import {
  DEFAULT_EQUIPMENT_COLUMNS,
  EQUIPMENT_COLUMNS,
  type EquipmentColumn,
} from '@/features/equipment/Lib/equipmentPrint'

/**
 * The single description of a document.
 *
 * Everything the renderers draw comes from here: which blocks exist, which
 * fields each one shows, where they sit and what they look like. The designer
 * feeds it sample data and draws it in HTML; the printed invoice feeds it the
 * job and draws it in react-pdf. One generator, so the sheet on screen and
 * the sheet on paper cannot disagree about what a section contains.
 */

/** One line in the totals box. The kind decides its emphasis and color. */
export interface TotalLine {
  label: string
  value: string
  /**
   * `payment` is money received, drawn as the positive amount it was;
   * `refund` is money handed back, the one line under the payments with a minus.
   */
  kind: 'line' | 'discount' | 'total' | 'payment' | 'refund' | 'due' | 'paid'
}

/** A label over a value in the payment panel. Gated ids follow the layout. */
export interface PaymentPair {
  /** A field id when the layout can toggle it, nothing when it always shows. */
  id?: string
  label: string
  value: string
}

/** One division of a grouped table: its heading and the sum of its lines. */
export interface LineGroup {
  key: string
  title: string
  /** The subtotal row's wording, e.g. "Brakes subtotal". */
  subtotalLabel: string
  subtotal: string
}

export interface DocumentData {
  /** Field id to the value it prints, covering every field a layout can show. */
  fields: Record<string, string>
  logoUrl?: string
  /** Translated strings. Every lookup falls back to English. */
  labels: Record<string, string>
  meta: {
    title: string
    number: string
    customerNumber?: string
    date: string
    due?: string
    /** The plate, for the strip's own cell of it. */
    plate?: string
  }
  items: {
    n: string
    qty: string
    unit: string
    desc: string
    sub?: string
    price: string
    total: string
    /** Lines the customer opted out of print struck through. */
    excluded?: boolean
    /** The key of the line's group in `lineGroups`, for a table grouping by category. */
    group?: string
  }[]
  parts: {
    ref: string
    desc: string
    qty: string
    price: string
    total: string
    excluded?: boolean
    group?: string
  }[]
  labor: { desc: string; qty: string; rate: string; total: string; excluded?: boolean }[]
  /**
   * The groups a table divides its lines into when its layout asks to group
   * by category, in print order: one per part category, one for parts without
   * a category and one for the labor lines, each with its subtotal already
   * worded. Absent or empty when no part line has a category, and a grouped
   * table prints flat.
   */
  lineGroups?: LineGroup[]
  findings: { severity: string; color: string; description: string; notes: string }[]
  totals: TotalLine[]
  notes: { html?: string }
  /** Names of the files riding along with the document, already worded. */
  attachedDocuments?: string[]
  warranty: {
    duration?: string
    expires?: string
    terms?: string
    /**
     * A sentence printed where the duration would be, when there is none to
     * print: "No workshop warranty is included", or a bare "Included".
     */
    statement?: string
  }
  payment: PaymentPair[]
  telegramQr?: { dataUri: string; label: string }
  /** The plan's watermark. Present means the sheet says who printed it. */
  branding?: { logoDataUri: string }
  portalUrl?: string
  sectionLabels: Record<string, string>
  /** What a certificate prints beyond the shared fields; absent on any other document. */
  certificate?: CertificateData
  /** What a work order prints beyond the shared fields; absent on any other document. */
  workOrder?: WorkOrderData
  /**
   * The vehicle's condition map: the drawing with its marks and the legend.
   * Absent when the sheet has no marks to show; see condition-map/Lib/print.ts.
   */
  conditionMap?: ConditionMapPrint
  /**
   * Who signs the sheet and when, already worded. Absent means the document
   * has no Signature section to fill, and the section draws nothing.
   */
  signature?: DocumentSignature
  /**
   * What is fitted to the vehicle, both lists worded as rows; the Equipment
   * section picks one and its columns. Absent when there is none to print.
   */
  equipment?: EquipmentPrint
  /**
   * The vehicle's photo, for a Vehicle section that prints it, as data URIs
   * prepared on the server for the design's style. Absent when the vehicle
   * has none or the design does not print it, and the block prints as if
   * the option were off.
   */
  vehiclePhoto?: VehiclePhotoPrint
}

/**
 * The vehicle's photo in the forms the Vehicle section draws it. The server
 * prepares only the one the design asks for; the designer's sample carries
 * both, so the canvas can preview either style.
 */
export interface VehiclePhotoPrint {
  /** Sharp, for beside the lines, with its width over its height. */
  beside?: { src: string; aspect: number }
  /** Washed out and blurred, for behind the block. */
  faded?: string
}

export interface DocumentSignature {
  /** The section's heading. */
  heading: string
  /** The signer's name, printed under the line when the layout asks for it. */
  name: string
  /** What the line is for: "Inspector", "Authorised signature". */
  nameCaption: string
  date: string
  dateCaption: string
  /** The signer's saved signature as a PNG or JPEG data URI. */
  image?: string
  /**
   * The customer's line: who signs it and what it is called. Absent means the
   * document has nobody on the other side of the counter, and the customer
   * line switch draws nothing.
   */
  customerName?: string
  customerCaption?: string
}

/**
 * The work order's own part of the sheet. Everything is already worded, the
 * way the rest of the document is, so the blocks only draw.
 */
export interface WorkOrderData {
  /** What the customer came in with, in the order they said it. */
  concerns: { description: string; detail?: string }[]
  /** The job's description, as paragraphs. */
  description?: { html?: string }
  /** The work to do, one box each; the detail is hours or a part count. */
  checklist: { label: string; detail?: string }[]
  /** A code that opens the job on a phone, with the line under it. */
  qr?: { dataUri: string; label: string }
}

export interface DocumentTheme {
  primary: string
  background: string
  text: string
  muted: string
  accent: string
  companyText: string
  fontFamily: string
  fontSize: number
  margin: number
  rowPadding: number
  stripes: boolean
  stripeColor: string
  headerStyle: string
  frameSide: 'left' | 'right'
  frameBorderColor?: string
  /** Drop shadow width in points; 0 is off. */
  frameShadow: number
  /** Rounding where the rail meets the band, in points. */
  frameRadius: number
  logoSize: number
  /**
   * Draw with the pre-designer defaults: the combined letterhead, tinted
   * column heads and dark headings the retired renderer printed. Set for
   * organizations that have never saved a layout in the designer, so a deploy
   * does not restyle their documents behind their back.
   */
  classic?: boolean
}

/**
 * The stored shadow choice as a width in points. The setting has always held
 * 'true'/'false'; the named widths joined them later, so all four read.
 */
export function frameShadowWidth(value?: boolean | string): number {
  if (value === false || value === 'false') return 0
  if (value === 'thin') return 2.4
  if (value === 'wide') return 9
  return 4.5
}

/** Blend two colors, for deriving a secondary tone from an ink. */
export function mixColors(from: string, to: string, amount: number) {
  const parse = (hex: string) => {
    const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex)
    return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : [17, 24, 39]
  }
  const a = parse(from)
  const b = parse(to)
  const at = (i: number) => Math.round(a[i] + (b[i] - a[i]) * amount)
  return `rgb(${at(0)}, ${at(1)}, ${at(2)})`
}

/** One section's resolved look: its own overrides over the document's. */
export function lookOf(section: InvoiceSection, theme: DocumentTheme) {
  const s = section.style
  const text = s?.textColor || theme.text
  return {
    text,
    muted: s?.textColor ? mixColors(text, theme.background, 0.42) : theme.muted,
    label: s?.labelColor || theme.accent,
    fill: s?.backgroundColor,
    border: s?.borderColor,
    /** Panel border and table rule thickness; unset keeps the hairline. */
    ruleWidth: s?.borderWidth,
    /** A border around the whole table, not only rules between rows. */
    outerBorder: s?.outerBorder === true,
    /** Room inside the section's panel; unset keeps each panel's default. */
    padding: s?.padding,
    /** Banding behind alternate rows; unset follows the sheet's setting. */
    stripes: s?.stripes,
    /** Rows and column headings set close together. */
    dense: s?.dense === true,
    fontSize: s?.fontSize,
    /**
     * Resolved against the sheet, not left blank when the section sets none.
     *
     * A node that carries the key at all overrides what it inherits, because
     * the PDF walker merges the two and an explicit `undefined` wins. Handing
     * back a bare `s?.fontFamily` therefore reset every line that mentioned a
     * font back to the default face, which is why a panel's values kept the
     * old typeface while its heading, which never mentions one, followed the
     * document.
     */
    fontFamily: s?.fontFamily ?? theme.fontFamily,
  }
}

/**
 * The fields a section shows, in the order it shows them. A section with no
 * list of its own shows all of them, which is what a layout written before the
 * choice existed means; all but the opt-in ones, which wait to be asked for,
 * and on a certificate the switch-gated ones (see SWITCH_GATED_FIELDS).
 */
export function sectionFields(
  section: InvoiceSection,
  documentType: LayoutDocumentType = 'invoice'
): string[] {
  if (!section.fields) {
    return getBuiltinFieldsForSection(section.id)
      .map((f) => f.id)
      .filter((id) => fieldShownUnasked(section.id, id, documentType))
  }
  return [
    ...section.fields.filter((f) => f.visible).map((f) => f.id),
    // A row that printed before it had a switch keeps printing until somebody
    // uses the switch, so adding one takes nothing off a saved layout; and a
    // row behind the workshop's own switch shows until a design says not.
    ...unmentionedShownFields(section.id, section.fields, documentType),
  ]
}

/**
 * The workshop-defined lines a section carries, already worded ("Label:
 * value") and non-empty. The bespoke builders (letterhead, footer, payment)
 * draw from fixed field ids, so without this a custom field assigned to them
 * would be silently invisible; the panels resolve every id and need no help.
 */
function customFieldEntries(
  section: InvoiceSection,
  data: DocumentData
): { id: string; value: string }[] {
  return sectionFields(section)
    .filter((id) => isCustomFieldId(id))
    .map((id) => ({ id, value: data.fields[id] }))
    .filter((entry) => Boolean(entry.value))
}

/** The section's explicit weight for a field, or nothing when never chosen. */
function explicitBold(section: InvoiceSection, id: string): boolean | undefined {
  return section.fields?.find((f) => f.id === id)?.bold
}

/**
 * Whether the section still emphasizes its own leads. The automatic bold
 * (a panel's first line, a footer column's head) stands until the workshop
 * chooses weights itself; one explicit choice anywhere in the section hands
 * the whole section over to the choices.
 */
function autoEmphasis(section: InvoiceSection): boolean {
  return !section.fields?.some((f) => f.bold !== undefined)
}

export const scale = (base: number, factor: number) =>
  Math.max(5, Math.round(base * factor * 10) / 10)

/** A translated string, or the English the sheet has always printed. */
export const label = (data: DocumentData, key: string, fallback: string) =>
  data.labels[key] || fallback

/**
 * The column heads every table wears. The default is the sheet's ink reversed
 * out; classic keeps the tinted primary band with darkened primary text the
 * old sheets printed. A fill the section sets itself wins in both.
 */
export function tableHead(look: ReturnType<typeof lookOf>, theme: DocumentTheme, size: number) {
  if (theme.classic && !look.fill) {
    return {
      background: mixColors(theme.background || '#ffffff', theme.primary, 0.1),
      color: mixColors(theme.primary, '#000000', 0.3),
      fontSize: scale(size, 0.78),
      bold: true,
    }
  }
  return {
    background: look.fill || look.text,
    color: look.fill ? look.label : theme.background || '#ffffff',
    fontSize: scale(size, 0.78),
    bold: true,
  }
}

/** The fill a boxed panel prints with when its section sets none. */
export const PANEL_FILL = '#f3f4f6'

/** A labelled panel: the customer, the vehicle, the service, the extras. */
export function panel(
  section: InvoiceSection,
  theme: DocumentTheme,
  data: DocumentData,
  fields: string[],
  /** Inks set by the block itself: the Vehicle block over a faded photo. */
  inks?: { muted?: string; label?: string },
  /** The width the block prints at, so a word too long for it can wrap. */
  width?: number
): Node | null {
  const look = { ...lookOf(section, theme), ...inks }
  const size = look.fontSize ?? theme.fontSize
  const boxed = section.boxed !== false
  const lines = fields
    // The photo is drawn by the Vehicle block itself, never as a line.
    .filter((id) => id !== VEHICLE_PHOTO_FIELD)
    .map((id) => ({ id, value: data.fields[id] }))
    .filter((f) => !!f.value)
  if (!lines.length) return null

  const heading: TextStyle = {
    color: look.label,
    fontSize: scale(size, 0.72),
    bold: true,
    uppercase: true,
    letterSpacing: 0.5,
  }

  // The vehicle's lines across one row, the way a strip under the addresses
  // names the car, its plate and its VIN at a glance.
  const oneLine = section.id === 'vehicle' && section.variant === ONE_LINE_VARIANT

  const room = width === undefined ? Infinity : width - 2 * (look.padding ?? 10)
  const breakWordsAt = (text: string, style: TextStyle) => {
    const printed = { ...style, fontFamily: style.fontFamily ?? theme.fontFamily }
    const tooWide = text.split(/\s+/).some((word) => widthOf(word, printed, size) > room)
    return tooWide ? { breakWordsAt: room } : {}
  }

  return {
    kind: 'stack',
    id: section.id,
    gap: 2,
    style: {
      background: look.fill || (boxed ? PANEL_FILL : undefined),
      borderColor:
        look.border || (look.ruleWidth !== undefined ? look.muted : boxed ? '#e3e5e9' : undefined),
      borderWidth: boxed || look.border ? (look.ruleWidth ?? 0.75) : 0,
      radius: boxed ? 3 : 0,
      // The room stays when the box goes: taking the panel off should strip
      // its chrome, not cram its lines against the neighbours.
      padding: look.padding ?? 10,
    },
    children: [
      ...(section.heading === false
        ? []
        : [
            {
              kind: 'text',
              text: data.sectionLabels[section.id] ?? section.id,
              style: heading,
            } as Node,
          ]),
      ...(oneLine
        ? [
            {
              kind: 'row',
              gap: 16,
              children: lines.map((line, i) => ({
                width: 'flex' as const,
                node: {
                  kind: 'text',
                  id: `${section.id}.${line.id}`,
                  text: line.value,
                  style: {
                    color: i === 0 ? look.text : look.muted,
                    bold: explicitBold(section, line.id) ?? (autoEmphasis(section) && i === 0),
                    fontSize: scale(size, 0.92),
                    fontFamily: look.fontFamily,
                  },
                } as Node,
              })),
            } as Node,
          ]
        : lines.map<Node>((line, i) => {
            // The first line leads the panel, set bold and a step larger, the way
            // the customer's name has always headed its card. A workshop-defined
            // field is a detail, not a heading, so it prints as a plain line even
            // when it happens to stand first. A weight the layout chooses for the
            // line wins over all of that.
            const lead =
              explicitBold(section, line.id) ??
              (autoEmphasis(section) && i === 0 && !isCustomFieldId(line.id))
            const style: TextStyle = {
              color: lead ? look.text : look.muted,
              bold: lead,
              fontSize: lead ? size : scale(size, 0.92),
              fontFamily: look.fontFamily,
            }
            return {
              kind: 'text',
              id: `${section.id}.${line.id}`,
              text: line.value,
              style,
              ...breakWordsAt(line.value, style),
            }
          })),
    ],
  }
}

/** The Vehicle section's look that sets its lines side by side in one row. */
export const ONE_LINE_VARIANT = 'line'

/** The Vehicle section's field that prints the vehicle's photo. */
export const VEHICLE_PHOTO_FIELD = 'vehicle_photo'

/** The beside photo never takes more than this share of its block's width. */
const PHOTO_WIDTH_SHARE = 0.32
/** Nor more than this, so it reads as a small picture of the vehicle. */
const PHOTO_MAX_WIDTH = 150
const PHOTO_MAX_HEIGHT = 110

/**
 * The Vehicle panel, with the vehicle's photo where the design prints one:
 * sharp beside the lines, or faded behind the whole block. A vehicle without
 * a photo, or a design without the option, prints the plain panel.
 */
function vehicleBlock(
  section: InvoiceSection,
  theme: DocumentTheme,
  data: DocumentData,
  blockWidth: number,
  documentType: LayoutDocumentType
): Node | null {
  const fields = sectionFields(section, documentType)
  const photo = data.vehiclePhoto
  if (fields.includes(VEHICLE_PHOTO_FIELD) && photoStyleOf(section) === 'faded' && photo?.faded) {
    // Over the photo every line prints in the title ink (and the label in its
    // own colour only while it still reads): the photo is toned for exactly
    // these inks (vehicleBlockTone), so all of them keep AA.
    const look = lookOf(section, theme)
    const fill = look.fill || (section.boxed !== false ? PANEL_FILL : theme.background)
    const inks = fadedPhotoInks(look.text, look.label, fill)
    const faded = panel(section, theme, data, fields, { muted: inks.muted, label: inks.label })
    if (!faded || faded.kind !== 'stack') return faded
    return { ...faded, style: { ...faded.style, backgroundImage: photo.faded } }
  }
  const base = panel(section, theme, data, fields)
  if (!base || base.kind !== 'stack' || !fields.includes(VEHICLE_PHOTO_FIELD)) return base
  if (photoStyleOf(section) === 'faded') return base
  const beside = photo?.beside
  if (!beside || !(beside.aspect > 0)) return base
  // The picture's box at its own proportions, inside a third of the block
  // (less the panel's own padding) and a modest height.
  const pad = typeof base.style?.padding === 'number' ? base.style.padding : 0
  let width = Math.min(PHOTO_MAX_WIDTH, Math.max(40, (blockWidth - pad * 2) * PHOTO_WIDTH_SHARE))
  let height = width / beside.aspect
  if (height > PHOTO_MAX_HEIGHT) {
    height = PHOTO_MAX_HEIGHT
    width = height * beside.aspect
  }
  width = Math.round(width * 10) / 10
  height = Math.round(height * 10) / 10
  return {
    ...base,
    children: [
      {
        kind: 'row',
        gap: 10,
        align: 'start',
        children: [
          { node: { kind: 'stack', gap: base.gap, children: base.children }, width: 'flex' },
          {
            node: {
              kind: 'image',
              id: `${section.id}.${VEHICLE_PHOTO_FIELD}`,
              src: beside.src,
              maxWidth: width,
              maxHeight: height,
              align: 'right',
            },
            width,
          },
        ],
      },
    ],
  }
}

/**
 * How the Torqvoice mark is set.
 *
 * Only free plans carry it, and it is the one thing on the sheet meant to be
 * noticed rather than blend in, so the wordmark runs a step above the body
 * text instead of sitting in fine print. Kept here because the framed band
 * measures itself against these numbers.
 */
const MARK = { icon: 16, word: 1.25, label: 0.85 }

/** Where the framed letterhead sits on the band, and the air left under it. */
const FRAMED_HEADER_TOP = 14
const FRAMED_HEADER_PAD = 14
/** The gap the framed sheet keeps between the band and the first flow row. */
const FRAMED_BAND_GAP = FRAMED.padTop - FRAMED.bandHeight

/**
 * How tall the band must be to actually hold its letterhead.
 *
 * The band is painted by the page chrome at a fixed height while the
 * letterhead anchored onto it grows with the logo, the strapline and the
 * Torqvoice mark. When the content outgrew the band, the overflow kept the
 * band's white ink and printed white on the white sheet: invisible, and only
 * on the plan that shows the mark at all. Sized here rather than in the four
 * renderers, so every one of them inherits the same answer.
 */
function framedBandHeight(
  section: InvoiceSection,
  theme: DocumentTheme,
  data: DocumentData
): number {
  const look = lookOf(section, theme)
  const size = look.fontSize ?? theme.fontSize
  const fields = sectionFields(section)
  const line = (fontSize: number) => fontSize * DEFAULT_LINE_HEIGHT

  let height = 0
  if (fields.includes('logo') && data.logoUrl) {
    height += 46 * (theme.logoSize / 100)
  } else if (fields.includes('company_name') && data.fields.company_name) {
    height += line(scale(size, 2.2))
  }

  const hasStrapline = [
    'company_address',
    'company_phone',
    'company_email',
    'company_org_number',
    'company_vat_number',
  ]
    .filter((id) => fields.includes(id))
    .some((id) => data.fields[id])
  if (hasStrapline) height += 6 + line(scale(size, 0.9))
  const customCount = customFieldEntries(section, data).length
  if (customCount) height += 6 + customCount * line(scale(size, 0.9))
  if (data.branding) height += 6 + Math.max(MARK.icon, line(scale(size, MARK.word)))

  return Math.max(FRAMED.bandHeight, Math.ceil(FRAMED_HEADER_TOP + height + FRAMED_HEADER_PAD))
}

/**
 * The letterhead as the retired PDF components drew it, for organizations
 * that have never saved a layout in the designer. The title, the number and
 * the dates live inside this header, exactly where they always printed, so
 * classic sheets never carry a separate document title block.
 */
function classicLetterhead(
  section: InvoiceSection,
  theme: DocumentTheme,
  data: DocumentData
): Node {
  const look = lookOf(section, theme)
  const fields = sectionFields(section)
  const ls = theme.logoSize / 100
  const compact = theme.headerStyle === 'compact'
  const modern = theme.headerStyle === 'modern'

  const dueLine = data.meta.due
    ? data.labels.due
      ? data.labels.due.replace('{date}', data.meta.due)
      : `Due: ${data.meta.due}`
    : ''

  // The company column, field by field in the section's order, each line the
  // size and ink the old sheets gave it.
  const bandInk = (soft: string) => (modern ? soft : look.muted)
  const companyLines = (align: 'left' | 'center'): Node[] =>
    fields
      .map((id): Node | null => {
        const value = data.fields[id]
        switch (id) {
          case 'logo':
            return data.logoUrl
              ? {
                  kind: 'image',
                  id: 'header.logo',
                  src: data.logoUrl,
                  maxWidth: (compact ? 40 : modern ? 50 : 150) * ls,
                  maxHeight: (compact ? 40 : modern ? 50 : 60) * ls,
                  align,
                }
              : null
          case 'company_name':
            return value
              ? {
                  kind: 'text',
                  id: 'header.company_name',
                  text: value,
                  style: {
                    color: theme.companyText,
                    fontSize: compact ? 16 : 22,
                    bold: true,
                    align,
                  },
                }
              : null
          case 'company_address':
            return value
              ? {
                  kind: 'text',
                  id: 'header.company_address',
                  text: value,
                  style: {
                    color: bandInk('rgba(255,255,255,0.8)'),
                    fontSize: compact ? 8 : 9,
                    align,
                  },
                }
              : null
          case 'company_phone':
          case 'company_email':
          case 'company_org_number':
          case 'company_vat_number':
            return value
              ? {
                  kind: 'text',
                  id: `header.${id}`,
                  text: value,
                  style: { color: bandInk('rgba(255,255,255,0.7)'), fontSize: 8, align },
                }
              : null
          default:
            // Workshop-defined fields print like the contact lines above.
            return isCustomFieldId(id) && value
              ? {
                  kind: 'text',
                  text: value,
                  style: {
                    color: bandInk('rgba(255,255,255,0.7)'),
                    fontSize: 8,
                    align,
                    bold: explicitBold(section, id) === true,
                  },
                }
              : null
        }
      })
      .filter(Boolean) as Node[]

  // Each letterhead put the mark somewhere different: standard under the
  // company block on the left, compact right-aligned below the rule, the
  // banner centred inside it. Sizes differed with them.
  const brandingRow = (
    justify: 'start' | 'center' | 'end',
    { soft, fontSize = 11, icon = 16 }: { soft?: string; fontSize?: number; icon?: number } = {}
  ): Node[] =>
    data.branding
      ? [
          {
            kind: 'row',
            id: 'header.branding',
            gap: 3,
            justify,
            align: 'center',
            children: [
              {
                node: {
                  kind: 'image',
                  src: data.branding.logoDataUri,
                  maxWidth: icon,
                  maxHeight: icon,
                },
              },
              {
                node: {
                  kind: 'text',
                  text: 'Torqvoice',
                  style: { color: soft ?? look.muted, fontSize, bold: true },
                },
              },
            ],
          },
        ]
      : []

  // The right column: the document's own identity, right where a customer's
  // eye has always found it.
  const metaColumn = (titleSize: number): Node => ({
    kind: 'stack',
    id: 'header.meta',
    gap: 3,
    children: [
      {
        kind: 'text',
        id: 'header.title',
        text: data.meta.title,
        style: { fontSize: titleSize, bold: true, color: look.text, align: 'right' },
      },
      ...[data.meta.number, data.meta.date, dueLine].filter(Boolean).map<Node>((line, i) => ({
        kind: 'text',
        id: `header.meta_${i}`,
        text: line,
        style: { fontSize: 9, color: look.muted, align: 'right' },
      })),
    ],
  })

  if (modern) {
    return {
      kind: 'stack',
      id: section.id,
      gap: 12,
      children: [
        {
          kind: 'stack',
          id: 'header.banner',
          gap: 3,
          style: { background: look.fill || theme.primary, padding: 20, radius: 4 },
          children: [
            ...companyLines('center'),
            ...brandingRow('center', { soft: 'rgba(255,255,255,0.7)' }),
          ],
        },
        {
          kind: 'row',
          id: 'header.title_row',
          justify: 'between',
          align: 'center',
          children: [
            {
              node: {
                kind: 'text',
                id: 'header.title',
                text: data.meta.title,
                style: { fontSize: 18, bold: true, color: look.text },
              },
            },
            {
              node: {
                kind: 'row',
                id: 'header.meta',
                gap: 16,
                children: [data.meta.number, data.meta.date, dueLine]
                  .filter(Boolean)
                  .map((line) => ({
                    node: {
                      kind: 'text',
                      text: line,
                      style: { fontSize: 9, color: look.muted },
                    } as Node,
                  })),
              },
            },
          ],
        },
      ],
    }
  }

  return {
    kind: 'stack',
    id: section.id,
    gap: 0,
    children: [
      {
        kind: 'row',
        id: 'header.columns',
        justify: 'between',
        children: [
          {
            node: {
              kind: 'stack',
              id: 'header.company',
              gap: 2,
              children: [
                ...companyLines('left'),
                // Standard sets the mark under the company block; compact
                // carries it below the rule instead, so it waits.
                ...(compact ? [] : brandingRow('start', { fontSize: 12, icon: 18 })),
              ],
            },
          },
          { node: metaColumn(compact ? 14 : 18) },
        ],
      },
      { kind: 'spacer', height: compact ? 10 : 15 },
      // The rule the old sheets closed the letterhead with: a hairline for
      // compact, a heavy primary stroke for standard.
      {
        kind: 'stack',
        id: 'header.rule',
        style: { background: compact ? look.border || '#e5e7eb' : theme.primary },
        children: [{ kind: 'spacer', height: compact ? 1 : 3 }],
      },
      ...(compact ? [{ kind: 'spacer', height: 6 } as Node, ...brandingRow('end')] : []),
    ],
  }
}

function letterhead(section: InvoiceSection, theme: DocumentTheme, data: DocumentData): Node {
  if (theme.classic) return classicLetterhead(section, theme, data)
  const look = lookOf(section, theme)
  const size = look.fontSize ?? theme.fontSize
  const fields = sectionFields(section)
  const framed = theme.headerStyle === 'framed'
  const modern = theme.headerStyle === 'modern'
  const compact = theme.headerStyle === 'compact'
  const banded = framed || modern
  // Compact reads like a form's letterhead: small mark on the left with a
  // rule beneath. Standard sets the mark large on the right. A side the
  // layout chooses itself wins over all of that.
  const align =
    section.style?.align ??
    (modern ? ('center' as const) : compact ? ('left' as const) : ('right' as const))

  const showLogo = fields.includes('logo') && !!data.logoUrl
  // The company name follows the section's own ink when the layout sets one,
  // then the template's company color: "the text is always white" was this
  // line ignoring both.
  const nameColor =
    section.style?.labelColor ||
    section.style?.textColor ||
    (banded ? theme.companyText : look.label)
  const logoMark: Node | null = showLogo
    ? {
        kind: 'image',
        id: 'header.logo',
        src: data.logoUrl as string,
        maxWidth: (compact ? 140 : 220) * (theme.logoSize / 100),
        maxHeight: (banded ? 46 : compact ? 28 : 40) * (theme.logoSize / 100),
        align,
      }
    : null
  const nameMark: Node | null =
    fields.includes('company_name') && data.fields.company_name
      ? {
          kind: 'text',
          id: 'header.company_name',
          text: data.fields.company_name,
          style: {
            color: nameColor,
            // Beside a logo the name is a caption; alone it is the mark, and
            // compact keeps even the mark modest.
            fontSize: scale(size, showLogo && modern ? 1.4 : compact ? 1.5 : 2.2),
            bold: true,
            align,
          },
        }
      : null
  // The banner shows everything it is given; the other letterheads show one
  // mark, because a logo already is the name set in its own type.
  const marks: Node[] = modern
    ? ([logoMark, nameMark].filter(Boolean) as Node[])
    : ([logoMark ?? nameMark].filter(Boolean) as Node[])

  const strapline = fields
    .filter((id) =>
      [
        'company_address',
        'company_phone',
        'company_email',
        'company_org_number',
        'company_vat_number',
      ].includes(id)
    )
    .map((id) => data.fields[id])
    .filter(Boolean)
    .join('  ·  ')

  // On a colored band the secondary lines print in softened band ink, not in
  // the sheet's gray, which would sink into the color. An ink the section
  // sets itself still wins.
  const mutedOnBand = banded && !section.style?.textColor ? 'rgba(255,255,255,0.85)' : look.muted
  const below: Node[] = []
  if (strapline) {
    below.push({
      kind: 'text',
      id: 'header.strapline',
      text: strapline,
      style: { color: mutedOnBand, fontSize: scale(size, compact ? 0.8 : 0.9), align },
    })
  }
  // Workshop-defined fields assigned to the header, each on its own line so a
  // long value does not crowd the strapline.
  for (const entry of customFieldEntries(section, data)) {
    below.push({
      kind: 'text',
      text: entry.value,
      style: {
        color: mutedOnBand,
        fontSize: scale(size, compact ? 0.8 : 0.9),
        align,
        bold: explicitBold(section, entry.id) === true,
      },
    })
  }
  if (compact) {
    // The rule that separates a compact letterhead from the document.
    below.push({
      kind: 'stack',
      id: 'header.rule',
      style: { background: look.border || '#e5e7eb' },
      children: [{ kind: 'spacer', height: 1 }],
    })
  }
  if (data.branding) {
    below.push({
      kind: 'row',
      id: 'header.branding',
      gap: 3,
      justify: align === 'center' ? 'center' : align === 'left' ? 'start' : 'end',
      align: 'center',
      children: [
        {
          node: {
            kind: 'text',
            text: label(data, 'poweredBy', 'Powered by'),
            style: { color: mutedOnBand, fontSize: scale(size, MARK.label) },
          },
        },
        {
          node: {
            kind: 'image',
            src: data.branding.logoDataUri,
            maxWidth: MARK.icon,
            maxHeight: MARK.icon,
          },
        },
        {
          node: {
            kind: 'text',
            text: 'Torqvoice',
            style: { color: mutedOnBand, fontSize: scale(size, MARK.word), bold: true },
          },
        },
      ],
    })
  }

  return {
    kind: 'stack',
    id: section.id,
    gap: 6,
    // The modern letterhead is its own colored banner; framed sits on the
    // band the page chrome paints. A fill set on the section wins everywhere,
    // which is what the Fill control doing nothing on the header used to lack.
    style: modern
      ? { background: look.fill || theme.primary, padding: 16, radius: 4 }
      : look.fill
        ? { background: look.fill, padding: 10, radius: 3 }
        : undefined,
    children: [...marks, ...below],
  }
}

/**
 * The slogan on its own: no longer a line the header happens to carry, so it
 * can be paired, dragged and given a width like any other block.
 */
function sloganBlock(
  section: InvoiceSection,
  theme: DocumentTheme,
  data: DocumentData
): Node | null {
  if (!data.fields.company_slogan) return null
  const look = lookOf(section, theme)
  const size = look.fontSize ?? theme.fontSize
  return {
    kind: 'text',
    id: section.id,
    text: data.fields.company_slogan,
    // No italic: the sheets embed no italic faces, so the screen must not
    // promise a slant the paper cannot print.
    style: {
      color: look.text === theme.text ? look.muted : look.text,
      fontSize: scale(size, 1.05),
      align: 'right',
      fontFamily: look.fontFamily,
    },
  }
}

/** Room kept between the title and the strip beside it, in points. */
const TITLE_GAP = 14
/** How much smaller a long title may print to stay beside the strip. */
const TITLE_MIN_SCALE = 0.7

function documentTitle(
  section: InvoiceSection,
  theme: DocumentTheme,
  data: DocumentData,
  width: number
): Node | null {
  const look = lookOf(section, theme)
  const size = look.fontSize ?? theme.fontSize
  // What the strip is asked to say. A cell also needs something to say: a job
  // with no customer number has no such cell, switch or no switch.
  const fields = sectionFields(section)
  // Each cell as the strip would print it, or nothing when the job has no
  // such value. Walked in the field list's own order, so dragging a row in
  // the designer moves the cell on the sheet.
  const cellFor = (id: string): [string, string] | null => {
    switch (id) {
      case 'invoice_number':
        return [label(data, 'invoiceNumberLabel', 'Invoice No.'), data.meta.number]
      case 'customer_number':
        return data.meta.customerNumber
          ? [label(data, 'customerNumberLabel', 'Customer No.'), data.meta.customerNumber]
          : null
      case 'date':
        return [label(data, 'dateLabel', 'Date'), data.meta.date]
      case 'due_date':
        return data.meta.due ? [label(data, 'dueDateLabel', 'Due'), data.meta.due] : null
      case 'license_plate':
        return data.meta.plate ? [label(data, 'plateLabel', 'Plate'), data.meta.plate] : null
      default:
        return null
    }
  }
  const cells = fields.flatMap((id) => {
    const cell = cellFor(id)
    return cell ? [cell] : []
  })

  const showTitle = fields.includes('title')
  // Everything switched off is a strip with nothing to print, and an empty
  // block would still take its room and its rule on the sheet.
  if (!showTitle && !cells.length) return null

  // No cells left means no strip beside the title: an empty framed box is
  // a box the workshop switched the contents out of.
  const strip: Node | null = cells.length
    ? {
        kind: 'row',
        id: 'document_title.meta',
        style: {
          borderColor: look.border || look.text,
          borderWidth: 1,
          background: look.fill,
        },
        children: cells.map(([cellLabel, value]) => ({
          node: {
            kind: 'stack',
            gap: 0,
            style: { padding: 5 },
            children: [
              {
                kind: 'text',
                text: cellLabel,
                style: { color: look.muted, fontSize: scale(size, 0.62), align: 'center' },
              },
              {
                kind: 'text',
                text: value,
                style: {
                  bold: true,
                  fontSize: scale(size, 0.95),
                  align: 'center',
                  color: look.text,
                },
              },
            ],
          } as Node,
        })),
      }
    : null

  const title = (fontSize: number): Node => ({
    kind: 'text',
    id: 'document_title.title',
    text: data.meta.title,
    style: { fontSize, bold: true, color: look.text },
  })
  const row = (children: Node[]): Node => ({
    kind: 'row',
    id: section.id,
    justify: 'between',
    align: 'end',
    children: children.map((node) => ({ node })),
  })

  const full = scale(size, 2.4)
  if (!showTitle || !strip)
    return row([...(showTitle ? [title(full)] : []), ...(strip ? [strip] : [])])

  // A title in two languages, or one that says the invoice is cancelled, is
  // too wide to stand beside the strip and printed over the invoice number.
  // It prints smaller, or above the strip when that is not enough.
  const fontFamily = look.fontFamily ?? theme.fontFamily
  const titleWidth = widthOf(data.meta.title, { fontFamily, bold: true, fontSize: full }, size)
  const stripWidth = cells.reduce((sum, [cellLabel, value]) => {
    const caption = widthOf(cellLabel, { fontFamily, fontSize: scale(size, 0.62) }, size)
    const text = widthOf(value, { fontFamily, bold: true, fontSize: scale(size, 0.95) }, size)
    return sum + Math.max(caption, text) + 10
  }, 2)
  if (titleWidth + stripWidth <= width) return row([title(full), strip])

  const fit = (width - stripWidth - TITLE_GAP) / titleWidth
  if (fit >= TITLE_MIN_SCALE) return row([title(scale(full, fit)), strip])
  return {
    kind: 'stack',
    id: section.id,
    gap: 6,
    children: [
      title(Math.min(full, scale(full, width / titleWidth))),
      { kind: 'row', justify: 'end', children: [{ node: strip }] },
    ],
  }
}

/** Row keys a grouped table reads its heading and subtotal rows by. */
const GROUP_TITLE_KEY = 'groupTitle'
const GROUP_SUBTOTAL_KEY = 'groupSubtotal'

/**
 * The rows of a table of lines, divided the way the section asks.
 *
 * Flat unless the layout groups by category and the document has groups to
 * show; then each group prints a heading row, its lines and a subtotal row,
 * in the order `lineGroups` gives, and a line in no known group closes the
 * table on its own. `toRow` gets the line's place in print order, so a
 * numbered list counts the way the reader sees it.
 */
function groupedRows<L extends { group?: string }>(
  section: InvoiceSection,
  data: DocumentData,
  lines: L[],
  toRow: (line: L, index: number) => Record<string, string>,
  labelKey: string
): { rows: Record<string, string>[]; grouped: boolean } {
  const groups = data.lineGroups ?? []
  if (section.groupBy !== 'category' || groups.length === 0) {
    return { rows: lines.map(toRow), grouped: false }
  }
  const rows: Record<string, string>[] = []
  const placed = new Set<L>()
  let index = 0
  for (const group of groups) {
    const members = lines.filter((line) => line.group === group.key)
    if (!members.length) continue
    rows.push({ [GROUP_TITLE_KEY]: group.title })
    for (const line of members) {
      rows.push(toRow(line, index++))
      placed.add(line)
    }
    rows.push({ [labelKey]: group.subtotalLabel, total: group.subtotal, [GROUP_SUBTOTAL_KEY]: '1' })
  }
  for (const line of lines) if (!placed.has(line)) rows.push(toRow(line, index++))
  return { rows, grouped: true }
}

/** What fitColumns measures a list of lines with: its width and the type its cells print in. */
function lineTableText(look: ReturnType<typeof lookOf>, theme: DocumentTheme, width: number) {
  return {
    width,
    text: { fontFamily: look.fontFamily ?? theme.fontFamily },
    fontSize: look.fontSize ?? theme.fontSize,
  }
}

/** The one numbered list of everything on the job. */
function itemsTable(
  section: InvoiceSection,
  theme: DocumentTheme,
  data: DocumentData,
  width: number
): Node | null {
  if (!data.items.length) return null
  const look = lookOf(section, theme)
  const size = look.fontSize ?? theme.fontSize
  // Grouped, the list is renumbered in print order; flat, it keeps the
  // numbers the document gave its lines.
  const items = groupedRows(
    section,
    data,
    data.items,
    (item, index) => ({
      n: section.groupBy === 'category' ? String(index + 1) : item.n,
      qty: item.qty,
      unit: item.unit,
      desc: item.desc,
      sub: section.partNumbers === false ? '' : (item.sub ?? ''),
      price: item.price,
      total: item.total,
      struck: item.excluded ? '1' : '',
    }),
    'desc'
  )
  return {
    kind: 'table',
    id: section.id,
    rowPadding: theme.rowPadding,
    ruleWidth: look.ruleWidth,
    rowBackground: theme.background || '#ffffff',
    stripe: (look.stripes ?? theme.stripes) ? theme.stripeColor : undefined,
    style: {
      // The hairline default is nearly invisible ink; a custom width without
      // a chosen color would look like nothing happened, so it takes the
      // section's muted ink instead.
      borderColor: look.border || (look.ruleWidth !== undefined ? look.muted : '#eceef1'),
      borderWidth: look.outerBorder ? (look.ruleWidth ?? 0.75) : 0,
    },
    headerStyle: tableHead(look, theme, size),
    columns: fitColumns(
      [
        { key: 'n', label: label(data, 'pos', '#'), width: 22 },
        // Set right against a column set left: without room between them the
        // two print as one word, "1.5hrs".
        { key: 'qty', label: label(data, 'qty', 'Qty'), width: 48, align: 'right', gap: 6 },
        { key: 'unit', label: label(data, 'unitOfMeasure', 'Unit'), width: 42 },
        { key: 'desc', label: label(data, 'description', 'Description'), width: 'flex' },
        { key: 'price', label: label(data, 'unitPrice', 'Unit price'), width: 74, align: 'right' },
        { key: 'total', label: label(data, 'total', 'Total'), width: 74, align: 'right' },
      ],
      items.rows,
      {
        ...lineTableText(look, theme, width),
        grow: [{ key: 'total' }, { key: 'price' }, { key: 'qty' }, { key: 'unit', max: 80 }],
        emphasisKey: GROUP_SUBTOTAL_KEY,
      }
    ),
    subKey: 'sub',
    strikeKey: 'struck',
    ...(items.grouped ? { groupKey: GROUP_TITLE_KEY, emphasisKey: GROUP_SUBTOTAL_KEY } : {}),
    rows: items.rows,
  }
}

/** A titled table, for the split parts and labor lists and the findings. */
function titledTable(
  section: InvoiceSection,
  theme: DocumentTheme,
  title: string,
  intro: string | undefined,
  table: Node
): Node {
  const look = lookOf(section, theme)
  const size = look.fontSize ?? theme.fontSize
  const children: Node[] = []
  if (section.heading !== false) {
    children.push({
      kind: 'text',
      text: title,
      // Classic headings print in the sheet's own dark ink, at the size the
      // old sheets set them.
      style: theme.classic
        ? { color: look.text, bold: true, fontSize: scale(size, 1.2) }
        : { color: look.label, bold: true, fontSize: scale(size, 1.05) },
    })
  }
  if (intro) {
    children.push({
      kind: 'text',
      text: intro,
      style: { color: look.muted, fontSize: scale(size, 0.85) },
    })
  }
  children.push(table)
  return { kind: 'stack', id: section.id, gap: 4, children }
}

function partsTable(
  section: InvoiceSection,
  theme: DocumentTheme,
  data: DocumentData,
  width: number
): Node | null {
  if (!data.parts.length) return null
  const look = lookOf(section, theme)
  const size = look.fontSize ?? theme.fontSize
  const parts = groupedRows(
    section,
    data,
    data.parts,
    (p) => ({
      ref: p.ref,
      desc: p.desc,
      qty: p.qty,
      price: p.price,
      total: p.total,
      struck: p.excluded ? '1' : '',
    }),
    'desc'
  )
  return titledTable(section, theme, label(data, 'parts', 'Parts'), undefined, {
    kind: 'table',
    rowPadding: theme.rowPadding,
    ruleWidth: look.ruleWidth,
    rowBackground: theme.background || '#ffffff',
    stripe: (look.stripes ?? theme.stripes) ? theme.stripeColor : undefined,
    style: {
      // The hairline default is nearly invisible ink; a custom width without
      // a chosen color would look like nothing happened, so it takes the
      // section's muted ink instead.
      borderColor: look.border || (look.ruleWidth !== undefined ? look.muted : '#eceef1'),
      borderWidth: look.outerBorder ? (look.ruleWidth ?? 0.75) : 0,
    },
    headerStyle: tableHead(look, theme, size),
    columns: fitColumns(
      [
        ...(section.partNumbers === false
          ? []
          : [{ key: 'ref', label: label(data, 'partNumber', 'Part #'), width: 76 }]),
        { key: 'desc', label: label(data, 'description', 'Description'), width: 'flex' },
        { key: 'qty', label: label(data, 'qty', 'Qty'), width: 50, align: 'right' },
        { key: 'price', label: label(data, 'unitPrice', 'Unit price'), width: 74, align: 'right' },
        { key: 'total', label: label(data, 'total', 'Total'), width: 74, align: 'right' },
      ],
      parts.rows,
      {
        ...lineTableText(look, theme, width),
        grow: [
          { key: 'total' },
          { key: 'price' },
          { key: 'qty' },
          { key: 'ref', max: 130, words: true },
        ],
        emphasisKey: GROUP_SUBTOTAL_KEY,
      }
    ),
    strikeKey: 'struck',
    ...(parts.grouped ? { groupKey: GROUP_TITLE_KEY, emphasisKey: GROUP_SUBTOTAL_KEY } : {}),
    rows: parts.rows,
  })
}

function laborTable(
  section: InvoiceSection,
  theme: DocumentTheme,
  data: DocumentData,
  width: number
): Node | null {
  if (!data.labor.length) return null
  const look = lookOf(section, theme)
  const size = look.fontSize ?? theme.fontSize
  const rows = data.labor.map((l) => ({
    desc: l.desc,
    qty: l.qty,
    rate: l.rate,
    total: l.total,
    struck: l.excluded ? '1' : '',
  }))
  return titledTable(section, theme, label(data, 'labor', 'Labor'), undefined, {
    kind: 'table',
    rowPadding: theme.rowPadding,
    ruleWidth: look.ruleWidth,
    rowBackground: theme.background || '#ffffff',
    stripe: (look.stripes ?? theme.stripes) ? theme.stripeColor : undefined,
    style: {
      // The hairline default is nearly invisible ink; a custom width without
      // a chosen color would look like nothing happened, so it takes the
      // section's muted ink instead.
      borderColor: look.border || (look.ruleWidth !== undefined ? look.muted : '#eceef1'),
      borderWidth: look.outerBorder ? (look.ruleWidth ?? 0.75) : 0,
    },
    headerStyle: tableHead(look, theme, size),
    columns: fitColumns(
      [
        { key: 'desc', label: label(data, 'description', 'Description'), width: 'flex' },
        { key: 'qty', label: label(data, 'qtyOrHours', 'Qty / Hours'), width: 70, align: 'right' },
        { key: 'rate', label: label(data, 'rate', 'Rate'), width: 80, align: 'right' },
        { key: 'total', label: label(data, 'total', 'Total'), width: 74, align: 'right' },
      ],
      rows,
      {
        ...lineTableText(look, theme, width),
        grow: [{ key: 'total' }, { key: 'rate' }, { key: 'qty' }],
      }
    ),
    strikeKey: 'struck',
    rows,
  })
}

function findingsBlock(
  section: InvoiceSection,
  theme: DocumentTheme,
  data: DocumentData
): Node | null {
  if (!data.findings.length) return null
  const look = lookOf(section, theme)
  const size = look.fontSize ?? theme.fontSize
  return titledTable(
    section,
    theme,
    data.sectionLabels.findings ?? label(data, 'findings', 'Findings'),
    label(
      data,
      'findingsDescription',
      'The following items were observed during this service and may require attention.'
    ),
    {
      kind: 'table',
      rowPadding: theme.rowPadding,
      ruleWidth: look.ruleWidth,
      rowBackground: theme.background || '#ffffff',
      stripe: look.stripes === true ? theme.stripeColor : undefined,
      style: {
        borderColor: look.border || (look.ruleWidth !== undefined ? look.muted : '#eceef1'),
        borderWidth: look.outerBorder ? (look.ruleWidth ?? 0.75) : 0,
      },
      headerStyle: tableHead(look, theme, size),
      columns: [
        { key: 'severity', label: label(data, 'findingSeverityLabel', 'Severity'), width: 80 },
        { key: 'description', label: label(data, 'description', 'Description'), width: 'flex' },
        { key: 'notes', label: label(data, 'findingNotesLabel', 'Notes'), width: 'flex' },
      ],
      rows: data.findings.map((f) => ({
        severity: f.severity,
        description: f.description,
        notes: f.notes || '-',
      })),
    }
  )
}

/** The Equipment section's column heads, with the English the sheet falls back to. */
const EQUIPMENT_COLUMN_LABELS: Record<EquipmentColumn, [key: string, fallback: string]> = {
  type: ['equipmentType', 'Type'],
  make: ['equipmentMake', 'Make'],
  model: ['equipmentModel', 'Model'],
  manufacture_year: ['equipmentManufactureYear', 'Year'],
  serial_number: ['equipmentSerialNumber', 'Serial no.'],
  install_date: ['equipmentInstallDate', 'Installed'],
  rated_capacity: ['equipmentRatedCapacity', 'Rated capacity'],
  last_examined: ['equipmentLastExamined', 'Last examined'],
  next_examination: ['equipmentNextExamination', 'Next examination'],
  certificate_reference: ['equipmentCertificateReference', 'Certificate'],
  meters: ['equipmentMeters', 'Meter readings'],
  notes: ['equipmentNotes', 'Notes'],
}

/** Narrow columns keep a width of their own; the rest share what is left. */
const EQUIPMENT_COLUMN_WIDTHS: Partial<Record<EquipmentColumn, number>> = {
  manufacture_year: 44,
  install_date: 66,
  last_examined: 66,
  next_examination: 66,
}

/**
 * The columns an Equipment section prints, in its order. A section with no
 * list of its own prints the default columns rather than every one there is.
 */
export function equipmentColumnsOf(section: InvoiceSection): EquipmentColumn[] {
  const known = new Set<string>(EQUIPMENT_COLUMNS)
  if (!section.fields) return [...DEFAULT_EQUIPMENT_COLUMNS]
  return section.fields
    .filter((f) => f.visible && known.has(f.id))
    .map((f) => f.id as EquipmentColumn)
}

/**
 * What is fitted to the vehicle, one row per item, the columns the design
 * chose. The table is the parts table's: rows never split, so a long list
 * breaks between items, and the PDF prints the headings again on each page
 * it runs onto. An empty list prints nothing, not even its title.
 */
function equipmentBlock(
  section: InvoiceSection,
  theme: DocumentTheme,
  data: DocumentData
): Node | null {
  const rows = data.equipment?.[equipmentScopeOf(section)] ?? []
  const columns = equipmentColumnsOf(section)
  if (!rows.length || !columns.length) return null
  const look = lookOf(section, theme)
  const size = look.fontSize ?? theme.fontSize
  // The workshop's own heading, or the document's word for it.
  const title = section.text?.trim() || label(data, 'equipmentTitle', 'Equipment')
  return titledTable(section, theme, title, undefined, {
    kind: 'table',
    // A fleet's list can run over a page: its headings follow it.
    repeatHeader: true,
    // Seven narrow columns side by side: keep them apart, and let a long
    // serial number or model wrap in its own column.
    columnGap: 6,
    breakLongWords: true,
    rowPadding: theme.rowPadding,
    ruleWidth: look.ruleWidth,
    rowBackground: theme.background || '#ffffff',
    stripe: (look.stripes ?? theme.stripes) ? theme.stripeColor : undefined,
    style: {
      borderColor: look.border || (look.ruleWidth !== undefined ? look.muted : '#eceef1'),
      borderWidth: look.outerBorder ? (look.ruleWidth ?? 0.75) : 0,
    },
    headerStyle: tableHead(look, theme, size),
    columns: columns.map((key) => ({
      key,
      label: label(data, ...EQUIPMENT_COLUMN_LABELS[key]),
      width: EQUIPMENT_COLUMN_WIDTHS[key] ?? 'flex',
    })),
    rows: rows.map((row) => Object.fromEntries(columns.map((key) => [key, row[key] || '-']))),
  })
}

function totals(section: InvoiceSection, theme: DocumentTheme, data: DocumentData): Node | null {
  if (!data.totals.length) return null
  const look = lookOf(section, theme)
  const size = look.fontSize ?? theme.fontSize
  // The looks the block can be set to. Unset means the classic bare lines,
  // which is what every sheet printed before the box existed.
  const variant = section.variant || 'classic'
  const bare = variant === 'classic'

  // The settled state as a stamp rather than a line with nothing in its value
  // column: one centered green bar that reads at arm's length.
  const paidBadge = (entry: TotalLine): Node => ({
    kind: 'row',
    justify: 'center',
    style: {
      background: mixColors(theme.background, '#059669', 0.1),
      radius: variant === 'box' ? 0 : 3,
      padding: 6,
    },
    children: [
      {
        node: {
          kind: 'text',
          text: entry.label,
          style: {
            color: mixColors('#059669', look.text, 0.25),
            bold: true,
            uppercase: true,
            letterSpacing: 0.8,
            fontSize: scale(size, 0.95),
          },
        },
      },
    ],
  })

  const line = (entry: TotalLine): Node => {
    if (entry.kind === 'paid') return paidBadge(entry)
    const emphasized = entry.kind === 'total' || entry.kind === 'due'
    const valueColor =
      entry.kind === 'discount' || entry.kind === 'refund'
        ? '#dc2626'
        : entry.kind === 'payment'
          ? '#059669'
          : emphasized
            ? theme.accent
            : look.text
    return {
      kind: 'row',
      justify: 'between',
      align: 'center',
      style: {
        padding: bare ? { top: 4, right: 0, bottom: 4, left: 0 } : 6,
        background:
          entry.kind === 'due' ? mixColors(theme.background, theme.accent, 0.08) : undefined,
      },
      children: [
        {
          node: {
            kind: 'text',
            text: entry.label,
            style: {
              color: emphasized ? look.text : look.muted,
              bold: emphasized,
              fontSize:
                entry.kind === 'payment' || entry.kind === 'refund'
                  ? scale(size, 0.85)
                  : bare && emphasized
                    ? scale(size, 1.15)
                    : size,
            },
          },
        },
        {
          node: {
            kind: 'text',
            text: entry.value,
            style: {
              bold: true,
              fontSize: emphasized ? scale(size, bare ? 1.25 : 1.15) : size,
              color: valueColor,
            },
          },
        },
      ],
    }
  }

  // The bare look announces the total with a rule above it, the way the old
  // sheets did, instead of a frame around everything.
  const rows: Node[] = []
  for (const entry of data.totals) {
    if (bare && entry.kind === 'total') {
      rows.push({
        kind: 'spacer',
        height: look.ruleWidth ?? 1.6,
        color: look.border || theme.accent,
      })
    }
    rows.push(line(entry))
  }

  const boxStyle =
    variant === 'accent'
      ? {
          background: look.fill || mixColors(theme.background, theme.primary, 0.08),
          borderColor: look.border || theme.accent,
          borderWidth: look.ruleWidth ?? 1,
          radius: 4,
          padding: look.padding ?? 4,
        }
      : variant === 'panel'
        ? {
            background: look.fill || mixColors(theme.background, look.text, 0.045),
            borderColor: look.border || '#e3e5e9',
            borderWidth: look.ruleWidth ?? 0,
            radius: 4,
            padding: look.padding ?? 4,
          }
        : variant === 'box'
          ? {
              borderColor: look.border || look.text,
              borderWidth: look.ruleWidth ?? 1,
              background: look.fill,
              padding: look.padding,
            }
          : // 'classic': nothing but the lines.
            { background: look.fill, padding: look.padding }

  const box: Node = {
    kind: 'stack',
    gap: 0,
    style: boxStyle,
    children: rows,
  }
  // Placed Full, the block spans the row the way every other section does; a
  // set width hangs the box on the right the way a sum column reads. In a
  // half-width lane it takes the lane. Classic sheets keep the hung box their
  // organizations have always mailed out.
  const width = section.style?.width ?? (theme.classic ? 250 : undefined)
  const children: Node[] = [
    section.column || !width
      ? box
      : {
          kind: 'row',
          justify: 'end',
          children: [{ width, node: box }],
        },
  ]

  if (data.branding) {
    children.push({
      kind: 'row',
      gap: 3,
      align: 'center',
      children: [
        {
          node: {
            kind: 'text',
            text: label(data, 'poweredBy', 'Powered by'),
            style: { color: look.muted, fontSize: scale(size, MARK.label) },
          },
        },
        {
          node: {
            kind: 'image',
            src: data.branding.logoDataUri,
            maxWidth: MARK.icon,
            maxHeight: MARK.icon,
          },
        },
        {
          node: {
            kind: 'text',
            text: 'Torqvoice',
            style: { color: theme.primary, fontSize: scale(size, MARK.word), bold: true },
          },
        },
      ],
    })
  }

  return { kind: 'stack', id: section.id, gap: 6, children }
}

function notesBlock(
  section: InvoiceSection,
  theme: DocumentTheme,
  data: DocumentData
): Node | null {
  const look = lookOf(section, theme)
  const size = look.fontSize ?? theme.fontSize
  const hasNotes = !!data.notes.html && data.notes.html.replace(/<[^>]*>/g, '').trim().length > 0
  if (!hasNotes) return null

  const children: Node[] = []
  if (section.heading !== false) {
    children.push({
      kind: 'text',
      text: label(data, 'notes', 'Notes'),
      style: { color: look.label, fontSize: scale(size, 0.72), bold: true, uppercase: true },
    })
  }
  children.push({
    kind: 'richtext',
    html: data.notes.html as string,
    style: { color: look.muted, fontSize: scale(size, 0.9) },
  })

  const boxed = section.boxed !== false
  return {
    kind: 'stack',
    id: section.id,
    gap: 3,
    style: {
      background: look.fill || (boxed ? '#f3f4f6' : undefined),
      borderColor: look.border,
      borderWidth: look.border ? (look.ruleWidth ?? 0.75) : 0,
      radius: boxed ? 3 : 0,
      // The room stays when the box goes: taking the panel off should strip
      // its chrome, not cram its lines against the neighbours.
      padding: look.padding ?? 10,
    },
    children,
  }
}

/** The files riding along with the document, in the notes' panel dress. */
function attachedDocumentsBlock(
  section: InvoiceSection,
  theme: DocumentTheme,
  data: DocumentData
): Node | null {
  const attached = data.attachedDocuments ?? []
  if (!attached.length) return null
  const look = lookOf(section, theme)
  const size = look.fontSize ?? theme.fontSize

  const children: Node[] = []
  if (section.heading !== false) {
    children.push({
      kind: 'text',
      text: label(data, 'attachedDocuments', 'Attached Documents'),
      style: { color: look.label, fontSize: scale(size, 0.72), bold: true, uppercase: true },
    })
  }
  for (const name of attached) {
    children.push({
      kind: 'text',
      text: name,
      style: { color: look.muted, fontSize: scale(size, 0.9) },
    })
  }

  const boxed = section.boxed !== false
  return {
    kind: 'stack',
    id: section.id,
    gap: 3,
    style: {
      background: look.fill || (boxed ? '#f3f4f6' : undefined),
      borderColor: look.border,
      borderWidth: look.border ? (look.ruleWidth ?? 0.75) : 0,
      radius: boxed ? 3 : 0,
      // The room stays when the box goes: taking the panel off should strip
      // its chrome, not cram its lines against the neighbours.
      padding: look.padding ?? 10,
    },
    children,
  }
}

function warrantyBlock(
  section: InvoiceSection,
  theme: DocumentTheme,
  data: DocumentData
): Node | null {
  const { duration, expires, terms, statement } = data.warranty
  if (!duration && !terms && !statement) return null
  const look = lookOf(section, theme)
  const size = look.fontSize ?? theme.fontSize

  const children: Node[] = []
  if (section.heading !== false) {
    children.push({
      kind: 'text',
      text: label(data, 'warrantyTitle', 'Warranty'),
      style: { color: look.label, fontSize: scale(size, 0.72), bold: true, uppercase: true },
    })
  }
  if (statement) {
    children.push({
      kind: 'text',
      text: statement,
      style: { color: look.text, fontSize: scale(size, 0.9), bold: true },
    })
  }
  if (duration) {
    children.push({
      kind: 'text',
      text: `${label(data, 'warrantyDuration', 'Duration')}: ${duration}`,
      style: { color: look.text, fontSize: scale(size, 0.9), bold: true },
    })
  }
  if (expires) {
    children.push({
      kind: 'text',
      text: `${label(data, 'warrantyExpires', 'Expires')}: ${expires}`,
      style: { color: look.muted, fontSize: scale(size, 0.9) },
    })
  }
  if (terms) {
    children.push({
      kind: 'text',
      text: terms,
      style: { color: look.muted, fontSize: scale(size, 0.9) },
    })
  }

  const boxed = section.boxed !== false
  return {
    kind: 'stack',
    id: section.id,
    gap: 3,
    style: {
      background: look.fill || (boxed ? '#f3f4f6' : undefined),
      borderColor: look.border,
      borderWidth: look.border ? (look.ruleWidth ?? 0.75) : 0,
      radius: boxed ? 3 : 0,
      // The room stays when the box goes: taking the panel off should strip
      // its chrome, not cram its lines against the neighbours.
      padding: look.padding ?? 10,
    },
    children,
  }
}

/** The payment panel: bank account, org number, terms and due date. */
function paymentBlock(
  section: InvoiceSection,
  theme: DocumentTheme,
  data: DocumentData
): Node | null {
  // In the order the designer's field list is in, not the order the document
  // happens to build its pairs: dragging a row up there has to move it here,
  // the way it does in every panel.
  const fields = sectionFields(section)
  const byId = new Map(data.payment.filter((pair) => pair.id).map((pair) => [pair.id, pair]))
  const pairs: PaymentPair[] = fields.flatMap((id) => {
    const pair = byId.get(id)
    return pair ? [pair] : []
  })
  // A pair with no id has no row of its own to drag, so it follows the ones
  // that do rather than disappearing.
  pairs.push(...data.payment.filter((pair) => !pair.id))
  // Workshop-defined fields assigned here join as label-over-value pairs.
  // Their lines arrive worded as "Label: value", so split at the first colon.
  for (const entry of customFieldEntries(section, data)) {
    const at = entry.value.indexOf(': ')
    pairs.push(
      at === -1
        ? { label: '', value: entry.value }
        : { label: entry.value.slice(0, at), value: entry.value.slice(at + 2) }
    )
  }
  if (!pairs.length) return null

  const look = lookOf(section, theme)
  const size = look.fontSize ?? theme.fontSize
  const framed = theme.headerStyle === 'framed'
  // The looks the panel can be set to. Unset keeps what each sheet has always
  // printed: an outline on the framed sheet, the accent card elsewhere.
  const variant = section.variant || (framed ? 'outline' : 'accent')

  if (variant === 'supplier') return supplierBlock(section, theme, data, pairs, look, size)

  const inline = variant === 'lines'
  // The pair's own id rides on the node, so the designer can mark one row of
  // the panel rather than the whole panel.
  const cell = (pair: PaymentPair): Node =>
    inline
      ? {
          kind: 'row',
          id: pair.id,
          gap: 4,
          children: [
            {
              node: {
                kind: 'text',
                text: `${pair.label}:`,
                style: { color: look.muted, fontSize: scale(size, 0.85) },
              },
            },
            {
              node: {
                kind: 'text',
                text: pair.value,
                style: { color: look.text, bold: true, fontSize: scale(size, 0.9) },
              },
            },
          ],
        }
      : {
          kind: 'stack',
          id: pair.id,
          gap: 1,
          children: [
            {
              kind: 'text',
              text: pair.label,
              style: { color: look.muted, fontSize: scale(size, 0.78) },
            },
            {
              kind: 'text',
              text: pair.value,
              style: { color: look.text, bold: true, fontSize: size },
            },
          ],
        }

  const rows: Node[] = []
  if (inline) {
    rows.push(...pairs.map(cell))
  } else {
    for (let i = 0; i < pairs.length; i += 2) {
      rows.push({
        kind: 'row',
        gap: 12,
        children: pairs
          .slice(i, i + 2)
          .map((pair) => ({ width: 'flex' as const, node: cell(pair) })),
      })
    }
  }

  const boxStyle =
    variant === 'accent'
      ? {
          background: look.fill || mixColors(theme.background, theme.primary, 0.08),
          borderColor: look.border || theme.primary,
          borderWidth: 1,
          radius: 4,
          padding: look.padding ?? 12,
        }
      : variant === 'panel'
        ? {
            background: look.fill || '#f3f4f6',
            borderColor: look.border || '#e3e5e9',
            borderWidth: 0.75,
            radius: 3,
            padding: look.padding ?? 10,
          }
        : variant === 'outline'
          ? {
              background: look.fill,
              borderColor: look.border || look.text,
              borderWidth: 0.5,
              padding: look.padding ?? 10,
            }
          : // 'lines': nothing but the type.
            { background: look.fill, padding: look.padding }

  return {
    kind: 'stack',
    id: section.id,
    gap: 6,
    style: boxStyle,
    children: [
      ...(section.heading === false
        ? []
        : [
            {
              kind: 'text',
              // The workshop's own heading where it wrote one, the way a block
              // that names who is paid may say so.
              text:
                section.text?.trim() ||
                data.sectionLabels.bank_account ||
                label(data, 'paymentInformation', 'Payment Information'),
              style: {
                color: look.label || theme.primary,
                fontSize: scale(size, 0.78),
                bold: true,
                uppercase: true,
                letterSpacing: 0.5,
              },
            } as Node,
          ]),
      ...rows,
    ],
  }
}

/**
 * A bank account line written as "IBAN XX00 ..." or "BIC: ABCDEF": the
 * caption a bank's own paper gives it, and the rest. Lines without one stay
 * under the block's own caption.
 */
const ACCOUNT_LINE =
  /^(IBAN|BIC|SWIFT(?:\/BIC)?|BIC\/SWIFT|BLZ|BSB|ABA|Sort code|Routing(?: number)?|Account(?: number| no\.?)?|Konto(?:nummer)?)(?:\s*:\s*|\s+)(\S.*)$/i

/** The widest the supplier block's caption column grows, in points. */
const SUPPLIER_LABEL_MAX = 110

/**
 * The payment details as a supplier block: the company's name set large,
 * then every other line as a caption and a value in two aligned columns,
 * the way a letter's sender block reads. Each line of the bank account that
 * names itself (IBAN, BIC) gets its own row, so a reader copying the account
 * into a bank transfer finds each part where it is labelled.
 */
function supplierBlock(
  section: InvoiceSection,
  theme: DocumentTheme,
  data: DocumentData,
  pairs: PaymentPair[],
  look: ReturnType<typeof lookOf>,
  size: number
): Node {
  const lead = pairs.find((pair) => pair.id === 'company_name')
  const rows: { id?: string; label: string; value: string }[] = []
  for (const pair of pairs) {
    if (pair === lead) continue
    if (pair.id !== 'bank_account') {
      rows.push(pair)
      continue
    }
    const loose: string[] = []
    for (const line of pair.value.split('\n')) {
      const named = ACCOUNT_LINE.exec(line.trim())
      // Only the first row carries the id: the designer marks one row per field.
      if (named)
        rows.push({
          id: rows.some((row) => row.id === pair.id) ? undefined : pair.id,
          label: named[1],
          value: named[2],
        })
      else if (line.trim()) loose.push(line.trim())
    }
    if (loose.length) {
      // The bank's own name first, above the numbers it holds.
      const at = rows.findIndex((row) => row.id === pair.id)
      const own = { id: pair.id, label: pair.label, value: loose.join('\n') }
      if (at === -1) rows.push(own)
      else {
        rows[at] = { ...rows[at], id: undefined }
        rows.splice(at, 0, own)
      }
    }
  }

  const labelStyle = { color: look.muted, fontSize: scale(size, 0.9), fontFamily: look.fontFamily }
  const valueStyle = { color: look.text, fontSize: scale(size, 0.9) }
  // Wide enough for the longest caption, so every value starts on one line,
  // but never so wide that a narrow block has no room left for the values:
  // a longer caption wraps instead.
  const labelWidth = Math.min(
    SUPPLIER_LABEL_MAX,
    Math.ceil(Math.max(0, ...rows.map((row) => widthOf(row.label, labelStyle, size)))) + 10
  )

  const heading =
    section.text?.trim() || label(data, 'supplierHeading', 'Supplier / Payment Recipient')

  return {
    kind: 'stack',
    id: section.id,
    gap: 2,
    style: { background: look.fill, padding: look.padding },
    children: [
      ...(section.heading === false
        ? []
        : [
            {
              kind: 'text',
              text: heading,
              style: {
                color: look.label || theme.primary,
                fontSize: scale(size, 0.78),
                bold: true,
                uppercase: true,
                letterSpacing: 0.5,
              },
            } as Node,
          ]),
      ...(lead
        ? [
            {
              kind: 'text',
              id: lead.id,
              text: lead.value,
              style: { color: look.text, bold: true, fontSize: scale(size, 1.2) },
            } as Node,
          ]
        : []),
      ...rows.map(
        (row): Node => ({
          kind: 'row',
          id: row.id,
          gap: 0,
          children: [
            { width: labelWidth, node: { kind: 'text', text: row.label, style: labelStyle } },
            { width: 'flex', node: { kind: 'text', text: row.value, style: valueStyle } },
          ],
        })
      ),
    ],
  }
}

/** A code with its line under it: the Telegram chat, or the job on a phone. */
function qrBlock(
  section: InvoiceSection,
  theme: DocumentTheme,
  qr: { dataUri: string; label: string } | undefined,
  side: number
): Node | null {
  if (!qr) return null
  const look = lookOf(section, theme)
  const size = look.fontSize ?? theme.fontSize
  return {
    kind: 'stack',
    id: section.id,
    gap: 4,
    style:
      section.boxed !== false
        ? { background: look.fill || '#fafafa', radius: 6, padding: look.padding ?? 10 }
        : { background: look.fill, padding: look.padding ?? 10 },
    children: [
      { kind: 'image', src: qr.dataUri, maxWidth: side, maxHeight: side, align: 'center' },
      {
        kind: 'text',
        text: qr.label,
        style: { color: look.muted, fontSize: scale(size, 0.72), align: 'center' },
      },
    ],
  }
}

function telegramBlock(
  section: InvoiceSection,
  theme: DocumentTheme,
  data: DocumentData
): Node | null {
  return qrBlock(section, theme, data.telegramQr, 56)
}

/**
 * The code that opens this job on a phone. Larger than the Telegram code,
 * because it is scanned off a board from arm's length, not off a letter.
 */
function jobQrBlock(
  section: InvoiceSection,
  theme: DocumentTheme,
  data: DocumentData
): Node | null {
  return qrBlock(section, theme, data.workOrder?.qr, 84)
}

/** The panel dress the notes wear, for the work order's prose blocks. */
function proseBlock(
  section: InvoiceSection,
  theme: DocumentTheme,
  heading: string,
  html: string | undefined
): Node | null {
  const look = lookOf(section, theme)
  const size = look.fontSize ?? theme.fontSize
  if (!html || html.replace(/<[^>]*>/g, '').trim().length === 0) return null
  const children: Node[] = []
  if (section.heading !== false) {
    children.push({
      kind: 'text',
      text: heading,
      style: { color: look.label, fontSize: scale(size, 0.72), bold: true, uppercase: true },
    })
  }
  children.push({
    kind: 'richtext',
    html,
    style: { color: look.text, fontSize: scale(size, 0.92) },
  })
  const boxed = section.boxed !== false
  return {
    kind: 'stack',
    id: section.id,
    gap: 3,
    style: {
      background: look.fill || (boxed ? '#f3f4f6' : undefined),
      borderColor: look.border,
      borderWidth: look.border ? (look.ruleWidth ?? 0.75) : 0,
      radius: boxed ? 3 : 0,
      padding: look.padding ?? 10,
    },
    children,
  }
}

/** What the customer came in with, numbered in the order they said it. */
function concernsBlock(
  section: InvoiceSection,
  theme: DocumentTheme,
  data: DocumentData
): Node | null {
  const concerns = data.workOrder?.concerns ?? []
  if (!concerns.length) return null
  const look = lookOf(section, theme)
  const size = look.fontSize ?? theme.fontSize
  const children: Node[] = []
  if (section.heading !== false) {
    children.push({
      kind: 'text',
      text: label(data, 'concerns', 'Customer concerns'),
      style: { color: look.label, fontSize: scale(size, 0.72), bold: true, uppercase: true },
    })
  }
  concerns.forEach((concern, i) => {
    children.push({
      kind: 'row',
      gap: 6,
      align: 'start',
      children: [
        {
          width: 14,
          node: {
            kind: 'text',
            text: `${i + 1}.`,
            style: { color: look.muted, fontSize: scale(size, 0.92), bold: true },
          },
        },
        {
          width: 'flex',
          node: {
            kind: 'stack',
            gap: 1,
            children: [
              {
                kind: 'text',
                text: concern.description,
                style: { color: look.text, fontSize: scale(size, 0.92) },
              },
              ...(concern.detail
                ? [
                    {
                      kind: 'text' as const,
                      text: concern.detail,
                      style: { color: look.muted, fontSize: scale(size, 0.82) },
                    },
                  ]
                : []),
            ],
          },
        },
      ],
    })
  })
  const boxed = section.boxed !== false
  return {
    kind: 'stack',
    id: section.id,
    gap: 4,
    style: {
      background: look.fill || (boxed ? '#f3f4f6' : undefined),
      borderColor: look.border,
      borderWidth: look.border ? (look.ruleWidth ?? 0.75) : 0,
      radius: boxed ? 3 : 0,
      padding: look.padding ?? 10,
    },
    children,
  }
}

/** The side of a tick box, in points. */
const TICK_BOX = 9

/**
 * The work, one empty box per line, for the copy that goes on the board: a
 * technician ticks each job off with a pen. Hours or counts sit at the
 * right; prices are the tables' business, not this one's.
 */
function checklistBlock(
  section: InvoiceSection,
  theme: DocumentTheme,
  data: DocumentData
): Node | null {
  const rows = data.workOrder?.checklist ?? []
  if (!rows.length) return null
  const look = lookOf(section, theme)
  const size = look.fontSize ?? theme.fontSize
  const ink = look.border || look.text
  const children: Node[] = []
  if (section.heading !== false) {
    children.push({
      kind: 'text',
      text: label(data, 'checklist', 'Work'),
      style: theme.classic
        ? { color: look.text, bold: true, fontSize: scale(size, 1.2) }
        : { color: look.label, bold: true, fontSize: scale(size, 1.05) },
    })
  }
  for (const row of rows) {
    children.push({
      kind: 'row',
      gap: 7,
      align: 'center',
      children: [
        {
          width: TICK_BOX,
          node: {
            kind: 'stack',
            style: { borderColor: ink, borderWidth: 0.9, radius: 1.5 },
            children: [{ kind: 'spacer', height: TICK_BOX - 1.8 }],
          },
        },
        {
          width: 'flex',
          node: { kind: 'text', text: row.label, style: { color: look.text, fontSize: size } },
        },
        ...(row.detail
          ? [
              {
                width: 70,
                node: {
                  kind: 'text' as const,
                  text: row.detail,
                  style: { color: look.muted, fontSize: scale(size, 0.9), align: 'right' as const },
                },
              },
            ]
          : []),
      ],
    })
    children.push({ kind: 'spacer', height: 0.5, color: look.border || '#eceef1' })
  }
  const boxed = section.boxed !== false
  return {
    kind: 'stack',
    id: section.id,
    gap: theme.rowPadding,
    style: boxed
      ? {
          background: look.fill,
          borderColor: look.border || '#e3e5e9',
          borderWidth: look.ruleWidth ?? 0.75,
          radius: 3,
          padding: look.padding ?? 10,
        }
      : { background: look.fill, padding: look.padding ?? 0 },
    children,
  }
}

function footer(section: InvoiceSection, theme: DocumentTheme, data: DocumentData): Node {
  const look = lookOf(section, theme)
  const size = look.fontSize ?? theme.fontSize
  const fields = sectionFields(section)
  // The mark alone, not the closing line under it: a footer logo can sit hard
  // left against the margin while the note and the portal link stay centered
  // where a printed footer has always put them.
  const logoAlign = section.style?.logoAlign ?? ('center' as const)
  // The detail lines flow into columns in the stored field order, so dragging
  // the list in the designer rearranges the printed footer. The default order
  // reproduces the columns the footer has always printed: name over address,
  // phone over email, bank over org number.
  const columns = footerColumnsOf(
    fields
      .filter((id) => !FOOTER_SPECIAL_FIELD_IDS.has(id))
      .map((id) => ({ id, value: data.fields[id] }))
      .filter((entry) => Boolean(entry.value))
  )

  const children: Node[] = []
  // A shop that wants its mark along the bottom as well as the top, the way
  // printed stationery often carries it. Sized against the footer's own text
  // rather than the header's slider, which belongs to the letterhead.
  if (fields.includes('logo') && data.logoUrl) {
    children.push({
      kind: 'image',
      id: 'footer.logo',
      src: data.logoUrl,
      maxWidth: 120,
      maxHeight: scale(size, 3.2),
      align: logoAlign,
    })
  }
  if (fields.includes('portal_link') && data.portalUrl) {
    children.push({
      kind: 'text',
      id: 'footer.portal',
      text: label(data, 'viewPortal', `View your portal: ${data.portalUrl}`).replace(
        '{url}',
        data.portalUrl
      ),
      style: { color: look.muted, fontSize: scale(size, 0.78), align: 'center' },
    })
  }
  if (columns.length) {
    children.push({
      kind: 'row',
      gap: 16,
      children: columns.map((column) => ({
        width: 'flex',
        node: {
          kind: 'stack',
          gap: 1,
          children: column.map<Node>((entry, i) => ({
            kind: 'text',
            text: entry.value,
            style: {
              color: look.muted,
              fontSize: scale(size, 0.72),
              // A column's head prints bold until the section chooses weights
              // itself; a workshop-defined line is a detail, never a head.
              bold:
                explicitBold(section, entry.id) ??
                (autoEmphasis(section) && i === 0 && !isCustomFieldId(entry.id)),
            },
          })),
        },
      })),
    })
  }
  const note = fields.includes('footer_note') ? data.fields.footer_note : ''
  if (data.branding) {
    // The workshop's own closing line stays on its own row, so the mark below
    // it reads as a signature on the sheet rather than a tail on their
    // sentence. The footer is where the mark lives (see brandingHome): it
    // repeats on every sheet, and the header and totals leave it out, since
    // three mentions on a customer's invoice read as an advert, not a credit.
    if (note) {
      children.push({
        kind: 'text',
        text: note,
        style: { color: look.muted, fontSize: scale(size, 0.78), align: 'center' },
      })
    }
    children.push(brandingMarkRow(data.branding.logoDataUri, data, look.muted, theme.primary, size))
  } else if (note) {
    children.push({
      kind: 'text',
      text: note,
      style: { color: look.muted, fontSize: scale(size, 0.78), align: 'center' },
    })
  }

  return {
    kind: 'stack',
    id: section.id,
    gap: 6,
    style: { borderColor: look.border || theme.accent, borderWidth: 0 },
    children,
  }
}

/** The block for one section, or nothing when the section draws nothing. */
function blockFor(
  section: InvoiceSection,
  theme: DocumentTheme,
  data: DocumentData,
  width: number,
  documentType: LayoutDocumentType
): Node | null {
  switch (section.id) {
    case 'header':
      return letterhead(section, theme, data)
    case 'slogan':
      return sloganBlock(section, theme, data)
    case 'vehicle':
      return vehicleBlock(section, theme, data, width, documentType)
    case 'customer':
    case 'service':
    case 'general':
      return panel(section, theme, data, sectionFields(section, documentType), undefined, width)
    case 'document_title':
      return documentTitle(section, theme, data, width)
    case 'items_table':
      return itemsTable(section, theme, data, width)
    case 'parts_table':
      return partsTable(section, theme, data, width)
    case 'labor_table':
      return laborTable(section, theme, data, width)
    case 'findings':
      return findingsBlock(section, theme, data)
    case 'equipment':
      return equipmentBlock(section, theme, data)
    case 'totals':
      return totals(section, theme, data)
    case 'notes':
      return notesBlock(section, theme, data)
    case 'attached_documents':
      return attachedDocumentsBlock(section, theme, data)
    case 'warranty':
      return warrantyBlock(section, theme, data)
    case 'bank_account':
      return paymentBlock(section, theme, data)
    case 'telegram_qr':
      return telegramBlock(section, theme, data)
    case 'footer':
      return footer(section, theme, data)
    // The work order's own sections.
    case 'job_details':
      return panel(section, theme, data, sectionFields(section), undefined, width)
    case 'job_qr':
      return jobQrBlock(section, theme, data)
    case 'concerns':
      return concernsBlock(section, theme, data)
    case 'job_description':
      return proseBlock(
        section,
        theme,
        label(data, 'workRequested', 'Work requested'),
        data.workOrder?.description?.html
      )
    case 'work_checklist':
      return checklistBlock(section, theme, data)
    // The certificate's own sections; see certificateBlocks.ts.
    case 'result':
      return resultBlock(section, theme, data)
    case 'test_details':
      return testDetailsBlock(section, theme, data)
    case 'defects':
      return defectsBlock(section, theme, data)
    case 'results_table':
      return resultsTableBlock(section, theme, data)
    case 'inspection_photos':
      return inspectionPhotosBlock(section, theme, data)
    // Every document's; see signatureBlock.ts.
    case 'signature':
      return signatureBlock(section, theme, data)
    // A certificate's and a work order's; see conditionMapBlock.ts.
    case 'condition_map':
      return conditionMapBlock(section, theme, data, width)
    default:
      return null
  }
}

/** The "Powered by Torqvoice" line as the foot of a sheet prints it. */
function brandingMarkRow(
  logoDataUri: string,
  data: DocumentData,
  muted: string | undefined,
  primary: string,
  size: number
): Node {
  return {
    kind: 'row',
    gap: 4,
    justify: 'center',
    align: 'center',
    children: [
      {
        node: {
          kind: 'text',
          text: label(data, 'poweredBy', 'Powered by'),
          style: { color: muted, fontSize: scale(size, 0.9) },
        },
      },
      { node: { kind: 'image', src: logoDataUri, maxWidth: 22, maxHeight: 22 } },
      {
        node: {
          kind: 'text',
          text: 'Torqvoice',
          style: { color: primary, fontSize: scale(size, 1.35), bold: true },
        },
      },
    ],
  }
}

/** The id of the block that carries the mark when the footer cannot. */
export const BRANDING_BLOCK_ID = 'branding'

type BrandingHome = 'footer' | typeof BRANDING_BLOCK_ID | null

/**
 * Where the "Powered by Torqvoice" mark prints: once on every sheet.
 *
 * The header, the totals and the footer each used to print it, so page one
 * of an invoice carried it three times. The footer is the place when it
 * repeats: shown, and pinned to the foot of every sheet. A footer the layout
 * hides, or one placed by hand on one page, does not repeat, and nor do the
 * header and the totals; the mark then gets a block of its own at the foot
 * of every sheet, and the workshop's own sections stay where they were put.
 * Whether a sheet carries the mark at all is decided before this, by
 * whoever passes `branding` (licensing).
 */
export function brandingHome(
  sections: InvoiceSection[],
  data: DocumentData,
  anchors: Record<string, unknown> = {}
): BrandingHome {
  if (!data.branding) return null
  const footerRepeats = sections.some((s) => s.id === 'footer' && s.visible) && !anchors.footer
  return footerRepeats ? 'footer' : BRANDING_BLOCK_ID
}

/** The data a section is built from: the mark only for the section that prints it. */
function dataFor(sectionId: string, data: DocumentData, home: BrandingHome): DocumentData {
  return data.branding && sectionId !== home ? { ...data, branding: undefined } : data
}

export function buildDocumentSpec(
  layout: InvoiceLayoutConfig,
  theme: DocumentTheme,
  input: DocumentData
): DocumentSpec {
  const framed = theme.headerStyle === 'framed'
  // What this document calls itself, resolved once for the whole sheet: the
  // workshop's own word when they have written one, the app's translated name
  // otherwise. Every block that prints the title reads it here, so a sheet
  // whose letterhead carries the title cannot disagree with the title strip.
  const titleText = layout.sections.find((s) => s.id === 'document_title')?.text?.trim()
  const data = titleText ? { ...input, meta: { ...input.meta, title: titleText } } : input
  const anchors = layout.anchors ?? {}
  const documentType = layoutDocumentType(layout)
  const contentWidth =
    595 - (framed ? FRAMED.padLeft + FRAMED.railWidth + theme.margin : theme.margin * 2)

  const blocks: Block[] = []
  const ordered = [...layout.sections].sort((a, b) => a.order - b.order)

  // Only the default placement rides the band; a letterhead somebody dragged
  // elsewhere leaves the band at its usual height.
  const headerSection = ordered.find((s) => s.id === 'header' && s.visible)
  const home = brandingHome(ordered, data, anchors)
  const bandHeight =
    framed && headerSection && !anchors.header
      ? framedBandHeight(headerSection, theme, dataFor('header', data, home))
      : FRAMED.bandHeight
  const framedTop = bandHeight + FRAMED_BAND_GAP

  const push = (section: InvoiceSection, placementOverride?: Placement, synthetic?: boolean) => {
    const anchor = anchors[section.id]
    // The width the block is laid out at, for a block that sizes a part of
    // itself to it: the anchor's own, or its lane less its margins.
    const blockWidth =
      anchor?.width ??
      (section.column ? (contentWidth - BLOCK_GAP) / 2 : contentWidth) -
        (section.style?.marginLeft ?? 0) -
        (section.style?.marginRight ?? 0)
    const content = blockFor(
      section,
      theme,
      dataFor(section.id, data, home),
      blockWidth,
      documentType
    )
    if (!content) return

    const placement: Placement =
      placementOverride ??
      (anchor
        ? { mode: 'anchored', anchor }
        : // A printed footer is held against the foot of the sheet, not left
          // to wherever the text above it happens to end.
          section.id === 'footer'
          ? { mode: 'pinned', edge: 'bottom' }
          : { mode: 'flow', order: section.order, column: section.column })

    const look = lookOf(section, theme)
    // The room a section keeps around itself. Zero everywhere means none, and
    // the block carries nothing.
    const s = section.style
    const margin =
      s?.marginTop || s?.marginRight || s?.marginBottom || s?.marginLeft
        ? {
            top: s.marginTop ?? 0,
            right: s.marginRight ?? 0,
            bottom: s.marginBottom ?? 0,
            left: s.marginLeft ?? 0,
          }
        : undefined
    blocks.push({
      id: section.id,
      label: section.id.replace(/_/g, ' '),
      synthetic,
      placement,
      margin,
      // Set on the block so every line inside inherits it.
      text: {
        color: look.text,
        fontFamily: look.fontFamily,
        fontSize: look.fontSize,
      },
      content,
    })
  }

  for (const section of ordered) {
    if (!section.visible) continue
    // A classic letterhead already prints the number and the dates, so the
    // title block would say them twice.
    if (section.id === 'document_title' && theme.classic) continue
    // The framed letterhead lives on the band the chrome paints, so unless a
    // hand placement says otherwise it is anchored there rather than flowed.
    if (section.id === 'header' && framed && !anchors.header) {
      push(section, {
        mode: 'anchored',
        anchor: {
          x: theme.frameSide === 'left' ? FRAMED.padLeft + FRAMED.railWidth : theme.margin,
          y: 14,
          width: contentWidth,
          page: 1,
        },
      })
      continue
    }
    push(section)
  }

  if (home === BRANDING_BLOCK_ID && data.branding) {
    blocks.push({
      id: BRANDING_BLOCK_ID,
      label: 'branding',
      synthetic: true,
      placement: { mode: 'pinned', edge: 'bottom' },
      text: { color: theme.text, fontFamily: theme.fontFamily, fontSize: theme.fontSize },
      content: {
        kind: 'stack',
        id: BRANDING_BLOCK_ID,
        children: [
          brandingMarkRow(
            data.branding.logoDataUri,
            data,
            theme.muted,
            theme.primary,
            theme.fontSize
          ),
        ],
      },
    })
  }

  return {
    page: {
      width: 595,
      height: 842,
      margin: framed
        ? {
            top: framedTop,
            bottom: theme.margin,
            left: theme.frameSide === 'left' ? FRAMED.padLeft + FRAMED.railWidth : theme.margin,
            right: theme.frameSide === 'right' ? FRAMED.padLeft + FRAMED.railWidth : theme.margin,
          }
        : {
            top: theme.margin,
            right: theme.margin,
            bottom: theme.margin,
            left: theme.margin,
          },
      background: theme.background,
      text: theme.text,
      muted: theme.muted,
      accent: theme.accent,
      fontFamily: theme.fontFamily,
      fontSize: theme.fontSize,
    },
    frame: framed
      ? {
          side: theme.frameSide,
          railWidth: FRAMED.railWidth,
          bandHeight,
          color: theme.primary,
          borderColor: theme.frameBorderColor,
          shadow: theme.frameShadow,
          radius: theme.frameRadius,
        }
      : undefined,
    blocks,
  }
}
