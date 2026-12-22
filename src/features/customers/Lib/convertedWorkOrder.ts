/**
 * The work order a request was turned into. The request has no column for it:
 * createWorkOrderFromRequest writes it as a line in the staff notes, which
 * the desk may have written more around.
 */
const WORK_ORDER_LINE = /Work Order: (\S+)/

/** The id of the work order these staff notes name, if they name one. */
export function convertedWorkOrderId(adminNotes: string | null): string | null {
  return adminNotes?.match(WORK_ORDER_LINE)?.[1] ?? null
}

/** The staff notes without that line, for a work order that is gone. */
export function withoutWorkOrder(adminNotes: string | null): string | null {
  return adminNotes?.replace(WORK_ORDER_LINE, '').trim() || null
}
