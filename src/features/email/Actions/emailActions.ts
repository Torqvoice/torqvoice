'use server'

import { quoteInspectionId, typedVehicleAsSaved } from '@/features/quotes/Lib/typedVehicle'
import { resolveCurrencyCode, resolveCurrencyFormat } from '@/lib/currencies'
import { inspectionCustomer } from '@/features/inspections/Lib/inspectionOwner.server'
import { documentCustomerId } from '@/features/invoices/Lib/telegramQr'
import { db } from '@/lib/db'
import { sameEmail } from '@/lib/email-address'
import { withAuth } from '@/lib/with-auth'
import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { assertInvoiceHasRequiredReference } from '@/features/customer-reference/Lib/invoiceGuard.server'
import { assertRequiredMetersRead } from '@/features/meters/Lib/requiredMeters.server'
import { isCustomerReferenceEnabled } from '@/features/customer-reference/Lib/referenceSetting'
import { markInvoiceSent, markQuoteSent } from '@/lib/document-lock.server'
import { requireEmailSending, withPlatformMailAllowance } from '@/features/email/Lib/emailAllowance'
import { demoGuard } from '@/lib/demo'
import { issueInvoice } from '@/features/invoices/Lib/issueInvoice'
import { assembleInvoicePrint, invoiceNumberOf } from '@/features/invoices/Lib/assembleInvoicePrint'
import { renderInvoicePdf } from '@/features/invoices/Pdf/buildInvoicePdfBuffer'
import { buildQuotePdfBuffer } from '@/features/quotes/Pdf/buildQuotePdfBuffer'
import {
  buildCustomerCertificatePdf,
  linkedCertificateAttachment,
} from '@/features/inspections/Pdf/customerCertificatePdf'
import { resolveDocumentLocale } from '@/i18n/locale-from-request'
import { getAppBaseUrl } from '@/lib/app-url'
import { ensureShareToken, renewShareLink } from '@/lib/share-token.server'
import { resolveAttachPdf } from '@/features/email/Lib/documentEmail'
import type { VehicleContext } from '@/features/email/Lib/emailContext'
import { sendTemplatedMail } from '@/features/email/Lib/sendTemplatedMail'
import { vehicleName as vehicleNameOf } from '@/lib/vehicle-name'

/** Whoever pressed send, for a template that signs off with a name. */
async function senderName(userId: string): Promise<string | null> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { name: true } })
  return user?.name ?? null
}

async function getWorkshopSettings(organizationId: string) {
  const [settings, org] = await Promise.all([
    db.appSetting.findMany({
      where: {
        organizationId,
        key: {
          in: [
            'workshop.address',
            'workshop.phone',
            'workshop.email',
            'workshop.slogan',
            'workshop.logo',
            'invoice.logo',
            'quote.logo',
            'workshop.currencyCode',
            'workshop.currencyFormat',
            'workshop.emailEnabled',
            'invoice.primaryColor',
            'invoice.backgroundColor',
            'invoice.textColor',
            'invoice.companyTextColor',
            'invoice.frameBorderColor',
            'invoice.frameShadow',
            'invoice.frameRadius',
            'invoice.frameSide',
            'invoice.fontFamily',
            'invoice.showLogo',
            'invoice.showCompanyName',
            'invoice.headerStyle',
            'invoice.logoSize',
            // The saved arrangements, so an emailed sheet is the sheet the
            // workshop designed rather than the default one.
            'invoice.layoutConfig',
            'quote.layoutConfig',
            'quote.primaryColor',
            'quote.backgroundColor',
            'quote.textColor',
            'quote.companyTextColor',
            'quote.frameBorderColor',
            'quote.frameShadow',
            'quote.frameRadius',
            'quote.frameSide',
            'quote.fontFamily',
            'quote.headerStyle',
            'quote.logoSize',
          ],
        },
      },
    }),
    db.organization.findUnique({
      where: { id: organizationId },
      select: { name: true },
    }),
  ])
  const map: Record<string, string> = {}
  for (const s of settings) map[s.key] = s.value
  map['workshop.name'] = org?.name || ''
  return map
}

export async function sendQuoteEmail(input: {
  quoteId: string
  recipientEmail: string
  message?: string
  /** Attach the PDF as well as the link. Unset follows the setting. */
  attachPdf?: boolean
}) {
  return withAuth(
    async ({ organizationId, userId }) => {
      demoGuard()
      const sendingMode = await requireEmailSending(organizationId)

      const { quoteId, recipientEmail, message } = input

      const quote = await db.quote.findFirst({
        where: { id: quoteId, organizationId },
        include: {
          partItems: { orderBy: { sortOrder: 'asc' } },
          laborItems: { orderBy: { sortOrder: 'asc' } },
          customer: {
            select: { name: true, email: true, phone: true, address: true, company: true },
          },
          vehicle: {
            select: { make: true, model: true, year: true, vin: true, licensePlate: true },
          },
        },
      })
      if (!quote) throw new Error('Quote not found')

      const settings = await getWorkshopSettings(organizationId)
      if (settings['workshop.emailEnabled'] === 'false') {
        throw new Error('Email sending is disabled. Enable it in Settings.')
      }
      const attachPdf = resolveAttachPdf(settings, input.attachPdf)

      // One language for the PDF's labels and the mail around it.
      const locale = await resolveDocumentLocale(organizationId)
      // The mail's own summary of the document quotes a figure, so it needs
      // the same currency the sheet prints in.
      const currencyCode = resolveCurrencyCode(settings['workshop.currencyCode'])
      const currencyFormat: 'symbol' | 'code' = resolveCurrencyFormat(
        settings['workshop.currencyFormat']
      )

      let pdfBuffer: Buffer | null = null
      if (attachPdf) {
        // The same builder the download and the share link use. Rendered on
        // its own, this copy went out with no print labels at all — "Labor"
        // where the others said "Labor & Services" — and no Torqvoice mark.
        const rendered = await buildQuotePdfBuffer(quoteId, organizationId, locale)
        if (!rendered) throw new Error('Quote not found')
        pdfBuffer = Buffer.from(rendered.buffer)
      }
      // The certificate of the inspection the quote came from goes with it.
      const certificate = attachPdf
        ? await linkedCertificateAttachment(
            organizationId,
            quoteInspectionId(quote),
            quote.customerId,
            locale
          )
        : null
      const quoteNum = quote.quoteNumber || `QT-${quote.id.slice(-8).toUpperCase()}`

      // The link always goes with the mail, with or without the PDF: it is
      // where the customer accepts the quote and where the workshop sees it
      // was opened. One is minted for a quote never shared.
      const token = await ensureShareToken('quote', quoteId, organizationId)
      const publicLink = token ? `${getAppBaseUrl()}/share/quote/${organizationId}/${token}` : null

      await withPlatformMailAllowance(organizationId, sendingMode, async () =>
        sendTemplatedMail(organizationId, {
          kind: 'quote_sent',
          to: recipientEmail,
          attached: attachPdf,
          attachments: pdfBuffer
            ? [
                { filename: `${quoteNum}.pdf`, content: pdfBuffer },
                ...(certificate ? [certificate] : []),
              ]
            : undefined,
          context: {
            customerName: quote.customer?.name,
            // A vehicle typed on the quote is named as a saved one is.
            vehicle: quote.vehicle ?? typedVehicleAsSaved(quote),
            currentUser: await senderName(userId),
            message,
            document: {
              number: quoteNum,
              title: quote.title,
              customerReference: (await isCustomerReferenceEnabled(organizationId))
                ? quote.customerReference
                : null,
              total: quote.totalAmount,
              currencyCode,
              currencyFormat,
            },
            shareLink: publicLink,
          },
          thread: {
            customerId: quote.customerId,
            kind: 'document',
            relatedEntityType: 'quote',
            relatedEntityId: quoteId,
          },
        })
      )
      // The mail is on its way: the link in it counts from now.
      if (token) await renewShareLink('quote', quoteId, organizationId)

      // Stamps sentAt and moves a draft to "sent" (accepted and converted
      // quotes keep their status).
      await markQuoteSent(quoteId, organizationId)

      return { sent: true, quoteId, recipientEmail }
    },
    {
      requiredPermissions: [{ action: PermissionAction.UPDATE, subject: PermissionSubject.QUOTES }],
      audit: ({ result }) => ({
        action: 'email.sendQuote',
        entity: 'Quote',
        entityId: result.quoteId,
        details: { key: 'email_sendQuote', params: { recipient: result.recipientEmail } },
        metadata: { quoteId: result.quoteId, recipientEmail: result.recipientEmail },
      }),
    }
  )
}

/**
 * A free-text message to a customer: a status update, a report link, a video
 * call invitation. The words are the caller's; the mail around them is the
 * workshop's "message" template. The customer and vehicle are optional
 * because not every caller has them, and a template that names the car
 * simply leaves the gap when they are absent.
 */
export async function sendNotificationEmail(input: {
  recipientEmail: string
  subject: string
  body: string
  customerName?: string | null
  vehicle?: VehicleContext | null
}) {
  return withAuth(
    async ({ organizationId, userId }) => {
      demoGuard()
      const sendingMode = await requireEmailSending(organizationId)

      const settings = await getWorkshopSettings(organizationId)
      if (settings['workshop.emailEnabled'] === 'false') {
        throw new Error('Email sending is disabled. Enable it in Settings.')
      }

      // The workshop's provider sends to its own customers, not to whoever a
      // member types in: otherwise this is an open relay under the shop's name.
      const to = input.recipientEmail.trim()
      const customer = await db.customer.findFirst({
        where: { organizationId, email: sameEmail(to) },
        select: { id: true },
      })
      if (!customer) throw new Error('The recipient is not a customer of this workshop')

      await withPlatformMailAllowance(organizationId, sendingMode, async () =>
        sendTemplatedMail(organizationId, {
          kind: 'message',
          to,
          subject: input.subject,
          context: {
            message: input.body,
            customerName: input.customerName,
            vehicle: input.vehicle,
            currentUser: await senderName(userId),
          },
          thread: { customerId: customer.id, kind: 'message' },
        })
      )

      return { sent: true }
    },
    {
      requiredPermissions: [
        { action: PermissionAction.UPDATE, subject: PermissionSubject.CUSTOMERS },
      ],
    }
  )
}

export async function sendInvoiceEmail(input: {
  serviceRecordId: string
  recipientEmail: string
  message?: string
  /** Attach the PDF as well as the link. Unset follows the setting. */
  attachPdf?: boolean
}) {
  return withAuth(
    async ({ organizationId, userId }) => {
      demoGuard()
      const sendingMode = await requireEmailSending(organizationId)

      const { serviceRecordId, recipientEmail, message } = input

      const owned = await db.serviceRecord.findFirst({
        where: { id: serviceRecordId, organizationId },
        select: {
          id: true,
          publicToken: true,
          customerId: true,
          // A record on a vehicle carries no customer of its own; the
          // vehicle's is who the invoice goes to.
          vehicle: { select: { customerId: true } },
        },
      })
      if (!owned) throw new Error('Service record not found')
      // A customer who needs their PO on the invoice does not get one without it.
      await assertInvoiceHasRequiredReference(organizationId, serviceRecordId)
      // Nor before the readings the workshop requires are on the job.
      await assertRequiredMetersRead(organizationId, serviceRecordId, 'send')

      const settings = await getWorkshopSettings(organizationId)
      if (settings['workshop.emailEnabled'] === 'false') {
        throw new Error('Email sending is disabled. Enable it in Settings.')
      }
      const attachPdf = resolveAttachPdf(settings, input.attachPdf)

      // Issued before it is rendered, so the copy that goes out and the copy
      // the workshop can print in five years are the same one.
      await issueInvoice(serviceRecordId, organizationId, 'sent')
      const assembly = await assembleInvoicePrint(serviceRecordId)
      if (!assembly) throw new Error('Service record not found')
      const { record } = assembly

      // One language for the PDF's labels and the mail around it.
      const locale = await resolveDocumentLocale(organizationId)

      let pdfBuffer: Buffer | null = null
      if (attachPdf) {
        // The same renderer the download and the share link use, so what is
        // attached here is the document the customer would have seen either
        // way. Rendered on its own, this copy went out without the portal
        // link, the Telegram code and the Torqvoice mark.
        pdfBuffer = Buffer.from(await renderInvoicePdf(assembly, locale))
      }
      // The certificate of the inspection linked to the job goes with it.
      const certificate = attachPdf
        ? await linkedCertificateAttachment(
            organizationId,
            record.inspectionId,
            documentCustomerId(owned),
            locale
          )
        : null
      const invoiceNum = invoiceNumberOf(record)

      // The link always goes with the mail, with or without the PDF: it is
      // where the customer pays and where the workshop sees it was opened.
      // One is minted here for a document that has never been shared.
      // sharedAt goes with it, the way the share dialog sets it; sentAt is
      // markInvoiceSent's job below.
      const token = await ensureShareToken('invoice', serviceRecordId, organizationId)
      const publicLink = token
        ? `${getAppBaseUrl()}/share/invoice/${organizationId}/${token}`
        : null

      await withPlatformMailAllowance(organizationId, sendingMode, async () =>
        sendTemplatedMail(organizationId, {
          kind: 'invoice_sent',
          to: recipientEmail,
          locale,
          attached: attachPdf,
          attachments: pdfBuffer
            ? [
                { filename: `${invoiceNum}.pdf`, content: pdfBuffer },
                ...(certificate ? [certificate] : []),
              ]
            : undefined,
          context: {
            customerName: assembly.data.customer?.name ?? assembly.data.vehicle?.customer?.name,
            vehicle: assembly.data.vehicle,
            currentUser: await senderName(userId),
            message,
            document: {
              number: invoiceNum,
              title: record.title,
              // Already taken away by the assembly for a workshop without the field.
              customerReference: record.customerReference,
              total: record.totalAmount > 0 ? record.totalAmount : record.cost,
              paid: assembly.paymentSummary?.totalPaid,
              dueDate: record.invoiceDueDate,
              currencyCode: assembly.invoiceSettings.currencyCode,
              currencyFormat: assembly.invoiceSettings.currencyFormat,
            },
            shareLink: publicLink,
          },
          thread: {
            customerId: documentCustomerId(owned),
            kind: 'document',
            relatedEntityType: 'service_record',
            relatedEntityId: serviceRecordId,
          },
        })
      )
      // The mail is on its way: the link in it counts from now.
      if (token) await renewShareLink('invoice', serviceRecordId, organizationId)

      await markInvoiceSent(serviceRecordId, organizationId, { alreadyIssued: true })

      return { sent: true, serviceRecordId, recipientEmail }
    },
    {
      requiredPermissions: [
        { action: PermissionAction.UPDATE, subject: PermissionSubject.SERVICES },
      ],
      audit: ({ result }) => ({
        action: 'email.sendInvoice',
        entity: 'ServiceRecord',
        entityId: result.serviceRecordId,
        details: { key: 'email_sendInvoice', params: { recipient: result.recipientEmail } },
        metadata: {
          serviceRecordId: result.serviceRecordId,
          recipientEmail: result.recipientEmail,
        },
      }),
    }
  )
}

export async function sendInspectionEmail(input: {
  inspectionId: string
  recipientEmail: string
  message?: string
  /** Attach the PDF as well as the link. Unset follows the setting. */
  attachPdf?: boolean
}) {
  return withAuth(
    async ({ organizationId, userId }) => {
      demoGuard()
      const sendingMode = await requireEmailSending(organizationId)

      const { inspectionId, recipientEmail, message } = input

      // The mail's own details; the certificate reads the rest itself.
      const inspection = await db.inspection.findFirst({
        where: { id: inspectionId, organizationId },
        select: {
          id: true,
          vehicleId: true,
          publicToken: true,
          vehicle: {
            select: {
              make: true,
              model: true,
              year: true,
              vin: true,
              licensePlate: true,
              hsn: true,
              tsn: true,
              mileage: true,
              customer: { select: { id: true, name: true } },
            },
          },
        },
      })
      if (!inspection) throw new Error('Inspection not found')
      const customer = await inspectionCustomer(
        organizationId,
        inspection,
        inspection.vehicle.customer,
        { id: true, name: true }
      )

      const settings = await getWorkshopSettings(organizationId)
      if (settings['workshop.emailEnabled'] === 'false') {
        throw new Error('Email sending is disabled. Enable it in Settings.')
      }
      const attachPdf = resolveAttachPdf(settings, input.attachPdf)

      // One language for the certificate's labels and the mail around it.
      const locale = await resolveDocumentLocale(organizationId)

      const vehicleName = `${vehicleNameOf(inspection.vehicle)}`
      const fileName = `Inspection-${vehicleName}.pdf`

      let pdfBuffer: Buffer | null = null
      if (attachPdf) {
        // The certificate the download and the share link give: the
        // workshop's design when it has one, the built-in sheet otherwise.
        // Rendered on its own here, the mail always sent the built-in sheet.
        const certificate = await buildCustomerCertificatePdf({
          inspectionId,
          organizationId,
          locale,
        })
        if (!certificate) throw new Error('Inspection not found')
        pdfBuffer = Buffer.from(certificate.body)
      }

      // The link always goes with the mail, with or without the PDF. One is
      // minted for an inspection that has never been shared.
      const token = await ensureShareToken('inspection', inspectionId, organizationId)
      const publicLink = token
        ? `${getAppBaseUrl()}/share/inspection/${organizationId}/${token}`
        : null

      await withPlatformMailAllowance(organizationId, sendingMode, async () =>
        sendTemplatedMail(organizationId, {
          kind: 'inspection_sent',
          to: recipientEmail,
          locale,
          attached: attachPdf,
          attachments: pdfBuffer ? [{ filename: fileName, content: pdfBuffer }] : undefined,
          context: {
            customerName: customer?.name,
            vehicle: inspection.vehicle,
            currentUser: await senderName(userId),
            message,
            shareLink: publicLink,
          },
          thread: {
            customerId: customer?.id ?? null,
            kind: 'document',
            relatedEntityType: 'inspection',
            relatedEntityId: inspectionId,
          },
        })
      )
      // The mail is on its way: the link in it counts from now.
      if (token) await renewShareLink('inspection', inspectionId, organizationId)

      return { sent: true, inspectionId, recipientEmail }
    },
    {
      requiredPermissions: [
        { action: PermissionAction.UPDATE, subject: PermissionSubject.SERVICES },
      ],
      audit: ({ result }) => ({
        action: 'email.sendInspection',
        entity: 'Inspection',
        entityId: result.inspectionId,
        details: { key: 'email_sendInspection', params: { recipient: result.recipientEmail } },
        metadata: { inspectionId: result.inspectionId, recipientEmail: result.recipientEmail },
      }),
    }
  )
}
