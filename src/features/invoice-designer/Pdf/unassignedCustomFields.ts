import {
  type InvoiceLayoutConfig,
  isCustomFieldId,
  toCustomFieldId,
} from '@/features/settings/Schema/invoiceLayoutSchema'

/**
 * The layout with the document's own custom fields that no section claims
 * added to the extras panel, where they still print rather than vanishing.
 */
export function withUnassignedCustomFields(
  layout: InvoiceLayoutConfig,
  customFields: { fieldId: string }[] | null | undefined
): InvoiceLayoutConfig {
  const assigned = new Set(
    layout.sections.flatMap((s) =>
      (s.fields ?? []).filter((f) => isCustomFieldId(f.id)).map((f) => f.id)
    )
  )
  const unassigned = (customFields ?? [])
    .map((cf) => toCustomFieldId(cf.fieldId))
    .filter((id) => !assigned.has(id))
  if (unassigned.length === 0) return layout
  return {
    ...layout,
    sections: layout.sections.map((section) =>
      section.id === 'general'
        ? {
            ...section,
            fields: [...(section.fields ?? []), ...unassigned.map((id) => ({ id, visible: true }))],
          }
        : section
    ),
  }
}
