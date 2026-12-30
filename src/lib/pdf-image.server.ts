import 'server-only'

import { isPrintableImage } from '@/features/invoices/Lib/printableImage'

/** The same bound the upload pipeline keeps (lib/image-upload.server.ts). */
const MAX_INPUT_PIXELS = 40_000_000

/** Wide enough for a photo to stay sharp across half a printed page. */
const PRINT_PHOTO_SIDE = 1600

const DATA_URI = /^data:([^;,]+);base64,([\s\S]*)$/

/**
 * A logo the PDF renderer can draw. It reads PNG and JPEG only, while a logo
 * may be uploaded as WebP, and what it cannot read it leaves out without a
 * word: the document came out with neither logo nor name. Anything else is
 * redrawn as PNG, which keeps a see-through background. A file that is no
 * picture at all gives nothing, and the document prints without a logo.
 */
export async function printableLogo(dataUri: string | undefined): Promise<string | undefined> {
  const match = dataUri ? DATA_URI.exec(dataUri) : null
  if (!match) return undefined
  const bytes = Buffer.from(match[2], 'base64')
  if (isPrintableImage(bytes, match[1])) return dataUri
  try {
    // Loaded here: sharp is native, and a machine where it will not load
    // still has to print.
    const sharp = (await import('sharp')).default
    const png = await sharp(bytes, { failOn: 'error', limitInputPixels: MAX_INPUT_PIXELS })
      .png()
      .toBuffer()
    return `data:image/png;base64,${png.toString('base64')}`
  } catch {
    return undefined
  }
}

/**
 * A photo as the PDF renderer can draw it: the file itself when it is an
 * intact PNG or JPEG, a JPEG redrawn from it when it is another kind of
 * picture (a WebP), and null when it cannot be read. The caller then lists
 * the file by name.
 */
export async function printablePhoto(bytes: Buffer, fileType: string): Promise<string | null> {
  if (isPrintableImage(bytes, fileType)) {
    return `data:${fileType};base64,${bytes.toString('base64')}`
  }
  try {
    const { compressPhoto } = await import('@/lib/image-upload.server')
    const photo = await compressPhoto(bytes, PRINT_PHOTO_SIDE)
    return `data:image/jpeg;base64,${photo.data.toString('base64')}`
  } catch {
    return null
  }
}
