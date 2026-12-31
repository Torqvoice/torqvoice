import { PDFDocument } from 'pdf-lib'

/**
 * Whether an attached PDF's pages can be put behind a document. One with a
 * password on it cannot, nor one that was cut short: the document then names
 * the file without promising pages that are not there.
 */
export async function canAppendPdf(bytes: Uint8Array): Promise<boolean> {
  try {
    return (await PDFDocument.load(bytes)).getPageCount() > 0
  } catch {
    return false
  }
}
