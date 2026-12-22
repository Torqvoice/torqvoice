import { WENT_OUT_WHERE } from '@/features/invoices/Lib/issuedInvoice'
import { SHOP_FEE_PRICING } from '@/features/settings/Lib/shopFee'
import type { Prisma } from '@/generated/prisma/client'

/**
 * A booked job nobody at the workshop has put anything on, which a customer
 * cancelling from the reminder link takes with them. Anything else on it (a
 * part, a deposit, an invoice that went out, a photo) is the workshop's, and
 * the job is kept.
 *
 * The shop fee does not count: a workshop that charges one gets it on every
 * new job (createDraftRecord). Nor do the customer's own words, which a
 * request turned into a work order carries as its first concern.
 *
 * The workshop's own fields are not on the job but beside it, so the caller
 * looks at those itself.
 */
export function untouchedBookingWhere(
  customersWords: string | null
): Prisma.ServiceRecordWhereInput {
  return {
    partItems: { none: {} },
    laborItems: { none: { pricingType: { not: SHOP_FEE_PRICING } } },
    attachments: { none: {} },
    statusReports: { none: {} },
    timeEntries: { none: {} },
    conditionMarks: { none: {} },
    meterReadings: { none: {} },
    equipment: { none: {} },
    discoveredFindings: { none: {} },
    resolvedFindings: { none: {} },
    concerns: {
      none:
        customersWords === null
          ? {}
          : {
              OR: [
                { description: { not: customersWords } },
                { cause: { not: null } },
                { correction: { not: null } },
                { confirmation: { not: null } },
                { confirmedAt: { not: null } },
              ],
            },
    },
    diagnosticNotes: null,
    invoiceNotes: null,
    customerReference: null,
    mileage: null,
    publicToken: null,
    NOT: WENT_OUT_WHERE,
  }
}
