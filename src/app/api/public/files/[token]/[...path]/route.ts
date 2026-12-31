import { NextRequest, NextResponse } from 'next/server'
import { shareLinkExpiredResponse } from '@/lib/share-link-route'
import { svgDownloadHeaders } from '@/lib/upload-url'
import { isSharedFile, resolveSharedFileToken } from '@/lib/shared-files.server'
import { open, readFile, stat } from 'fs/promises'
import path from 'path'
import { uploadsRoot } from '@/lib/upload-root'
import { parseByteRange } from '@/lib/byte-range'

const MIME_TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  avif: 'image/avif',
  pdf: 'application/pdf',
  csv: 'text/csv',
  txt: 'text/plain',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ token: string; path: string[] }> }
) {
  const { token, path: segments } = await params

  // Expected: [category, filename]
  if (segments.length !== 2) {
    return NextResponse.json({ error: 'Invalid path' }, { status: 400 })
  }

  const [category, filename] = segments

  // Every folder a shared document's images and attachments can live in. A
  // tire-hotel job's photos sat under its own folder, which this list did not
  // know, so its share link showed every image but those.
  const allowedCategories = [
    'vehicles',
    'inventory',
    'services',
    'logos',
    'quotes',
    'tire-hotel',
    'inspections',
    'documents',
  ]
  if (!allowedCategories.includes(category)) {
    return NextResponse.json({ error: 'Invalid category' }, { status: 400 })
  }

  // Prevent directory traversal
  if (filename.includes('..') || filename.includes('/') || filename.includes('\\')) {
    return NextResponse.json({ error: 'Invalid filename' }, { status: 400 })
  }

  // One lookup of the token answers both whether its link is still open and
  // which document's files it opens. A document's pictures close with its
  // link. A file the document does not show answers exactly as a missing one
  // does, so the route never says whether a name exists.
  const shared = await resolveSharedFileToken(token)
  if (shared.status === 'expired') return shareLinkExpiredResponse()
  if (shared.status !== 'open' || !(await isSharedFile(shared.document, category, filename))) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }
  const orgId = shared.document.organizationId
  const filePath = path.join(uploadsRoot(), orgId, category, filename)

  let size: number
  try {
    size = (await stat(filePath)).size
  } catch {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }

  const ext = filename.split('.').pop()?.toLowerCase() || ''
  if (ext === 'svg') {
    return new NextResponse(await readFile(filePath), {
      headers: svgDownloadHeaders('private, no-store'),
    })
  }

  // Never cached: a cache would keep serving the file after the link closed,
  // and a portal customer's file must not reach anyone else.
  const headers = {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, no-store',
    'X-Robots-Tag': 'noindex, nofollow',
  }

  // A video player asks for the piece it needs rather than the whole clip,
  // and an iPhone will not play one from a server that cannot answer that.
  const range = parseByteRange(request.headers.get('range'), size)
  if (range === 'unsatisfiable') {
    return new NextResponse(null, {
      status: 416,
      headers: { 'Content-Range': `bytes */${size}` },
    })
  }
  if (range) {
    const chunk = Buffer.alloc(range.end - range.start + 1)
    const handle = await open(filePath, 'r')
    try {
      await handle.read(chunk, 0, chunk.length, range.start)
    } finally {
      await handle.close()
    }
    return new NextResponse(chunk, {
      status: 206,
      headers: {
        ...headers,
        'Content-Range': `bytes ${range.start}-${range.end}/${size}`,
        'Content-Length': String(chunk.length),
      },
    })
  }

  return new NextResponse(await readFile(filePath), { headers })
}
