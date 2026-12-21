import { type NextRequest, NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/get-auth-context'
import { getCachedMembership } from '@/lib/cached-session'
import { hasPermission, PermissionAction, PermissionSubject } from '@/lib/permissions'
import { rateLimit } from '@/lib/rate-limit'
import { isDemoMode } from '@/lib/demo'
import { db } from '@/lib/db'
import type { FeatureGatedError } from '@/lib/features'
import {
  findReceivedInvoice,
  scanSupplierInvoice,
  UnreadableInvoiceError,
} from '@/features/inventory/Lib/supplierInvoiceScan.server'
import {
  MAX_INVOICE_PAGE_BYTES,
  MAX_INVOICE_PAGES,
  MAX_INVOICE_TEXT,
} from '@/features/inventory/Lib/supplierInvoice'

export const maxDuration = 300
export const dynamic = 'force-dynamic'

/** `code` is what the dialog words in the person's language; `error` is for the log and the API. */
function refuse(status: number, code: string, error: string) {
  return NextResponse.json({ code, error }, { status })
}

/**
 * Reads a supplier's invoice into part lines. A route and not an action
 * because several pages are more than an action's body may hold.
 *
 * The pages are held in memory for the length of the request, sent to the AI
 * provider the workshop uses, and not kept.
 */
export async function POST(request: NextRequest) {
  const limited = rateLimit(request, { limit: 20, windowMs: 60_000 })
  if (limited) return limited

  const ctx = await getAuthContext()
  if (!ctx) return refuse(401, 'failed', 'Unauthorized')
  // The demo runs on real provider credentials.
  if (isDemoMode) return refuse(403, 'demo', 'Not available on the demo')
  const { organizationId } = ctx

  let form: FormData
  try {
    form = await request.formData()
  } catch {
    return refuse(400, 'failed', 'Expected the pages of an invoice')
  }

  // Bought for a job, or for the shelf: each needs its own permission, the
  // same as adding the lines by hand.
  const forStock = form.get('target') === 'stock'
  const membership = ctx.isSuperAdmin ? null : await getCachedMembership(ctx.userId)
  const permissions = membership?.customRole?.permissions ?? []
  const may = (action: PermissionAction, subject: PermissionSubject) =>
    ctx.isAdmin || ctx.isSuperAdmin || hasPermission(permissions, { action, subject })
  const allowed = forStock
    ? may(PermissionAction.CREATE, PermissionSubject.INVENTORY) &&
      may(PermissionAction.UPDATE, PermissionSubject.INVENTORY)
    : may(PermissionAction.UPDATE, PermissionSubject.SERVICES)
  if (!allowed) return refuse(403, 'forbidden', 'Insufficient permissions')

  const files = form.getAll('pages')
  const pages: File[] = files.filter((file) => file instanceof File)
  if (pages.length === 0 || pages.length !== files.length) {
    return refuse(400, 'failed', 'Expected the pages of an invoice')
  }
  if (pages.length > MAX_INVOICE_PAGES) return refuse(413, 'tooManyPages', 'Too many pages')
  if (pages.some((page) => page.type !== 'image/jpeg')) {
    return refuse(415, 'failed', 'Expected JPEG pages')
  }
  if (pages.some((page) => page.size === 0 || page.size > MAX_INVOICE_PAGE_BYTES)) {
    return refuse(413, 'failed', 'A page is too large')
  }
  const pdfText = form.get('text')

  try {
    const invoice = await scanSupplierInvoice({
      organizationId,
      pages: await Promise.all(
        pages.map(
          async (page) =>
            `data:image/jpeg;base64,${Buffer.from(await page.arrayBuffer()).toString('base64')}`
        )
      ),
      pdfText: typeof pdfText === 'string' ? pdfText.slice(0, MAX_INVOICE_TEXT) : '',
      includedAi: form.get('includedAi') === 'true',
      matchStock: may(PermissionAction.READ, PermissionSubject.INVENTORY),
    })
    const received = forStock
      ? await findReceivedInvoice(db, organizationId, invoice.invoiceNumber)
      : null
    return NextResponse.json({ invoice, received })
  } catch (error) {
    // By name, as `withAuth` does: the plan or a daily limit said no.
    if (error instanceof Error && error.name === 'FeatureGatedError') {
      const { feature, limit, message } = error as FeatureGatedError
      return NextResponse.json(
        { code: 'gated', error: message, gated: { feature, limit } },
        { status: 403 }
      )
    }
    if (error instanceof UnreadableInvoiceError) return refuse(422, 'unreadable', error.message)
    console.error('[supplier-invoice] scan failed:', error)
    // The provider's failure, already worded for whoever asked (aiFailure).
    return refuse(502, 'provider', error instanceof Error ? error.message : 'Could not be read')
  }
}
