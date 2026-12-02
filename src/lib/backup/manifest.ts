/**
 * What a backup contains, in one place.
 *
 * The export route and the import route used to keep separate lists of
 * entities, and they drifted: the import accepted an upload category the
 * export never wrote, several tables were restored but never cleared, and ten
 * features shipped without ever reaching a backup. Both halves now read this
 * file, and a test compares it against the Prisma schema, so a new
 * organisation-scoped model fails the build until someone classifies it.
 *
 * Keys are part of the file format. Old backups carry the key they were
 * written with, so a key may be added but never renamed.
 */

export type BackupOption =
  | 'settings'
  | 'customers'
  | 'vehicles'
  | 'quotes'
  | 'inventory'
  | 'customFields'
  | 'technicians'
  | 'inspections'
  | 'auditLogs'
  | 'smsMessages'
  | 'scheduledMessages'
  | 'notifications'
  | 'tireHotel'
  | 'workshopConfig'

export interface BackupEntity {
  /** Prisma model name, spelled as in schema.prisma. */
  model: string
  /** Key under `data` in the backup file. Absent when the rows nest under a parent. */
  key?: string
  /** The export checkbox that includes it. */
  option: BackupOption
  /** Parent model, for rows carried inside another entity's tree. */
  nestedUnder?: string
  /**
   * How a restore treats existing rows.
   *
   * `replace` clears the organisation's rows first, which is what a restore
   * means for workshop records. `merge` leaves them and fills in what is
   * missing, for tables other records point at: clearing roles would strip
   * every member of the role they hold, since members are not in a backup.
   */
  restore: 'replace' | 'merge'
  /** Clearing order, lowest first. Children before the rows they point at. */
  clearOrder?: number
}

export const BACKUP_ENTITIES: readonly BackupEntity[] = [
  { model: 'AppSetting', key: 'settings', option: 'settings', restore: 'replace', clearOrder: 90 },
  // Named designs go with settings, which is where their default lives.
  // Cleared before settings and after everything that points at them.
  {
    model: 'DocumentDesign',
    key: 'documentDesigns',
    option: 'settings',
    restore: 'replace',
    clearOrder: 88,
  },
  // Email templates likewise: the setting that names the one in use is in
  // settings, so the rows travel with it.
  {
    model: 'EmailTemplate',
    key: 'emailTemplates',
    option: 'settings',
    restore: 'replace',
    clearOrder: 88,
  },
  // What issued invoices were issued with. Service records point at these
  // with Restrict, so they clear only after every service record has.
  {
    model: 'DocumentDesignSnapshot',
    key: 'documentDesignSnapshots',
    option: 'vehicles',
    restore: 'replace',
    clearOrder: 55,
  },
  {
    model: 'DocumentAssetSnapshot',
    key: 'documentAssetSnapshots',
    option: 'vehicles',
    restore: 'replace',
    clearOrder: 56,
  },
  { model: 'Customer', key: 'customers', option: 'customers', restore: 'replace', clearOrder: 80 },
  {
    model: 'CustomFieldDefinition',
    key: 'customFieldDefinitions',
    option: 'customFields',
    restore: 'replace',
    clearOrder: 60,
  },
  {
    model: 'InventoryPart',
    key: 'inventoryParts',
    option: 'inventory',
    restore: 'replace',
    clearOrder: 62,
  },
  { model: 'StockMovement', option: 'inventory', nestedUnder: 'InventoryPart', restore: 'replace' },
  { model: 'Vehicle', key: 'vehicles', option: 'vehicles', restore: 'replace', clearOrder: 50 },
  { model: 'ServiceRequest', option: 'vehicles', nestedUnder: 'Vehicle', restore: 'replace' },
  {
    model: 'VehicleInspectionStatus',
    option: 'vehicles',
    nestedUnder: 'Vehicle',
    restore: 'replace',
  },
  {
    model: 'ServiceRecord',
    key: 'counterSales',
    option: 'vehicles',
    restore: 'replace',
    clearOrder: 48,
  },
  { model: 'ServiceConcern', option: 'vehicles', nestedUnder: 'ServiceRecord', restore: 'replace' },
  { model: 'StatusReport', option: 'vehicles', nestedUnder: 'ServiceRecord', restore: 'replace' },
  { model: 'TimeEntry', option: 'vehicles', nestedUnder: 'ServiceRecord', restore: 'replace' },
  // Who is on a job besides its technician goes and comes back with the job.
  {
    model: 'ServiceRecordHelper',
    option: 'vehicles',
    nestedUnder: 'ServiceRecord',
    restore: 'replace',
  },
  // The e-invoices sent for a job, each with the XML the buyer received. They
  // are the workshop's copy of what is in the buyer's books, kept for years
  // (bokføringsloven § 13), so they travel with the job.
  { model: 'EInvoice', option: 'vehicles', nestedUnder: 'ServiceRecord', restore: 'replace' },
  {
    model: 'Reminder',
    key: 'orgReminders',
    option: 'vehicles',
    restore: 'replace',
    clearOrder: 52,
  },
  // The calendar's appointments and the alerts set on them and on booked
  // jobs ride with the jobs. Clearing service records deletes every alert on
  // a job and clearing vehicles unlinks every appointment, so on any other
  // checkbox a restore of the jobs would lose them with no way back. Alerts
  // clear before the appointments and jobs they point at.
  {
    model: 'Appointment',
    key: 'appointments',
    option: 'vehicles',
    restore: 'replace',
    clearOrder: 42,
  },
  {
    model: 'AppointmentNotification',
    key: 'appointmentNotifications',
    option: 'vehicles',
    restore: 'replace',
    clearOrder: 41,
  },
  { model: 'Quote', key: 'quotes', option: 'quotes', restore: 'replace', clearOrder: 40 },
  {
    model: 'Technician',
    key: 'technicians',
    option: 'technicians',
    restore: 'replace',
    clearOrder: 70,
  },
  {
    model: 'WorkBay',
    key: 'workBays',
    option: 'technicians',
    restore: 'replace',
    clearOrder: 71,
  },
  // Time off belongs to its technician and goes and comes back with them.
  {
    model: 'TechnicianAbsence',
    option: 'technicians',
    nestedUnder: 'Technician',
    restore: 'replace',
  },
  {
    model: 'InspectionTemplate',
    key: 'inspectionTemplates',
    option: 'inspections',
    restore: 'replace',
    clearOrder: 32,
  },
  {
    model: 'Inspection',
    key: 'inspections',
    option: 'inspections',
    restore: 'replace',
    clearOrder: 30,
  },
  {
    model: 'InspectionQuoteRequest',
    option: 'inspections',
    nestedUnder: 'Inspection',
    restore: 'replace',
  },
  { model: 'AuditLog', key: 'auditLogs', option: 'auditLogs', restore: 'replace', clearOrder: 20 },
  {
    model: 'SmsMessage',
    key: 'smsMessages',
    option: 'smsMessages',
    restore: 'replace',
    clearOrder: 10,
  },
  {
    model: 'WhatsappMessage',
    key: 'whatsappMessages',
    option: 'smsMessages',
    restore: 'replace',
    clearOrder: 11,
  },
  {
    model: 'TelegramMessage',
    key: 'telegramMessages',
    option: 'smsMessages',
    restore: 'replace',
    clearOrder: 12,
  },
  // Mail to and from customers is part of the same conversation history as
  // the other channels, so it rides the same checkbox.
  {
    model: 'EmailMessage',
    key: 'emailMessages',
    option: 'smsMessages',
    restore: 'replace',
    clearOrder: 14,
  },
  {
    model: 'EmailAttachment',
    option: 'smsMessages',
    nestedUnder: 'EmailMessage',
    restore: 'replace',
  },
  // The chat in the customer portal: one more channel of the same history.
  {
    model: 'PortalMessage',
    key: 'portalMessages',
    option: 'smsMessages',
    restore: 'replace',
    clearOrder: 15,
  },
  {
    model: 'ScheduledMessage',
    key: 'scheduledMessages',
    option: 'scheduledMessages',
    restore: 'replace',
    clearOrder: 13,
  },
  // Reminder campaigns travel with the messages they queued. The send rows
  // are the guard against reminding a deadline twice, so a restore that
  // dropped them would let the next campaign message everyone again.
  {
    model: 'InspectionReminderCampaign',
    key: 'inspectionReminderCampaigns',
    option: 'scheduledMessages',
    restore: 'replace',
    clearOrder: 4,
  },
  {
    model: 'InspectionReminderSend',
    key: 'inspectionReminderSends',
    option: 'scheduledMessages',
    restore: 'replace',
    clearOrder: 3,
  },
  {
    model: 'Notification',
    key: 'notifications',
    option: 'notifications',
    restore: 'replace',
    clearOrder: 5,
  },
  {
    model: 'TireWarehouse',
    key: 'tireWarehouses',
    option: 'tireHotel',
    restore: 'replace',
    clearOrder: 46,
  },
  { model: 'TireLocation', option: 'tireHotel', nestedUnder: 'TireWarehouse', restore: 'replace' },
  { model: 'TireSet', key: 'tireSets', option: 'tireHotel', restore: 'replace', clearOrder: 44 },
  { model: 'TireMovement', option: 'tireHotel', nestedUnder: 'TireSet', restore: 'replace' },
  { model: 'TireTreatment', option: 'tireHotel', nestedUnder: 'TireSet', restore: 'replace' },
  { model: 'TireSetAttachment', option: 'tireHotel', nestedUnder: 'TireSet', restore: 'replace' },
  {
    model: 'LaborPreset',
    key: 'laborPresets',
    option: 'workshopConfig',
    restore: 'replace',
    clearOrder: 85,
  },
  // The workshop's kinds of mark on the condition map. Marks name a kind by
  // its key rather than pointing at the row, so the order does not matter.
  {
    model: 'ConditionMarkType',
    key: 'conditionMarkTypes',
    option: 'workshopConfig',
    restore: 'replace',
    clearOrder: 85,
  },
  {
    model: 'WorkshopClosure',
    key: 'workshopClosures',
    option: 'workshopConfig',
    restore: 'replace',
    clearOrder: 85,
  },
  {
    model: 'Webhook',
    key: 'webhooks',
    option: 'workshopConfig',
    restore: 'replace',
    clearOrder: 86,
  },
  {
    model: 'ReportSchedule',
    key: 'reportSchedules',
    option: 'workshopConfig',
    restore: 'replace',
    clearOrder: 87,
  },
  // The workshop's own work order statuses. Jobs point at them and let go when
  // one is removed (SetNull), so they are cleared after the jobs.
  {
    model: 'WorkOrderStatus',
    key: 'workOrderStatuses',
    option: 'workshopConfig',
    restore: 'replace',
    clearOrder: 88,
  },
  // Members keep pointing at their role, so a restore fills gaps rather than
  // clearing the table.
  { model: 'Role', key: 'roles', option: 'workshopConfig', restore: 'merge' },
  { model: 'Permission', option: 'workshopConfig', nestedUnder: 'Role', restore: 'merge' },
  {
    model: 'LaborPresetItem',
    option: 'workshopConfig',
    nestedUnder: 'LaborPreset',
    restore: 'replace',
  },
  {
    model: 'LaborPresetPart',
    option: 'workshopConfig',
    nestedUnder: 'LaborPreset',
    restore: 'replace',
  },

  // Everything below hangs off a row above and is deleted with it, so a
  // restore that leaves any of these out destroys them.
  { model: 'Note', option: 'vehicles', nestedUnder: 'Vehicle', restore: 'replace' },
  { model: 'FuelLog', option: 'vehicles', nestedUnder: 'Vehicle', restore: 'replace' },
  { model: 'VehicleFinding', option: 'vehicles', nestedUnder: 'Vehicle', restore: 'replace' },
  { model: 'ConditionMark', option: 'vehicles', nestedUnder: 'Vehicle', restore: 'replace' },
  { model: 'RecurringInvoice', option: 'vehicles', nestedUnder: 'Vehicle', restore: 'replace' },
  {
    model: 'RecurringPart',
    option: 'vehicles',
    nestedUnder: 'RecurringInvoice',
    restore: 'replace',
  },
  {
    model: 'RecurringLabor',
    option: 'vehicles',
    nestedUnder: 'RecurringInvoice',
    restore: 'replace',
  },
  { model: 'AiGeneratedMessage', option: 'vehicles', nestedUnder: 'Vehicle', restore: 'replace' },
  { model: 'ServicePart', option: 'vehicles', nestedUnder: 'ServiceRecord', restore: 'replace' },
  { model: 'ServiceLabor', option: 'vehicles', nestedUnder: 'ServiceRecord', restore: 'replace' },
  {
    model: 'ServiceAttachment',
    option: 'vehicles',
    nestedUnder: 'ServiceRecord',
    restore: 'replace',
  },
  { model: 'Payment', option: 'vehicles', nestedUnder: 'ServiceRecord', restore: 'replace' },
  { model: 'QuotePart', option: 'quotes', nestedUnder: 'Quote', restore: 'replace' },
  { model: 'QuoteLabor', option: 'quotes', nestedUnder: 'Quote', restore: 'replace' },
  { model: 'QuoteAttachment', option: 'quotes', nestedUnder: 'Quote', restore: 'replace' },
  {
    model: 'CustomFieldValue',
    option: 'customFields',
    nestedUnder: 'CustomFieldDefinition',
    restore: 'replace',
  },
  // The workshop's meters besides the odometer, with each vehicle's meter and
  // its readings under them. With the vehicles: a vehicle export always
  // carries its meters, so restoring vehicles never loses them.
  {
    model: 'MeterType',
    key: 'meterTypes',
    option: 'vehicles',
    restore: 'replace',
    clearOrder: 60,
  },
  { model: 'VehicleMeter', option: 'vehicles', nestedUnder: 'MeterType', restore: 'replace' },
  { model: 'MeterReading', option: 'vehicles', nestedUnder: 'VehicleMeter', restore: 'replace' },
  // The equipment fitted to vehicles: the workshop's kinds, each kind's
  // items, and under each item where it has been and the jobs and quotes
  // that worked on it. With the vehicles, which the items are deleted with.
  // An item points at its kind with Restrict, so the kinds clear after the
  // vehicles (and the clear takes any item left first). An item's own meters
  // travel under meterTypes with the vehicles' meters.
  {
    model: 'EquipmentType',
    key: 'equipmentTypes',
    option: 'vehicles',
    restore: 'replace',
    clearOrder: 57,
  },
  { model: 'EquipmentItem', option: 'vehicles', nestedUnder: 'EquipmentType', restore: 'replace' },
  {
    model: 'EquipmentFitting',
    option: 'vehicles',
    nestedUnder: 'EquipmentItem',
    restore: 'replace',
  },
  {
    model: 'ServiceRecordEquipment',
    option: 'vehicles',
    nestedUnder: 'EquipmentItem',
    restore: 'replace',
  },
  {
    model: 'QuoteEquipment',
    option: 'vehicles',
    nestedUnder: 'EquipmentItem',
    restore: 'replace',
  },
  { model: 'StoredImage', option: 'inventory', nestedUnder: 'InventoryPart', restore: 'replace' },
  { model: 'InspectionItem', option: 'inspections', nestedUnder: 'Inspection', restore: 'replace' },
  {
    model: 'InspectionAttachment',
    option: 'inspections',
    nestedUnder: 'Inspection',
    restore: 'replace',
  },
  {
    model: 'InspectionTemplateSection',
    option: 'inspections',
    nestedUnder: 'InspectionTemplate',
    restore: 'replace',
  },
  {
    model: 'InspectionTemplateItem',
    option: 'inspections',
    nestedUnder: 'InspectionTemplateSection',
    restore: 'replace',
  },
  { model: 'TireMeasurement', option: 'tireHotel', nestedUnder: 'TireSet', restore: 'replace' },
  // The same model twice on purpose: a stored image belongs either to an
  // inventory part's gallery or to a tire reading's condition photos, and
  // each parent has to carry its own or the rows are lost with it.
  { model: 'StoredImage', option: 'tireHotel', nestedUnder: 'TireMeasurement', restore: 'replace' },
]

/**
 * Organisation-scoped models a backup deliberately leaves out, and why.
 *
 * A reason is required: it is the difference between a decision and an
 * oversight, and the next person reading this needs to tell them apart.
 */
export const EXCLUDED_MODELS: Readonly<Record<string, string>> = {
  AiChat: 'Assistant conversation history, not a workshop record.',
  BackupRun:
    'History of scheduled backup runs to a connected destination; it hangs off the connection, which a backup does not carry.',
  PlatformBackup:
    'Where the cloud instance stands with the backups it runs for the workshop; it describes the repository the backup is in, so it cannot be inside it.',
  AiChatMessage:
    'The turns of that history; reached through the vehicle or customer the chat was about.',
  CustomerMagicLink: 'Single-use portal login link, expires within the hour.',
  CustomerSession: 'Portal session, recreated when the customer signs in.',
  CustomerSmsCode: 'One-time code, valid for minutes.',
  DashboardWidget: 'Per-user dashboard layout, tied to user accounts a backup does not carry.',
  ImportBatch:
    'Spreadsheet import history. Restored rows are rebuilt without their batch id, so an undo after a restore is not offered.',
  ExternalCalendarEvent:
    'Cache of busy time pulled from a connected calendar; rebuilt by the next sync.',
  IntegrationConnection:
    'Sealed third-party credentials, which must never travel in a backup file; the workshop reconnects after a restore.',
  IntegrationJob: 'Pending connector work, meaningless without the live connection it belongs to.',
  IntegrationLink:
    'Remote ids in a connected system, only valid for the connection that created them.',
  IntegrationLog: 'Connector activity log, rewritten every time a job runs.',
  RepairDataCache:
    "Labor times and fluid specs kept from a repair data source while the workshop's key is on a paid plan. They belong to the connection, which a backup does not carry, and may only be kept while that plan lasts; the guide fetches them again when needed.",
  OrganizationMember: 'Membership of user accounts; people are restored by inviting them.',
  MemberSignature:
    "A member's own signature, which belongs to the membership a backup does not carry. What an issued document was signed with is in the backup, as a frozen copy on the document; the member draws a new one after joining again.",
  PlatformMailUsage:
    "Today's count of mail sent through the platform address, for the daily cap; it starts again every day.",
  PlatformAiUsage:
    "What the workshop used of the AI in its plan each day, for the daily limit and the platform's own accounts; restoring an old count would let a day be used twice.",
  PlatformAiMonth: "What every workshop together spent on the platform's AI account in a month.",
  PlatformSmsUsage:
    "Today's count of texts sent through the platform's SMS account, for the daily cap; it starts again every day.",
  PushDevice:
    'Push token bound to one phone and one user account, and a backup carries neither. The app registers a new one on next launch.',
  Session:
    'A signed-in device, bound to a workshop only when the workshop signed a phone in. A credential, so it never travels in a backup; the phone signs in again.',
  Subscription: 'Billing state owned by Stripe, not by us.',
  TechnicianLoginCode:
    'One-time code for signing a technician back in, dead five minutes after it is sent.',
  TechnicianSetupCode:
    'One-time code for putting a phone onto the workshop, dead ten minutes after it is issued.',
  TeamInvitation: 'Pending invitation, expires on its own.',
  WebhookDelivery: 'Delivery log for a webhook, rewritten every time one fires.',
}

/**
 * Upload folders a backup carries. The app writes one folder per kind of
 * attachment, and a folder missing here is silently left out of every backup
 * and deleted by every restore.
 */
export const UPLOAD_CATEGORIES: readonly string[] = [
  'logos',
  'email-logos',
  'email-images',
  'vehicles',
  'inventory',
  'services',
  'quotes',
  'tire-hotel',
  'portal',
  'email',
  'fix-drafts',
  // What customers send from the portal: chat photos, booking photos and video.
  'portal-uploads',
]

/** Entities written at the top level of the backup, with their key. */
export function topLevelEntities(): (BackupEntity & { key: string })[] {
  return BACKUP_ENTITIES.filter((entity): entity is BackupEntity & { key: string } =>
    Boolean(entity.key)
  )
}

/**
 * Which tables a restore may clear, given the keys a backup actually carries.
 *
 * A selective export omits the keys it was not asked for. Clearing a table the
 * backup says nothing about would delete records the file cannot put back,
 * which is how restoring "customers only" used to wipe every vehicle.
 */
export function clearPlanFor(presentKeys: Iterable<string>): string[] {
  const keys = new Set(presentKeys)
  return topLevelEntities()
    .filter((entity) => entity.restore === 'replace' && entity.clearOrder !== undefined)
    .filter((entity) => keys.has(entity.key))
    .sort((a, b) => (a.clearOrder ?? 0) - (b.clearOrder ?? 0))
    .map((entity) => entity.model)
}
