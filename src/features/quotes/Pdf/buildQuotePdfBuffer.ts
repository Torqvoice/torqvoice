/**
 * The one place a quote becomes a PDF.
 *
 * Three things hand this document to somebody: the workshop's download (and
 * the preview behind it), the public link a customer opens, and the copy
 * attached to an email. They have to be the same document, and they were not.
 * The two routes each assembled two hundred near-identical lines, and the
 * email built its own thin version: no print labels, so the customer's copy
 * said "Labor" where the others said "Labor & Services" and "Unit price" where
 * they said "Unit Price", and no Torqvoice mark at all.
 *
 * What the sheet says is the quote's own rows; what is added here is not part
 * of it: the reader's translations, the workshop's palette and layout, its
 * logo, the mark, and the quote's own files — printed as a gallery and
 * appended whole where they are PDFs.
 */

import { readFile } from 'node:fs/promises'
import { renderToBuffer } from '@react-pdf/renderer'
import { pdfFontsReady } from '@/features/vehicles/Components/invoice-pdf/fonts'
import { PDFDocument } from 'pdf-lib'
import React from 'react'
import { documentLogoPath } from '@/features/invoice-designer/Lib/documentLogo'
import { QuotePDF } from '@/features/quotes/Components/QuotePDF'
import { canAppendPdf } from '@/lib/pdf-attachment'
import { printableLogo, printablePhoto } from '@/lib/pdf-image.server'
import { resolveUploadPath } from '@/lib/resolve-upload-path'
import { assembleQuotePrint, quoteNumberOf } from './assembleQuotePrint'
import { uniqueFiles } from '@/lib/unique-files'

export { quoteNumberOf }

/** The workshop's own document logo, as bytes the renderer can draw. */
async function logoDataUriFor(settingsMap: Record<string, string>): Promise<string | undefined> {
  const logoPath = documentLogoPath(settingsMap, 'quote')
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

/**
 * Renders one quote, whoever is asking for it. The caller decides that the
 * requester may see it; this only checks that it exists.
 */
export async function buildQuotePdfBuffer(
  quoteId: string,
  organizationId: string,
  locale: string
): Promise<{ buffer: Uint8Array; filename: string } | null> {
  const assembly = await assembleQuotePrint(quoteId, organizationId, locale)
  if (!assembly) return null
  const { quote, settingsMap } = assembly

  // The quote's own files: photographs printed as a gallery, PDFs appended
  // whole, and anything else listed by name.
  const imageAttachments: { fileName: string; dataUri: string; description?: string }[] = []
  const otherAttachments: { fileName: string; fileType: string }[] = []
  const pdfAttachments: { fileName: string; buffer: Buffer }[] = []

  const attachments = uniqueFiles(quote.attachments.filter((att) => att.includeInInvoice !== false))

  for (const att of attachments) {
    try {
      const bytes = await readFile(resolveUploadPath(att.fileUrl))
      if (att.fileType.startsWith('image/')) {
        // One photo the renderer cannot read must not cost the whole quote:
        // it is redrawn when it can be, and otherwise listed by name.
        const dataUri = await printablePhoto(bytes, att.fileType)
        if (dataUri) {
          imageAttachments.push({
            fileName: att.fileName,
            dataUri,
            description: att.description || undefined,
          })
        } else {
          otherAttachments.push({ fileName: att.fileName, fileType: att.fileType })
        }
      } else if (att.fileType === 'application/pdf' && (await canAppendPdf(bytes))) {
        pdfAttachments.push({ fileName: att.fileName, buffer: bytes })
      } else {
        otherAttachments.push({ fileName: att.fileName, fileType: att.fileType })
      }
    } catch {
      otherAttachments.push({ fileName: att.fileName, fileType: att.fileType })
    }
  }

  const element = React.createElement(QuotePDF, {
    ...assembly.input,
    logoDataUri: await printableLogo(await logoDataUriFor(settingsMap)),
    imageAttachments,
    otherAttachments,
    pdfAttachmentNames: pdfAttachments.map((att) => att.fileName),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  }) as any

  await pdfFontsReady()
  const rendered = await renderToBuffer(element)
  return {
    buffer: pdfAttachments.length > 0 ? await appendPdfs(rendered, pdfAttachments) : rendered,
    filename: `${quoteNumberOf(quote)}.pdf`,
  }
}

/** The quote, with each attached PDF's pages after it. Unreadable ones are skipped. */
async function appendPdfs(
  rendered: Uint8Array,
  attached: { fileName: string; buffer: Buffer }[]
): Promise<Uint8Array> {
  const merged = await PDFDocument.load(rendered)
  for (const att of attached) {
    try {
      const document = await PDFDocument.load(att.buffer)
      const pages = await merged.copyPages(document, document.getPageIndices())
      for (const page of pages) merged.addPage(page)
    } catch {
      // A file that will not open is left out rather than taking the quote with it.
    }
  }
  return merged.save()
}
