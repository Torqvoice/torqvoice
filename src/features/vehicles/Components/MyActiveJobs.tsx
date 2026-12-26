'use client'

import { statusBadgeClass } from '@/lib/status-colors'
import { useTableKeyboardNav } from '@/hooks/use-table-keyboard-nav'
import { formatQuantity } from '@/lib/format-quantity'
import { interactiveRow } from '@/lib/interactive-row'
import { useRef, useState, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import {
  Camera,
  ClipboardCheck,
  FileVideo,
  ImageIcon,
  Loader2,
  Video,
  Wrench,
  Clock,
  Pause,
  Timer,
  Plus,
  ScanBarcode,
  Package,
  Square,
} from 'lucide-react'
import { FindingForm } from '@/features/vehicles/Components/FindingForm'
import { AppCard } from '@/components/app-card'
import { Button } from '@/components/ui/button'
import { ButtonGroup } from '@/components/ui/button-group'
import { Badge } from '@/components/ui/badge'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
  DrawerFooter,
} from '@/components/ui/drawer'
import { toast } from 'sonner'
import { compressImage } from '@/lib/compress-image'
import { addServiceAttachment } from '@/features/vehicles/Actions/addServiceAttachment'
import { addPartToServiceRecord } from '@/features/vehicles/Actions/addPartToServiceRecord'
import { lookupPartByBarcode } from '@/features/inventory/Actions/lookupPartByBarcode'
import { BarcodeScannerDialog } from '@/components/barcode-scanner-dialog'
import { InventoryPartForm } from '@/features/inventory/Components/InventoryPartForm'
import { CreateStatusReportDialog } from '@/features/status-reports/Components/CreateStatusReportDialog'
import { SendStatusReportDialog } from '@/features/status-reports/Components/SendStatusReportDialog'
import type { MyActiveJob } from '@/features/vehicles/Actions/getMyActiveJobs'
import { useTimeClock } from '@/features/time-tracking/Components/TimeClockProvider'
import { useTick } from '@/features/time-tracking/hooks/useTick'
import { formatElapsed } from '@/features/time-tracking/Lib/timesheet'
import { cn } from '@/lib/utils'
import { vehicleName } from '@/lib/vehicle-name'

interface MyActiveJobsProps {
  jobs: MyActiveJob[]
  smsEnabled: boolean
  emailEnabled: boolean
  telegramEnabled: boolean
  /** Render a card saying so when there are no jobs, instead of nothing at all. */
  showEmpty?: boolean
}

const STATUS_ICON: Record<string, typeof Wrench> = {
  'in-progress': Wrench,
  pending: Clock,
  'waiting-parts': Pause,
}

export function MyActiveJobs({
  jobs,
  smsEnabled,
  emailEnabled,
  telegramEnabled,
  showEmpty = false,
}: MyActiveJobsProps) {
  const t = useTranslations('dashboard.myJobs')
  const tClock = useTranslations('timeTracking.job')
  const router = useRouter()
  // The clock lives here rather than on the work order page: this list is
  // where a technician already is, and everyone who sees it owns a
  // technician row, so the button never has to explain itself away.
  const clock = useTimeClock()
  const now = useTick(clock.open !== null)
  const [uploading, setUploading] = useState<{ jobId: string; type: 'photo' | 'video' } | null>(
    null
  )
  const tableNav = useTableKeyboardNav()
  const [imageCounts, setImageCounts] = useState<Record<string, number>>(() =>
    Object.fromEntries(jobs.map((j) => [j.id, j.imageCount]))
  )
  const fileInputRefs = useRef<Record<string, HTMLInputElement | null>>({})
  const videoInputRefs = useRef<Record<string, HTMLInputElement | null>>({})
  const [videoCounts, setVideoCounts] = useState<Record<string, number>>(() =>
    Object.fromEntries(jobs.map((j) => [j.id, j.videoCount]))
  )

  // Barcode scanner state
  const [scannerOpen, setScannerOpen] = useState(false)
  const [scanJobId, setScanJobId] = useState<string | null>(null)
  const [pendingBarcode, setPendingBarcode] = useState('')
  const [showPartForm, setShowPartForm] = useState(false)
  const [showAddDialog, setShowAddDialog] = useState(false)
  const [scannedPart, setScannedPart] = useState<{
    id: string
    name: string
    partNumber: string | null
    barcode: string | null
    quantity: number
    trackStock?: boolean
    unit: string | null
    category: string | null
    sellPrice: number
    unitCost: number
    costTaxPercent?: number | null
  } | null>(null)
  const [addQty, setAddQty] = useState(1)
  const [addingPart, setAddingPart] = useState(false)
  const [partCounts, setPartCounts] = useState<Record<string, number>>(() =>
    Object.fromEntries(jobs.map((j) => [j.id, j.partCount]))
  )

  const [statusReportJobId, setStatusReportJobId] = useState<string | null>(null)
  const [sendReportId, setSendReportId] = useState<string | null>(null)
  const [sendReportJobId, setSendReportJobId] = useState<string | null>(null)
  const [observationTarget, setObservationTarget] = useState<{
    vehicleId: string
    serviceRecordId: string
  } | null>(null)

  // Every hook stays above the return for an empty list: this card is mounted
  // through both, and a job coming or going must not change how many run.
  const handleBarcodeScan = useCallback(
    async (barcode: string) => {
      if (!scanJobId) return
      setScannerOpen(false)

      const result = await lookupPartByBarcode(barcode)
      setPendingBarcode(barcode)
      if (result.success && result.data) {
        setScannedPart(result.data)
        setAddQty(1)
        setShowAddDialog(true)
      } else {
        // Part not found — offer to create it
        setScannedPart(null)
        setShowPartForm(true)
      }
    },
    [scanJobId]
  )

  const handlePartFormClose = useCallback(
    async (open: boolean) => {
      setShowPartForm(open)
      if (!open && pendingBarcode && scanJobId) {
        // After creating a part, look it up and add to job
        const result = await lookupPartByBarcode(pendingBarcode)
        if (result.success && result.data) {
          setScannedPart(result.data)
          setAddQty(1)
          setShowAddDialog(true)
        }
        setPendingBarcode('')
        router.refresh()
      }
    },
    [pendingBarcode, scanJobId, router]
  )

  if (jobs.length === 0) {
    if (!showEmpty) return null
    return (
      <AppCard icon={Wrench} title={t('title')} description={t('description')}>
        <p className="py-6 text-center text-sm text-muted-foreground">{t('empty')}</p>
      </AppCard>
    )
  }

  const clockButton = (jobId: string, className?: string) => {
    const runningHere = clock.open?.serviceRecordId === jobId
    return runningHere ? (
      <Button
        variant="outline"
        size="sm"
        className={cn(
          'h-9 border-primary/50 bg-primary/10 text-foreground hover:bg-primary/15',
          className
        )}
        disabled={clock.busy}
        onClick={() => void clock.stop()}
      >
        {clock.busy ? (
          <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
        ) : (
          <span className="relative mr-1.5 flex size-2" aria-hidden>
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-primary opacity-60" />
            <span className="relative inline-flex size-2 rounded-full bg-primary" />
          </span>
        )}
        <span className="font-mono text-xs tabular-nums">
          {formatElapsed(now.getTime() - new Date(clock.open?.startedAt ?? 0).getTime())}
        </span>
        <span className="ml-1.5 hidden sm:inline">{tClock('clockOut')}</span>
        <Square className="ml-1.5 h-3 w-3 fill-current opacity-70" />
      </Button>
    ) : (
      <Button
        size="sm"
        className={cn('h-9', className)}
        disabled={clock.busy}
        onClick={() => void clock.start(jobId)}
        title={clock.open ? tClock('switchHint', { job: clock.open.jobTitle }) : undefined}
      >
        {clock.busy ? (
          <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
        ) : (
          <Timer className="mr-1.5 h-4 w-4" />
        )}
        {clock.open ? tClock('switchHere') : tClock('clockIn')}
      </Button>
    )
  }

  const handleCameraClick = (jobId: string) => {
    fileInputRefs.current[jobId]?.click()
  }

  const handleScanClick = (jobId: string) => {
    setScanJobId(jobId)
    setScannerOpen(true)
  }

  const handleAddPartToJob = async (qty: number) => {
    if (!scannedPart || !scanJobId) return
    setAddingPart(true)
    const price = scannedPart.sellPrice > 0 ? scannedPart.sellPrice : scannedPart.unitCost
    const addResult = await addPartToServiceRecord({
      serviceRecordId: scanJobId,
      partNumber: scannedPart.partNumber || undefined,
      name: scannedPart.name,
      quantity: qty,
      unit: scannedPart.unit ?? null,
      category: scannedPart.category ?? null,
      unitPrice: price,
      total: price * qty,
      unitCost: scannedPart.unitCost,
      costTaxPercent: scannedPart.costTaxPercent ?? null,
      inventoryPartId: scannedPart.id,
    })
    setAddingPart(false)
    if (addResult.success) {
      toast.success(t('partAdded', { name: scannedPart.name }))
      setPartCounts((prev) => ({ ...prev, [scanJobId]: (prev[scanJobId] || 0) + qty }))
      setShowAddDialog(false)
      router.refresh()
    } else {
      toast.error(addResult.error || t('partAddFailed'))
    }
  }

  const handleFileSelect = async (jobId: string, files: FileList | null) => {
    if (!files || files.length === 0) return
    setUploading({ jobId, type: 'photo' })

    let uploaded = 0
    for (let i = 0; i < files.length; i++) {
      let file = files[i]
      if (!file.type.startsWith('image/')) continue

      try {
        file = await compressImage(file)
        const formData = new FormData()
        formData.append('file', file)

        const res = await fetch('/api/protected/upload/service-files', {
          method: 'POST',
          body: formData,
        })

        if (!res.ok) {
          const err = await res.json()
          toast.error(err.error || t('uploadFailed'))
          continue
        }

        const data = await res.json()
        await addServiceAttachment({
          serviceRecordId: jobId,
          attachment: {
            fileName: data.fileName,
            fileUrl: data.url,
            fileType: data.fileType,
            fileSize: data.fileSize,
            category: 'image',
            includeInInvoice: true,
          },
        })
        uploaded++
      } catch {
        toast.error(t('uploadFailed'))
      }
    }

    if (uploaded > 0) {
      toast.success(t('uploadSuccess', { count: uploaded }))
      setImageCounts((prev) => ({
        ...prev,
        [jobId]: (prev[jobId] || 0) + uploaded,
      }))
      router.refresh()
    }

    setUploading(null)
    const input = fileInputRefs.current[jobId]
    if (input) input.value = ''
  }

  const handleVideoSelect = async (jobId: string, files: FileList | null) => {
    if (!files || files.length === 0) return
    setUploading({ jobId, type: 'video' })

    let uploaded = 0
    for (let i = 0; i < files.length; i++) {
      const file = files[i]
      if (!file.type.startsWith('video/')) continue

      try {
        const formData = new FormData()
        formData.append('file', file)

        const res = await fetch('/api/protected/upload/service-files', {
          method: 'POST',
          body: formData,
        })

        if (!res.ok) {
          const err = await res.json()
          toast.error(err.error || t('uploadFailed'))
          continue
        }

        const data = await res.json()
        await addServiceAttachment({
          serviceRecordId: jobId,
          attachment: {
            fileName: data.fileName,
            fileUrl: data.url,
            fileType: data.fileType,
            fileSize: data.fileSize,
            category: 'video',
            includeInInvoice: false,
          },
        })
        uploaded++
      } catch {
        toast.error(t('uploadFailed'))
      }
    }

    if (uploaded > 0) {
      toast.success(t('videoUploadSuccess', { count: uploaded }))
      setVideoCounts((prev) => ({
        ...prev,
        [jobId]: (prev[jobId] || 0) + uploaded,
      }))
      router.refresh()
    }

    setUploading(null)
    const vinput = videoInputRefs.current[jobId]
    if (vinput) vinput.value = ''
  }

  return (
    <TooltipProvider>
      <AppCard
        icon={Wrench}
        title={t('title')}
        description={t('description')}
        badge={jobs.length || undefined}
        contentClassName="p-0"
      >
        {/* The row switches on the card's own width, not the window's: with the
            sidebar open a tablet or small laptop leaves the card far narrower
            than the viewport breakpoint assumed, and the inline buttons ran
            over the job title. */}
        <div className="@container divide-y" {...tableNav.containerProps}>
          {jobs.map((job) => {
            const StatusIcon = STATUS_ICON[job.status] || Wrench
            const statusColor =
              statusBadgeClass('workOrder', job.status) || 'bg-muted text-muted-foreground'
            const isUploadingPhoto = uploading?.jobId === job.id && uploading.type === 'photo'
            const isUploadingVideo = uploading?.jobId === job.id && uploading.type === 'video'
            const isUploading = uploading?.jobId === job.id
            const imgCount = imageCounts[job.id] || 0
            const vidCount = videoCounts[job.id] || 0
            const prtCount = partCounts[job.id] || 0

            return (
              <div key={job.id} className="px-4 py-2">
                {/* Wraps rather than overlaps: a language whose labels do not fit
                    beside the title puts the buttons on a line of their own. */}
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                  <div
                    className="flex min-w-0 flex-1 basis-40 cursor-pointer items-center gap-3 hover:opacity-80"
                    {...interactiveRow(() =>
                      router.push(
                        job.vehicleId
                          ? `/vehicles/${job.vehicleId}/service/${job.id}`
                          : `/sales/${job.id}`
                      )
                    )}
                  >
                    <div
                      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${statusColor}`}
                    >
                      <StatusIcon className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="flex items-center gap-2 font-medium text-sm truncate">
                        <span className="truncate">{job.title}</span>
                        {clock.open?.serviceRecordId === job.id && (
                          <span className="relative flex size-2 shrink-0" aria-hidden>
                            <span className="absolute inline-flex size-full animate-ping rounded-full bg-primary opacity-60" />
                            <span className="relative inline-flex size-2 rounded-full bg-primary" />
                          </span>
                        )}
                      </p>
                      <p className="text-xs text-muted-foreground truncate">
                        {job.vehicle
                          ? `${vehicleName(job.vehicle)}${job.vehicle.licensePlate ? ` · ${job.vehicle.licensePlate}` : ''}`
                          : (job.customer?.name ?? '')}
                      </p>
                    </div>
                  </div>
                  {/* Wide card: inline buttons */}
                  <div className="hidden max-w-full flex-wrap items-center justify-end gap-2 @6xl:flex">
                    <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      {imgCount > 0 && (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span className="flex items-center gap-0.5">
                              <ImageIcon className="h-3 w-3" />
                              {imgCount}
                            </span>
                          </TooltipTrigger>
                          <TooltipContent>{t('photo')}</TooltipContent>
                        </Tooltip>
                      )}
                      {vidCount > 0 && (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span className="flex items-center gap-0.5">
                              <Video className="h-3 w-3" />
                              {vidCount}
                            </span>
                          </TooltipTrigger>
                          <TooltipContent>{t('video')}</TooltipContent>
                        </Tooltip>
                      )}
                      {prtCount > 0 && (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span className="flex items-center gap-0.5">
                              <Package className="h-3 w-3" />
                              {prtCount}
                            </span>
                          </TooltipTrigger>
                          <TooltipContent>{t('parts')}</TooltipContent>
                        </Tooltip>
                      )}
                    </div>
                    {clockButton(job.id)}
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-9"
                      disabled={isUploading}
                      onClick={() => handleCameraClick(job.id)}
                    >
                      {isUploadingPhoto ? (
                        <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                      ) : (
                        <Camera className="mr-1.5 h-4 w-4" />
                      )}
                      {t('addPhoto')}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-9"
                      disabled={isUploading}
                      onClick={() => videoInputRefs.current[job.id]?.click()}
                    >
                      {isUploadingVideo ? (
                        <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                      ) : (
                        <Video className="mr-1.5 h-4 w-4" />
                      )}
                      {t('addVideo')}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-9"
                      onClick={() => handleScanClick(job.id)}
                    >
                      <ScanBarcode className="mr-1.5 h-4 w-4" />
                      {t('scanPart')}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-9"
                      onClick={() => setStatusReportJobId(job.id)}
                    >
                      <FileVideo className="mr-1.5 h-4 w-4" />
                      {t('statusReport')}
                    </Button>
                    {job.vehicleId && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-9"
                        onClick={() =>
                          setObservationTarget({
                            vehicleId: job.vehicleId as string,
                            serviceRecordId: job.id,
                          })
                        }
                      >
                        <ClipboardCheck className="mr-1.5 h-4 w-4" />
                        {t('observation')}
                      </Button>
                    )}
                  </div>
                  {/* Narrow card: counters only */}
                  <div className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground @6xl:hidden">
                    {imgCount > 0 && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span className="flex items-center gap-0.5">
                            <ImageIcon className="h-3 w-3" />
                            {imgCount}
                          </span>
                        </TooltipTrigger>
                        <TooltipContent>{t('photo')}</TooltipContent>
                      </Tooltip>
                    )}
                    {vidCount > 0 && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span className="flex items-center gap-0.5">
                            <Video className="h-3 w-3" />
                            {vidCount}
                          </span>
                        </TooltipTrigger>
                        <TooltipContent>{t('video')}</TooltipContent>
                      </Tooltip>
                    )}
                    {prtCount > 0 && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span className="flex items-center gap-0.5">
                            <Package className="h-3 w-3" />
                            {prtCount}
                          </span>
                        </TooltipTrigger>
                        <TooltipContent>{t('parts')}</TooltipContent>
                      </Tooltip>
                    )}
                  </div>
                </div>
                {/* Narrow card: action buttons on two rows */}
                <div className="mt-2 flex flex-col gap-1.5 @6xl:hidden">
                  {clockButton(job.id, 'w-full')}
                  <ButtonGroup className="w-full">
                    <Button
                      variant="outline"
                      size="sm"
                      className="flex-1 h-9"
                      disabled={isUploading}
                      onClick={() => handleCameraClick(job.id)}
                    >
                      {isUploadingPhoto ? (
                        <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Camera className="mr-1 h-3.5 w-3.5" />
                      )}
                      {t('photo')}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="flex-1 h-9"
                      disabled={isUploading}
                      onClick={() => videoInputRefs.current[job.id]?.click()}
                    >
                      {isUploadingVideo ? (
                        <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Video className="mr-1 h-3.5 w-3.5" />
                      )}
                      {t('video')}
                    </Button>
                  </ButtonGroup>
                  <ButtonGroup className="w-full">
                    <Button
                      variant="outline"
                      size="sm"
                      className="flex-1 h-9"
                      onClick={() => handleScanClick(job.id)}
                    >
                      <ScanBarcode className="mr-1 h-3.5 w-3.5" />
                      {t('parts')}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="flex-1 h-9"
                      onClick={() => setStatusReportJobId(job.id)}
                    >
                      <FileVideo className="mr-1 h-3.5 w-3.5" />
                      {t('report')}
                    </Button>
                    {job.vehicleId && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="flex-1 h-9"
                        onClick={() =>
                          setObservationTarget({
                            vehicleId: job.vehicleId as string,
                            serviceRecordId: job.id,
                          })
                        }
                      >
                        <ClipboardCheck className="mr-1 h-3.5 w-3.5" />
                        {t('observation')}
                      </Button>
                    )}
                  </ButtonGroup>
                </div>
                <input
                  ref={(el) => {
                    fileInputRefs.current[job.id] = el
                  }}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  multiple
                  className="hidden"
                  onChange={(e) => handleFileSelect(job.id, e.target.files)}
                />
                <input
                  ref={(el) => {
                    videoInputRefs.current[job.id] = el
                  }}
                  type="file"
                  accept="video/*"
                  capture="environment"
                  className="hidden"
                  onChange={(e) => handleVideoSelect(job.id, e.target.files)}
                />
              </div>
            )
          })}
        </div>
      </AppCard>

      <BarcodeScannerDialog
        open={scannerOpen}
        onOpenChange={setScannerOpen}
        onScan={handleBarcodeScan}
        title={t('scanPart')}
      />

      {/* Quantity selection drawer when part is found */}
      <Drawer open={showAddDialog} onOpenChange={setShowAddDialog}>
        <DrawerContent aria-describedby={undefined}>
          <DrawerHeader>
            <DrawerTitle>{t('scanPart')}</DrawerTitle>
          </DrawerHeader>
          {scannedPart && (
            <div className="px-4">
              <div className="flex items-center gap-3 rounded-lg border p-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10">
                  <Package className="h-5 w-5 text-primary" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="font-medium truncate">{scannedPart.name}</p>
                  <div className="flex items-center gap-2 text-sm text-muted-foreground">
                    {scannedPart.partNumber && (
                      <span className="font-mono text-xs">{scannedPart.partNumber}</span>
                    )}
                    {scannedPart.category && (
                      <Badge variant="secondary" className="text-[10px]">
                        {scannedPart.category}
                      </Badge>
                    )}
                  </div>
                </div>
                {scannedPart.trackStock !== false && (
                  <div className="text-right text-sm text-muted-foreground shrink-0">
                    {t('inStock', {
                      quantity: formatQuantity(scannedPart.quantity, scannedPart.unit),
                    })}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-center gap-4 py-6">
                <Button
                  variant="outline"
                  size="icon"
                  className="h-12 w-12 rounded-full text-lg"
                  onClick={() => setAddQty(Math.max(1, addQty - 1))}
                  disabled={addingPart || addQty <= 1}
                >
                  -
                </Button>
                <span className="w-16 text-center text-3xl font-semibold tabular-nums">
                  {addQty}
                </span>
                <Button
                  variant="outline"
                  size="icon"
                  className="h-12 w-12 rounded-full text-lg"
                  onClick={() => setAddQty(addQty + 1)}
                  disabled={addingPart}
                >
                  +
                </Button>
              </div>
            </div>
          )}
          <DrawerFooter>
            <Button
              size="lg"
              className="w-full"
              onClick={() => handleAddPartToJob(addQty)}
              disabled={addingPart}
            >
              {addingPart ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Plus className="mr-2 h-4 w-4" />
              )}
              {t('addToJob', { qty: addQty })}
            </Button>
          </DrawerFooter>
        </DrawerContent>
      </Drawer>

      {/* Full part form for creating new parts */}
      <InventoryPartForm
        key={pendingBarcode || 'job-new'}
        open={showPartForm}
        onOpenChange={handlePartFormClose}
        initialBarcode={pendingBarcode}
      />

      {statusReportJobId &&
        (() => {
          const job = jobs.find((j) => j.id === statusReportJobId)
          if (!job) return null
          return (
            <CreateStatusReportDialog
              open={!!statusReportJobId}
              onOpenChange={(open) => {
                if (!open) setStatusReportJobId(null)
              }}
              serviceRecordId={statusReportJobId}
              vehicleName={job.vehicle ? `${vehicleName(job.vehicle)}` : job.title}
              customer={job.customer}
              smsEnabled={smsEnabled}
              emailEnabled={emailEnabled}
              telegramEnabled={telegramEnabled}
              onCreated={(reportId) => {
                const currentJobId = statusReportJobId
                setStatusReportJobId(null)
                if (job.customer) {
                  setSendReportId(reportId)
                  setSendReportJobId(currentJobId)
                }
              }}
            />
          )
        })()}

      {sendReportId &&
        (() => {
          const job = sendReportJobId ? jobs.find((j) => j.id === sendReportJobId) : null
          if (!job?.customer) return null
          return (
            <SendStatusReportDialog
              open={!!sendReportId}
              onOpenChange={(open) => {
                if (!open) {
                  setSendReportId(null)
                  setSendReportJobId(null)
                }
              }}
              reportId={sendReportId}
              customer={job.customer}
              smsEnabled={smsEnabled}
              emailEnabled={emailEnabled}
              telegramEnabled={telegramEnabled}
            />
          )
        })()}

      {observationTarget && (
        <FindingForm
          open={true}
          onOpenChange={(open) => {
            if (!open) setObservationTarget(null)
          }}
          vehicleId={observationTarget.vehicleId}
          serviceRecordId={observationTarget.serviceRecordId}
        />
      )}
    </TooltipProvider>
  )
}
