import { inspectionCustomer } from '@/features/inspections/Lib/inspectionOwner.server'
import { getTranslations } from 'next-intl/server'
import { closedShareLinkTitle, ShareLinkClosed } from '@/components/share-link-expired'
import { ShareLinkOpenUntil } from '@/components/share-link-open-until'
import { publicInspection } from '@/lib/public-payload'
import { findSharedDocument, lookUpShareLink } from '@/lib/share-link.server'
import { db } from '@/lib/db'
import { printTimeZone } from '@/lib/timezone'
import { notFound } from 'next/navigation'
import { InspectionView } from './inspection-view'
import { getFeatures } from '@/lib/features'
import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { getAppBaseUrl } from '@/lib/app-url'
import { getTorqvoiceLogoDataUri } from '@/lib/torqvoice-branding'
import { resolveCustomerLocale } from '@/i18n/locale-from-request'
import { shareDesignBar } from '@/features/invoice-designer/Lib/shareDesignBar.server'
import { documentLogoPath } from '@/features/invoice-designer/Lib/documentLogo'
import { templateConfigFromSource } from '@/features/invoice-designer/Lib/designSource'
import type { DocumentSpec } from '@/features/invoice-designer/Spec/documentSpec'
import { buildCertificatePrintSpec } from '@/features/inspections/Pdf/buildCertificatePrint'
import type { MarkTypeRow } from '@/features/condition-map/Lib/markTypes'
import {
  conditionMapLabelsFor,
  loadVehicleConditionMarks,
} from '@/features/condition-map/Lib/loadMarks.server'
import { certificateSignatureDataUri } from '@/features/signatures/Lib/memberSignature.server'
import {
  certificateDesignFrozen,
  certificateDesignSource,
  loadCertificateLabels,
} from '@/features/inspections/Pdf/certificateDesign'
import { certificateDocuments } from '@/features/inspections/Lib/certificateDocuments'
import { gateTypeKey, typeKeyEnabledIn } from '@/features/vehicles/Lib/typeKeySetting'
import {
  apiFleetNumber,
  fleetNumberEnabledIn,
  gateFleetNumber,
} from '@/features/vehicles/Lib/fleetNumberSetting'

// Whether the reader is a member of the workshop is asked on every request,
// so no copy of the page is ever kept for the next one.
export const dynamic = 'force-dynamic'

export async function generateMetadata({
  params,
}: {
  params: Promise<{ orgId: string; token: string }>
}): Promise<Metadata> {
  const { orgId, token } = await params
  const link = await lookUpShareLink('inspection', orgId, token)
  const robots = { index: false, follow: false }
  // A closed link's tab does not say what the link led to.
  if (link.status === 'expired' || link.status === 'gone') {
    return { title: await closedShareLinkTitle(link.organizationId, link.status), robots }
  }
  const t = await getTranslations('portal.inspectionDetail')
  return { title: t('title'), robots }
}

export default async function PublicInspectionPage({
  params,
}: {
  params: Promise<{ orgId: string; token: string }>
}) {
  const { orgId: orgParam, token } = await params

  // Only an address with no workshop behind it is the plain 404. A customer
  // whose link is closed gets a page that tells them who to ask.
  const link = await lookUpShareLink('inspection', orgParam, token)
  if (link.status === 'unknownWorkshop') notFound()
  if (link.status !== 'open') {
    return (
      <ShareLinkClosed
        organizationId={link.organizationId}
        status={link.status}
        kind="inspection"
      />
    )
  }
  const { organizationId: orgId, shared } = link

  const inspection = await db.inspection.findFirst({
    where: { publicToken: token, organizationId: orgId },
    include: {
      vehicle: {
        select: {
          bodyType: true,
          make: true,
          model: true,
          year: true,
          vin: true,
          hsn: true,
          tsn: true,
          licensePlate: true,
          // Only the built-in report shows it, and only while the field is on.
          fleetNumber: true,
          mileage: true,
          // Data minimisation (GDPR Art. 5(1)(c)): this page is reachable by
          // anyone holding the link, so the customer's contact details are
          // never loaded for it — the name is all the report needs to identify
          // whose vehicle it is.
          customer: { select: { name: true } },
        },
      },
      template: { select: { name: true, severityScale: true, country: true } },
      technician: { select: { name: true } },
      items: { orderBy: { sortOrder: 'asc' } },
      // Only what the workshop chose to show the customer.
      attachments: {
        where: { includeInReport: true },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          fileName: true,
          fileUrl: true,
          fileType: true,
          description: true,
          includeInReport: true,
        },
      },
      // The newest first: an inspection quoted twice leads to the quote that
      // counts now.
      quotes: {
        select: { status: true, publicToken: true },
        orderBy: { createdAt: 'desc' },
      },
    },
  })

  if (!inspection) {
    return <ShareLinkClosed organizationId={orgId} status="gone" kind="inspection" />
  }
  // The report names who it was made out to, not a later owner of the vehicle.
  inspection.vehicle.customer = await inspectionCustomer(
    orgId,
    inspection,
    inspection.vehicle.customer,
    { name: true }
  )

  // Every setting, as the PDF loads them: the certificate design reads its
  // own keys and falls back to the invoice's, and which of those a saved
  // design needs is not known until it is parsed. Only the values picked
  // below reach the customer's browser.
  const [settings, org, features, latestRequest] = await Promise.all([
    db.appSetting.findMany({ where: { organizationId: orgId } }),
    db.organization.findUnique({
      where: { id: orgId },
      select: { name: true, portalSlug: true },
    }),
    getFeatures(orgId),
    db.inspectionQuoteRequest.findFirst({
      where: { inspectionId: inspection.id },
      select: { status: true },
      orderBy: { createdAt: 'desc' },
    }),
  ])

  const settingsMap: Record<string, string> = {}
  for (const s of settings) settingsMap[s.key] = s.value

  const workshop = {
    name: org?.name || '',
    address: settingsMap['workshop.address'] || '',
    phone: settingsMap['workshop.phone'] || '',
    email: settingsMap['workshop.email'] || '',
  }

  // Uploads are addressed through the signed-in file route, in either of the
  // forms it has had; the customer has no session, so each is rewritten to
  // the route this link's token opens. Before this only the older form was,
  // and every photo uploaded since showed the customer a broken image.
  const toPublic = (url: string) => {
    const match = url.match(/^\/api\/(?:protected\/)?files\/[^/]+\/(.+)$/)
    return match ? `/api/public/files/${token}/${match[1]}` : url
  }
  const logoUrl = toPublic(settingsMap['workshop.logo'] || '')

  const primaryColor = settingsMap['invoice.primaryColor'] || '#d97706'

  const appUrl = getAppBaseUrl()
  const portalSlug = org?.portalSlug
  const portalEnabled = settingsMap['portal.enabled'] === 'true'
  const portalUrl = portalEnabled ? `${appUrl}/portal/${portalSlug || orgId}` : undefined

  // Gated here, once, so neither the certificate nor the page's own data
  // carries the type key while the workshop has it switched off. What the
  // browser gets is named field by field, never the row: a prop of a client
  // component is readable by anyone holding the link, drawn or not.
  //
  // The fleet number likewise, for a workshop that has the field on. Then
  // whatever prints it carries it: the built-in report draws it from the
  // page's data, a designed certificate only where its design switches the
  // field on, so with a design the page's own data never has the key.
  const gatedVehicle = gateFleetNumber(
    gateTypeKey(inspection.vehicle, typeKeyEnabledIn(settingsMap)),
    fleetNumberEnabledIn(settingsMap, features)
  )
  const source = await certificateDesignSource(orgId, inspection, settingsMap)
  const publicView = publicInspection(
    { ...inspection, vehicle: source ? apiFleetNumber(gatedVehicle, false) : gatedVehicle },
    toPublic
  )

  // Only a quote whose own link still opens: a button that leads to "This
  // link has expired" is worse than none.
  let linkedQuote: (typeof inspection.quotes)[number] | undefined
  for (const quote of inspection.quotes) {
    if (!quote.publicToken) continue
    if ((await findSharedDocument('quote', quote.publicToken, orgId))?.open) {
      linkedQuote = quote
      break
    }
  }
  const quoteShareUrl = linkedQuote ? `/share/quote/${orgId}/${linkedQuote.publicToken}` : undefined
  // Asked for, and being written: the workshop's draft is on the inspection
  // and has not been sent. Without this the page offered "Request a Quote"
  // again the moment the workshop started on it, as if nobody had asked.
  const quotePreparing =
    latestRequest?.status === 'quoted' &&
    inspection.quotes.some((quote) => quote.status === 'draft' && !quote.publicToken)

  // The certificate the workshop designed, built from the real inspection so
  // the page a customer opens is the sheet the designer shows and the PDF
  // prints. A workshop that never designed one gets the built-in report, as
  // before. Photos are the browser's to fetch, through the token's file
  // route, so nothing is embedded here.
  const isVideo = (url: string) => /\.(mp4|webm|mov)$/i.test(url)
  let spec: DocumentSpec | undefined
  if (source) {
    const acceptLanguage = (await headers()).get('accept-language')
    const locale = await resolveCustomerLocale(orgId, acceptLanguage)
    const labels = await loadCertificateLabels(locale, settingsMap)
    const design = templateConfigFromSource(source)
    const itemPhotos: Record<string, { dataUri: string }[]> = {}
    for (const item of publicView.items) {
      const photos = item.imageUrls.filter((url) => !isVideo(url)).map((url) => ({ dataUri: url }))
      if (photos.length > 0) itemPhotos[item.id] = photos
    }
    const hasMap = inspection.items.some((item) => item.inputType === 'condition_map')
    spec = buildCertificatePrintSpec({
      data: {
        ...inspection,
        vehicle: gatedVehicle,
      },
      conditionMarks: hasMap ? await loadVehicleConditionMarks(orgId, inspection.vehicleId) : [],
      bodyType: hasMap ? inspection.vehicle.bodyType : null,
      conditionMapLabels: hasMap
        ? await conditionMapLabelsFor(
            orgId,
            locale,
            Array.isArray(inspection.markTypesSnapshot)
              ? (inspection.markTypesSnapshot as unknown as MarkTypeRow[])
              : null
          )
        : undefined,
      workshop: { ...workshop, slogan: settingsMap['workshop.slogan'] || undefined },
      labels,
      locale,
      logoDataUri: toPublic(documentLogoPath(settingsMap, 'certificate')) || undefined,
      signatureDataUri: await certificateSignatureDataUri(orgId, inspection),
      torqvoiceLogoDataUri: features.brandingRemoved ? undefined : await getTorqvoiceLogoDataUri(),
      dateFormat: settingsMap['workshop.dateFormat'] || undefined,
      timezone: printTimeZone(settingsMap),
      template: design,
      layoutConfig: design.layoutConfig,
      portalUrl,
      itemPhotos,
      overviewPhotos: publicView.attachments
        .filter((file) => file.fileType.startsWith('image/'))
        .map((file) => ({ dataUri: file.fileUrl, caption: file.description })),
      attachedDocuments: certificateDocuments(inspection.attachments).map((file) => file.fileName),
    })
  }

  const designBar = await shareDesignBar(orgId, async () => ({
    type: 'certificate',
    recordId: inspection.id,
    locked: (await certificateDesignFrozen(orgId, inspection))
      ? { at: inspection.completedAt }
      : null,
  }))

  const view = (
    <InspectionView
      expiryNote={<ShareLinkOpenUntil organizationId={orgId} expiry={shared.expiry} />}
      inspection={publicView}
      spec={spec}
      workshop={workshop}
      logoUrl={logoUrl}
      primaryColor={primaryColor}
      showTorqvoiceBranding={!features.brandingRemoved}
      dateFormat={settingsMap['workshop.dateFormat'] || undefined}
      timezone={printTimeZone(settingsMap) ?? 'UTC'}
      publicToken={token}
      orgId={orgId}
      hasExistingQuoteRequest={latestRequest?.status === 'pending'}
      quotePreparing={quotePreparing}
      quoteWaiting={
        !!linkedQuote && ['draft', 'sent', 'changes_requested'].includes(linkedQuote.status)
      }
      stillWorking={inspection.status !== 'completed'}
      quoteShareUrl={quoteShareUrl}
      portalUrl={portalUrl}
      serviceType={(settingsMap['workshop.serviceType'] || 'automotive') as 'automotive' | 'marine'}
    />
  )
  return designBar ? (
    <>
      {designBar}
      {view}
    </>
  ) : (
    view
  )
}
