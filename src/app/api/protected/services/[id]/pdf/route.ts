import { NextResponse } from 'next/server'
import { resolveDocumentLocale } from '@/i18n/locale-from-request'
import { getAuthContext } from '@/lib/get-auth-context'
import { db } from '@/lib/db'
import { readFile } from 'fs/promises'
import { PDFDocument } from 'pdf-lib'
import { resolveUploadPath } from '@/lib/resolve-upload-path'
import { markInvoiceIssued } from '@/features/onboarding/Lib/markInvoiceIssued'
import { assembleInvoicePrint, invoiceNumberOf } from '@/features/invoices/Lib/assembleInvoicePrint'
import { renderInvoicePdf } from '@/features/invoices/Pdf/buildInvoicePdfBuffer'
import { canAppendPdf } from '@/lib/pdf-attachment'
import { printablePhoto } from '@/lib/pdf-image.server'
import { contentDisposition } from '@/lib/content-disposition'
import { uniqueFiles } from '@/lib/unique-files'

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await getAuthContext()

    if (!ctx) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { id } = await params

    const owned = await db.serviceRecord.findFirst({
      where: { id, organizationId: ctx.organizationId },
      select: { id: true },
    })
    if (!owned) {
      return NextResponse.json({ error: 'Record not found' }, { status: 404 })
    }

    // What the sheet says: an issued invoice from its snapshots, a draft
    // from live rows. Everything below adds what is not part of the document.
    const assembly = await assembleInvoicePrint(owned.id)
    if (!assembly) {
      return NextResponse.json({ error: 'Record not found' }, { status: 404 })
    }
    const { record } = assembly

    // Getting-started checklist: a downloaded invoice leaves no other trace
    // in the data, so record it here. Best-effort, never blocks the PDF.
    void markInvoiceIssued(ctx.organizationId, ctx.userId, record.id)

    // The workshop's language, the one the customer receives it in.
    const locale = await resolveDocumentLocale(ctx.organizationId)

    // Load image attachments as base64 data URIs for PDF embedding
    const imageAttachments: { fileName: string; dataUri: string; description?: string }[] = []
    const otherAttachments: { fileName: string; fileType: string }[] = []
    const pdfAttachments: { fileName: string; buffer: Buffer }[] = []

    // Only include attachments marked for invoice, each file once
    const uniqueAttachments = uniqueFiles(
      record.attachments.filter((att) => att.includeInInvoice !== false)
    )

    for (const att of uniqueAttachments) {
      if (att.fileType.startsWith('image/')) {
        try {
          const filePath = resolveUploadPath(att.fileUrl)
          const buffer = await readFile(filePath)
          // A file the renderer cannot decode throws inside its own stream,
          // where this try cannot reach it: the request then never answers at
          // all. Checked first, redrawn when the file is another kind of picture,
          // and listed rather than drawn if it cannot be read.
          const dataUri = await printablePhoto(buffer, att.fileType)
          if (!dataUri) {
            otherAttachments.push({ fileName: att.fileName, fileType: att.fileType })
          } else {
            imageAttachments.push({
              fileName: att.fileName,
              dataUri,
              description: att.description || undefined,
            })
          }
        } catch {
          otherAttachments.push({ fileName: att.fileName, fileType: att.fileType })
        }
      } else if (att.fileType === 'application/pdf') {
        try {
          const filePath = resolveUploadPath(att.fileUrl)
          const buffer = await readFile(filePath)
          if (await canAppendPdf(buffer)) {
            pdfAttachments.push({ fileName: att.fileName, buffer })
          } else {
            otherAttachments.push({ fileName: att.fileName, fileType: att.fileType })
          }
        } catch {
          otherAttachments.push({ fileName: att.fileName, fileType: att.fileType })
        }
      } else {
        otherAttachments.push({ fileName: att.fileName, fileType: att.fileType })
      }
    }

    const invoiceBuffer = await renderInvoicePdf(assembly, locale, {
      imageAttachments,
      otherAttachments,
      pdfAttachmentNames: pdfAttachments.map((a) => a.fileName),
    })

    const invoiceNum = invoiceNumberOf(record)

    // Merge attached PDF diagnostic reports into the invoice
    let finalBuffer: ArrayBuffer
    if (pdfAttachments.length > 0) {
      const mergedPdf = await PDFDocument.load(invoiceBuffer)
      for (const att of pdfAttachments) {
        try {
          const attachedPdf = await PDFDocument.load(att.buffer)
          const pages = await mergedPdf.copyPages(attachedPdf, attachedPdf.getPageIndices())
          for (const page of pages) {
            mergedPdf.addPage(page)
          }
        } catch {
          // Skip corrupted/unreadable PDFs silently
        }
      }
      const saved = await mergedPdf.save()
      finalBuffer = saved.buffer.slice(
        saved.byteOffset,
        saved.byteOffset + saved.byteLength
      ) as ArrayBuffer
    } else {
      finalBuffer = invoiceBuffer.buffer.slice(
        invoiceBuffer.byteOffset,
        invoiceBuffer.byteOffset + invoiceBuffer.byteLength
      ) as ArrayBuffer
    }

    return new NextResponse(finalBuffer, {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': contentDisposition('attachment', `${invoiceNum}.pdf`),
      },
    })
  } catch (error) {
    console.error('[PDF Generation] Error:', error)
    return NextResponse.json({ error: 'Failed to generate PDF' }, { status: 500 })
  }
}
