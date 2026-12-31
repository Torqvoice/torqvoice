import 'server-only'

import { readFile } from 'fs/promises'
import React from 'react'
import { type DocumentProps, renderToBuffer } from '@react-pdf/renderer'
import { pdfFontsReady } from '@/features/vehicles/Components/invoice-pdf/fonts'
import { printableLogo } from '@/lib/pdf-image.server'
import { resolveUploadPath } from '@/lib/resolve-upload-path'
import { templateConfigFromSource } from '@/features/invoice-designer/Lib/designSource'
import { documentLogoPath } from '@/features/invoice-designer/Lib/documentLogo'
import { CertificatePDF } from '../Components/CertificatePDF'
import { appendCertificateDocuments, certificateDocuments } from '../Lib/certificateDocuments'
import { loadInspectionOverviewPhotos, loadInspectionPhotos } from '../Lib/inspectionPhotos'
import { assembleCertificatePrint } from './assembleCertificatePrint'
import { vehicleName as vehicleNameOf } from '@/lib/vehicle-name'

export { certificateDesignSource, liveCertificateDesign } from './certificateDesign'

/**
 * The one place a designed certificate becomes a PDF, for the workshop's
 * download and the customer's link alike.
 *
 * Returns nothing when this inspection has no design to print from: no
 * snapshot frozen on it and no certificate layout saved in the designer. The
 * routes then print the built-in sheet, which is what every certificate was
 * before designs existed, so a workshop that never opens the designer sees
 * no change.
 */

async function logoDataUriFor(settingsMap: Record<string, string>): Promise<string | undefined> {
  const logoPath = documentLogoPath(settingsMap, 'certificate')
  if (!logoPath) return undefined
  try {
    const bytes = await readFile(resolveUploadPath(logoPath))
    const extension = logoPath.split('.').pop()?.toLowerCase() || 'png'
    const mime =
      {
        png: 'image/png',
        jpg: 'image/jpeg',
        jpeg: 'image/jpeg',
        webp: 'image/webp',
        svg: 'image/svg+xml',
      }[extension] || 'image/png'
    return `data:${mime};base64,${bytes.toString('base64')}`
  } catch {
    return undefined
  }
}

export async function buildCertificatePdfBuffer({
  inspectionId,
  organizationId,
  locale,
  audience,
  portalUrl,
}: {
  inspectionId: string
  organizationId: string
  locale: string
  /** The customer's copy carries only the name needed to say whose car it is. */
  audience: 'workshop' | 'customer'
  portalUrl?: string
}): Promise<{ body: ArrayBuffer; fileName: string } | null> {
  const assembly = await assembleCertificatePrint({
    inspectionId,
    organizationId,
    locale,
    audience,
    designedOnly: true,
  })
  if (!assembly?.source) return null
  const { inspection, settingsMap, source } = assembly

  // Photos are an enhancement; the certificate is the document.
  let itemPhotos: Awaited<ReturnType<typeof loadInspectionPhotos>>['photos'] = {}
  let overviewPhotos: Awaited<ReturnType<typeof loadInspectionOverviewPhotos>>['photos'] = []
  try {
    itemPhotos = (await loadInspectionPhotos(inspection.items)).photos
    overviewPhotos = (await loadInspectionOverviewPhotos(inspection.attachments)).photos
  } catch (error) {
    console.error('[Certificate PDF] Photo embedding failed, rendering without photos:', error)
  }
  const documents = certificateDocuments(inspection.attachments)

  const element = React.createElement(CertificatePDF, {
    ...assembly.input,
    logoDataUri: await printableLogo(await logoDataUriFor(settingsMap)),
    template: templateConfigFromSource(source),
    layoutConfig: templateConfigFromSource(source).layoutConfig,
    portalUrl,
    itemPhotos,
    overviewPhotos,
    attachedDocuments: documents.map((document) => document.fileName),
  }) as unknown as React.ReactElement<DocumentProps>
  await pdfFontsReady()
  const rendered = await renderToBuffer(element)
  const body = await appendCertificateDocuments(Buffer.from(rendered), documents)
  const vehicleName = vehicleNameOf(inspection.vehicle, '-')
  return { body, fileName: `Inspection-${vehicleName}.pdf` }
}
