import { publishEvent } from '@/lib/audit'

/**
 * A work order given another time, technician or bay on the board, told to
 * whatever follows work orders: the calendar moves its event, webhooks hear
 * it. The same event the work order page sends, without the audit row: a
 * morning of rearranging would bury the rest of the log.
 */
export function announceJobChanged(
  ctx: { userId: string; organizationId: string },
  serviceRecordId: string
): void {
  void publishEvent(ctx, {
    action: 'service.update',
    entity: 'ServiceRecord',
    entityId: serviceRecordId,
    details: { key: 'service_update', params: { ref: serviceRecordId } },
    metadata: { serviceRecordId, via: 'work-board' },
  })
}
