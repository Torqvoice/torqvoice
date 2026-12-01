import {
  type CertificatePrintInput,
  certificateDocumentData,
} from '@/features/inspections/Pdf/buildCertificatePrint'
import type { InvoiceLayoutConfig } from '@/features/settings/Schema/invoiceLayoutSchema'
import type { DesignerTemplate } from '../Components/types'
import { type InvoicePrintInput, invoiceDocumentData } from '../Pdf/buildInvoicePrint'
import { type QuotePrintInput, quoteDocumentData } from '../Pdf/buildQuotePrint'
import { withUnassignedCustomFields } from '../Pdf/unassignedCustomFields'
import type { DocumentData } from '../Spec/buildSpec'
import type { DesignerRecordType } from './designerAccess'
import { fadedPhotoPreview } from './fadedPhotoPreview'
import { withOrgNumberLabel } from './labelOverrides'
import { vehicleBlockTone } from './vehiclePhoto'

/**
 * A real document on the designer's canvas: the print builders' own content,
 * worked out again for whichever layout and look the canvas has, so what is
 * switched on, moved or recoloured follows as it does on paper.
 */

/** Everything the document says, as its print builder takes it. No look. */
export type DesignerRecordContent =
  | { type: 'invoice'; input: InvoicePrintInput }
  | { type: 'quote'; input: QuotePrintInput }
  | { type: 'certificate'; input: CertificatePrintInput }

/** The document the designer was opened with. */
export interface DesignerRecord {
  type: DesignerRecordType
  id: string
  number: string
  customer: string | null
  /** It keeps the look it went out with, whatever Save does. */
  locked: boolean
  /**
   * Where "back" goes: its own page in the app. Never the share page, which is
   * the customer's and whose only way on is into the designer again.
   */
  backPath: string
  /** The saved design it resolves to today, or null for the workshop default. */
  design: { id: string; name: string } | null
  /**
   * Set when a locked invoice's look can be changed by this person.
   * `designId` is the invoice's own choice, handed back as it is so that
   * updating the look never pins an invoice to a design or unpins it.
   */
  update: { designId: string | null } | null
  content: DesignerRecordContent
}

export function recordDocument(
  content: DesignerRecordContent,
  layout: InvoiceLayoutConfig,
  template: DesignerTemplate,
  canvas: { logoUrl?: string; orgNumberLabel?: string }
): { layout: InvoiceLayoutConfig; data: DocumentData } {
  const logoDataUri = canvas.logoUrl || undefined

  if (content.type === 'certificate') {
    return { layout, data: certificateDocumentData({ ...content.input, logoDataUri }, layout) }
  }

  // The photo travels once, sharp; the faded form is worked out for the inks
  // this layout and template print over it.
  const beside = content.input.data.vehiclePhoto?.beside
  const vehiclePhoto = beside && {
    beside,
    faded: fadedPhotoPreview(beside, vehicleBlockTone(layout, template)),
  }
  const labels = withOrgNumberLabel(content.input.labels ?? {}, canvas.orgNumberLabel)

  if (content.type === 'quote') {
    const input = content.input
    const placed = withUnassignedCustomFields(layout, input.customFields)
    return {
      layout: placed,
      data: quoteDocumentData(
        { ...input, data: { ...input.data, vehiclePhoto }, labels, logoDataUri },
        placed
      ),
    }
  }
  const input = content.input
  const placed = withUnassignedCustomFields(layout, input.data.customFields)
  return {
    layout: placed,
    data: invoiceDocumentData(
      { ...input, data: { ...input.data, vehiclePhoto }, labels, logoDataUri },
      placed
    ),
  }
}
