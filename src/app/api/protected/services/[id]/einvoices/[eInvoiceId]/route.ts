import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/get-auth-context'
import { getCachedMembership } from '@/lib/cached-session'
import { db } from '@/lib/db'
import { hasPermission, PermissionAction, PermissionSubject } from '@/lib/permissions'

/**
 * An e-invoice or e-credit note of a job, as the XML that went to the buyer:
 * the stored copy, byte for byte, never built again. Readable by whoever may
 * read the job, as its status lines are (getJobEInvoices).
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string; eInvoiceId: string }> }
) {
  const ctx = await getAuthContext()
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const membership = ctx.isAdmin ? null : await getCachedMembership(ctx.userId)
  const allowed =
    ctx.isAdmin ||
    hasPermission(membership?.customRole?.permissions ?? [], {
      action: PermissionAction.READ,
      subject: PermissionSubject.SERVICES,
    })
  if (!allowed) return NextResponse.json({ error: 'Insufficient permissions' }, { status: 403 })

  const { id, eInvoiceId } = await params
  const row = await db.eInvoice.findFirst({
    where: { id: eInvoiceId, serviceRecordId: id, organizationId: ctx.organizationId },
    select: { number: true, kind: true, xml: true },
  })
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const name = `${row.kind === 'creditNote' ? 'credit-note' : 'invoice'}-${row.number}`.replace(
    /[^A-Za-z0-9._-]+/g,
    '-'
  )
  return new NextResponse(row.xml, {
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Content-Disposition': `attachment; filename="${name}.xml"`,
      'Cache-Control': 'private, no-store',
    },
  })
}
