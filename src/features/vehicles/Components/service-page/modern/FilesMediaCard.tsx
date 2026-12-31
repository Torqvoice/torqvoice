'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { Paperclip } from 'lucide-react'
import { AppCard } from '@/components/app-card'
import { SentCopyConfirm, SentCopyNote } from '@/components/sent-copy-note'
import { cn } from '@/lib/utils'
import { MediaGrid } from './MediaGrid'
import { PhotoHandoffButton } from '../PhotoHandoffButton'
import type { ServicePageClientProps } from '../service-page-types'
import { ConditionMapCard } from '@/features/condition-map/Components/ConditionMapCard'
import { type MarkScope, splitMarks } from '@/features/condition-map/Lib/marks'
import { setConditionMapOnInvoice } from '@/features/condition-map/Actions/conditionMarkActions'
import { Checkbox } from '@/components/ui/checkbox'
import { toast } from 'sonner'
import { useServiceType } from '@/components/service-type-context'

type FileTab =
  | 'all'
  | 'images'
  | 'dropoff'
  | 'documents'
  | 'diagnostics'
  | 'video'
  | 'statusReports'

/** A walk round a car is a handful of shots; this is the phone route's cap too. */
const MAX_DROPOFF = 30

/** A plan with no cap says so with a number nobody will reach. */
const capOf = (max: number) => (max >= 999999 ? undefined : max)

interface FilesMediaCardProps {
  serviceRecordId: string
  customerId?: string
  images: ServicePageClientProps['imageAttachmentsForManager']
  /** Photos of the car as it arrived. Absent on a page that does not load them. */
  dropoff?: ServicePageClientProps['imageAttachmentsForManager']
  /** The car's condition map, drawn on the drop-off tab. Absent for a counter sale. */
  conditionMap?: ServicePageClientProps['conditionMap']
  videos: ServicePageClientProps['videoAttachments']
  documents: ServicePageClientProps['documentAttachments']
  maxImages: number
  maxDiagnostics: number
  maxDocuments: number
  initialTab?: FileTab
  /**
   * Status reports: the photos and video the workshop sends the customer
   * while the job is open. They are media about the job, so they live here
   * with the rest of it. The list is the one a `?tab=statusReports` link opens.
   */
  statusReports?: { count: number; list: ReactNode }
  /** The viewer may open the files and change none of them. */
  readOnly?: boolean
}

/**
 * Everything filed on the job in one card: photos, documents, diagnostic
 * reports, video, and the status reports sent to the customer. It opens on
 * all of the files together, since the question is usually "what is on this
 * job", and the tabs after it are the same files one kind at a time. They used
 * to be tabs at the top of the page; here they are tabs of one card, each a
 * grid of tiles with the way to add one at the end.
 *
 * The card is drawn in the middle of the work order form without belonging to
 * it. A file is saved the moment it is chosen and a caption the moment it is
 * left, so neither may mark the job as having unsaved changes, Enter in a
 * caption must not save the job, and a status report's own form must not
 * submit this one; all three stop here. It also sits outside the form's
 * fieldset: a locked invoice still takes photos, as the old tabs allowed.
 */
export function FilesMediaCard({
  serviceRecordId,
  customerId,
  images,
  dropoff = [],
  conditionMap,
  videos,
  documents,
  maxImages,
  maxDiagnostics,
  maxDocuments,
  initialTab = 'all',
  statusReports,
  readOnly = false,
}: FilesMediaCardProps) {
  const t = useTranslations('service')
  const serviceType = useServiceType()
  const [tab, setTab] = useState<FileTab>(initialTab)
  // A link to this job with another tab (feedback on a status report, say)
  // changes only the query, so the card is not remounted and has to follow it.
  useEffect(() => {
    setTab(initialTab)
  }, [initialTab])
  // The drop-off is the photos and this visit's marks on the map, the
  // linked inspection's included; the tab counts both.
  const mapScope: MarkScope = {
    serviceRecordId,
    linkedInspectionId: conditionMap?.linkedInspectionId ?? null,
    openedAt: conditionMap?.openedAt ?? null,
  }
  const [markCount, setMarkCount] = useState(() =>
    conditionMap ? splitMarks(conditionMap.marks, mapScope).own.length : 0
  )
  // Whether this job's invoice prints the map: the job's own answer when it
  // has given one, else what the design does for every invoice.
  const [onInvoice, setOnInvoice] = useState<boolean>(
    conditionMap?.onInvoice ?? conditionMap?.byDesign ?? false
  )
  const [savingOnInvoice, setSavingOnInvoice] = useState(false)
  // On a sent invoice the switch still works, but the sent copy keeps its
  // map until it is sent again, so it asks first rather than seem to fail.
  const [pendingOnInvoice, setPendingOnInvoice] = useState<boolean | null>(null)
  const requestOnInvoice = (next: boolean) => {
    if (conditionMap?.sentAt) setPendingOnInvoice(next)
    else void toggleOnInvoice(next)
  }

  const toggleOnInvoice = async (next: boolean) => {
    const before = onInvoice
    setOnInvoice(next)
    setSavingOnInvoice(true)
    const result = await setConditionMapOnInvoice(serviceRecordId, next)
    setSavingOnInvoice(false)
    if (!result.success) {
      setOnInvoice(before)
      toast.error(result.error || t('modern.media.onInvoiceFailed'))
    }
  }

  // The page hands over diagnostics and documents as one list, as the old
  // documents tab showed them; here each has a tab of its own.
  const diagnostics = documents.filter((file) => file.category === 'diagnostic')
  const otherDocuments = documents.filter((file) => file.category !== 'diagnostic')

  const total = images.length + dropoff.length + videos.length + documents.length
  // Everything on the job in the order it arrived, whichever tab it is filed
  // under. The status reports are not files and keep to their own tab.
  const everything = [...images, ...dropoff, ...documents, ...videos].sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
  )

  // A tab under a plan cap says how much of it is used, as the old photo tab did.
  const tabs: { value: FileTab; label: string; count: number; max?: number }[] = [
    { value: 'all', label: t('modern.media.tabs.all'), count: total },
    {
      value: 'images',
      label: t('modern.media.tabs.photos'),
      count: images.length,
      max: capOf(maxImages),
    },
    {
      value: 'dropoff',
      label: t('modern.media.tabs.dropoff'),
      count: dropoff.length + markCount,
    },
    {
      value: 'documents',
      label: t('header.tabs.documents'),
      count: otherDocuments.length,
      max: capOf(maxDocuments),
    },
    {
      value: 'diagnostics',
      label: t('modern.media.tabs.diagnostics'),
      count: diagnostics.length,
      max: capOf(maxDiagnostics),
    },
    { value: 'video', label: t('header.tabs.video'), count: videos.length },
    ...(statusReports
      ? [
          {
            value: 'statusReports' as const,
            label: t('header.tabs.statusReports'),
            count: statusReports.count,
          },
        ]
      : []),
  ]
  return (
    <div
      id="files-media"
      data-testid="files-media"
      className="scroll-mt-4"
      onInput={(e) => e.stopPropagation()}
      onSubmit={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
          e.preventDefault()
          e.target.blur()
        }
      }}
    >
      <AppCard
        icon={Paperclip}
        title={t('modern.filesTitle')}
        action={
          <div className="flex items-center gap-3">
            <span className="hidden text-xs text-muted-foreground @2xl:inline">
              {t('modern.media.summary', { count: total })}
            </span>
            {/* For the photo taken out at the car: a code the phone scans. */}
            {/* On the drop-off tab the same button hands over the walk round
                the car instead. */}
            {!readOnly && (
              <PhotoHandoffButton
                serviceRecordId={serviceRecordId}
                purpose={tab === 'dropoff' ? 'dropoff' : 'photos'}
              />
            )}
          </div>
        }
        // The room the card has, not the screen, decides what fits its header.
        className="@container"
        contentClassName="p-0"
      >
        <div
          role="tablist"
          aria-label={t('modern.filesTitle')}
          className="flex gap-1 overflow-x-auto border-b border-card-edge px-5 scrollbar-none"
        >
          {tabs.map((item) => (
            <button
              key={item.value}
              type="button"
              role="tab"
              aria-selected={tab === item.value}
              onClick={() => setTab(item.value)}
              className={cn(
                '-mb-px flex h-10 shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap border-b-2 px-3 text-sm transition-colors',
                tab === item.value
                  ? 'border-primary font-semibold text-foreground'
                  : 'border-transparent font-medium text-muted-foreground hover:text-foreground'
              )}
            >
              {item.label}
              <span className="rounded bg-muted px-1.5 text-[11px] tabular-nums text-foreground">
                {item.max !== undefined ? `${item.count} / ${item.max}` : item.count}
              </span>
            </button>
          ))}
        </div>

        {/* Each grid is keyed by its tab, so switching tabs starts it from the
            job's files rather than from the last tab's tiles. */}
        <div role="tabpanel" className="@container">
          {tab === 'all' && (
            <MediaGrid
              key="all"
              kind="all"
              serviceRecordId={serviceRecordId}
              files={everything}
              readOnly={readOnly}
              caps={{ image: capOf(maxImages), document: capOf(maxDocuments) }}
              customerId={customerId}
            />
          )}
          {tab === 'images' && (
            <MediaGrid
              key="image"
              kind="image"
              serviceRecordId={serviceRecordId}
              files={images}
              readOnly={readOnly}
              max={capOf(maxImages)}
              customerId={customerId}
            />
          )}
          {tab === 'dropoff' && (
            <>
              {conditionMap && (
                <div className="border-b px-5 pt-4 pb-4">
                  <ConditionMapCard
                    vehicle={{ id: conditionMap.vehicleId, bodyType: conditionMap.bodyType }}
                    scope={mapScope}
                    types={conditionMap.types}
                    initialMarks={conditionMap.marks}
                    serviceType={serviceType}
                    readOnly={readOnly}
                    onCountChange={(own) => setMarkCount(own)}
                  />
                  <label className="mt-4 flex items-start gap-2.5 text-sm">
                    <Checkbox
                      className="mt-0.5"
                      checked={onInvoice}
                      disabled={savingOnInvoice || readOnly}
                      onCheckedChange={(checked) => requestOnInvoice(checked === true)}
                      data-testid="condition-map-on-invoice"
                    />
                    <span className="min-w-0">
                      <span className="block font-medium">{t('modern.media.onInvoice')}</span>
                      <span className="block text-xs text-muted-foreground">
                        {conditionMap.byDesign
                          ? t('modern.media.onInvoiceByDesign')
                          : t('modern.media.onInvoiceHint')}
                      </span>
                      <SentCopyNote sentAt={conditionMap.sentAt} className="mt-1" />
                    </span>
                  </label>
                  <SentCopyConfirm
                    open={pendingOnInvoice !== null}
                    onConfirm={() => {
                      const next = pendingOnInvoice
                      setPendingOnInvoice(null)
                      if (next !== null) void toggleOnInvoice(next)
                    }}
                    onCancel={() => setPendingOnInvoice(null)}
                  />
                </div>
              )}
              <p className="px-5 pt-4 text-[13px] text-muted-foreground">
                {t('modern.media.dropoffHint')}
              </p>
              <MediaGrid
                key="dropoff"
                kind="dropoff"
                serviceRecordId={serviceRecordId}
                files={dropoff}
                readOnly={readOnly}
                max={MAX_DROPOFF}
              />
            </>
          )}
          {tab === 'documents' && (
            <MediaGrid
              key="document"
              kind="document"
              serviceRecordId={serviceRecordId}
              files={otherDocuments}
              readOnly={readOnly}
              max={capOf(maxDocuments)}
            />
          )}
          {tab === 'diagnostics' && (
            <MediaGrid
              key="diagnostic"
              kind="diagnostic"
              serviceRecordId={serviceRecordId}
              files={diagnostics}
              readOnly={readOnly}
              max={capOf(maxDiagnostics)}
            />
          )}
          {tab === 'video' && (
            <MediaGrid
              key="video"
              kind="video"
              serviceRecordId={serviceRecordId}
              files={videos}
              readOnly={readOnly}
            />
          )}
          {tab === 'statusReports' && statusReports && (
            <div className="p-5 pt-4" data-testid="status-reports-section">
              <fieldset disabled={readOnly} className="contents">
                {statusReports.list}
              </fieldset>
            </div>
          )}
        </div>
      </AppCard>
    </div>
  )
}
