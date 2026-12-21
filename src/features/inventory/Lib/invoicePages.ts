import { MAX_INVOICE_PAGES, MAX_INVOICE_TEXT } from './supplierInvoice'

/**
 * Turns what a person picked, photos or PDFs, into the JPEG pages the invoice
 * reader takes.
 *
 * PDFs are drawn here in the browser: not every AI provider takes one, all of
 * them take pictures, and the server is spared opening a stranger's file. The
 * text inside a PDF goes along, because its digits are exact.
 */

export interface InvoicePages {
  pages: Blob[]
  text: string
}

export class TooManyPagesError extends Error {
  constructor() {
    super('Too many pages')
    this.name = 'TooManyPagesError'
  }
}

/** Sharp enough for the small print of an A4 page, and no more than models look at. */
const LONG_EDGE = 2000
const JPEG_QUALITY = 0.85

const isPdf = (file: File) =>
  file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')

function toJpeg(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Could not read image'))),
      'image/jpeg',
      JPEG_QUALITY
    )
  })
}

function canvasOf(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width))
  canvas.height = Math.max(1, Math.round(height))
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas not available')
  // JPEG has no transparency: what is clear in a PNG would print black.
  context.fillStyle = 'white'
  context.fillRect(0, 0, canvas.width, canvas.height)
  return { canvas, context }
}

async function photoPage(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file)
  try {
    const image = new window.Image()
    image.src = url
    await image.decode()
    const scale = Math.min(1, LONG_EDGE / Math.max(image.naturalWidth, image.naturalHeight))
    const { canvas, context } = canvasOf(image.naturalWidth * scale, image.naturalHeight * scale)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    return await toJpeg(canvas)
  } finally {
    URL.revokeObjectURL(url)
  }
}

async function pdfPages(file: File, room: number): Promise<InvoicePages> {
  // Loaded when the first PDF is picked: it is a large library, and most
  // visits to these pages never need it.
  const { getDocumentProxy } = await import('unpdf')
  const pdf = await getDocumentProxy(new Uint8Array(await file.arrayBuffer()))
  try {
    if (pdf.numPages > room) throw new TooManyPagesError()
    const pages: Blob[] = []
    let text = ''
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number)
      const size = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({ scale: LONG_EDGE / Math.max(size.width, size.height) })
      const { canvas, context } = canvasOf(viewport.width, viewport.height)
      await page.render({ canvas, canvasContext: context, viewport }).promise
      pages.push(await toJpeg(canvas))
      const content = await page.getTextContent()
      for (const item of content.items) {
        if ('str' in item) text += item.str + (item.hasEOL ? '\n' : ' ')
      }
      text += '\n'
    }
    return { pages, text }
  } finally {
    await pdf.loadingTask.destroy()
  }
}

export async function invoicePages(files: readonly File[]): Promise<InvoicePages> {
  const pages: Blob[] = []
  let text = ''
  for (const file of files) {
    const room = MAX_INVOICE_PAGES - pages.length
    if (room <= 0) throw new TooManyPagesError()
    if (isPdf(file)) {
      const read = await pdfPages(file, room)
      pages.push(...read.pages)
      text += read.text
    } else {
      pages.push(await photoPage(file))
    }
  }
  return { pages, text: text.trim().slice(0, MAX_INVOICE_TEXT) }
}
