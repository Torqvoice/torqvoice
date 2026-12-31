'use client'

import { AppCard } from '@/components/app-card'
import { useRef, useState } from 'react'
import { useFormatter, useNow, useTranslations } from 'next-intl'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Card, CardHeader, CardContent, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { useGlassModal } from '@/components/glass-modal'
import {
  AlertTriangle,
  ArrowLeftRight,
  ChevronDown,
  ChevronRight,
  DatabaseBackup,
  Download,
  FileArchive,
  FileSpreadsheet,
  Loader2,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react'
import { ReadOnlyBanner, ReadOnlyWrapper } from '../read-only-guard'
import {
  SUPPORT_OPEN_EVENT,
  isSupportBubbleHidden,
  setSupportBubbleHidden,
} from '@/features/support/Lib/supportVisibility'
import { SampleDataCard } from '@/features/onboarding/Components/SampleDataCard'
import { ImportWizard } from '@/features/import/Components/ImportWizard'
import { ImportHistoryCard } from '@/features/import/Components/ImportHistoryCard'
import type { ImportEntity } from '@/features/import/Lib/fields'
import { deleteContent } from '@/features/settings/Actions/deleteContent'
import { deleteWorkshop } from '@/features/team/Actions/deleteWorkshop'
import { deleteAccount } from '@/features/settings/Actions/deleteAccount'
import { signOut } from '@/lib/auth-client'
import { resetAnalytics } from '@/lib/analytics'
import type { ReauthRequirement } from '@/lib/reauth'
import type { BackupDestinationSummary } from '@/features/integrations/Actions/backupActions'
import { PlatformBackupsCard } from '@/features/integrations/Components/PlatformBackupsCard'
import type { PlatformBackupOverview } from '@/features/integrations/Lib/backup-types'
import { ReauthField } from './reauth-field'
import { toast } from 'sonner'
import { useRouter } from 'next/navigation'
import { fileNameFromDisposition } from '@/lib/content-disposition'

interface ContentCounts {
  vehicles: number
  customers: number
  quotes: number
  inventory: number
  inspections: number
  technicians: number
  inspectionTemplates: number
  notifications: number
  smsMessages: number
  scheduledMessages: number
  customFields: number
}

interface ExportOptions {
  settings: boolean
  customers: boolean
  vehicles: boolean
  quotes: boolean
  inventory: boolean
  customFields: boolean
  technicians: boolean
  inspections: boolean
  auditLogs: boolean
  smsMessages: boolean
  scheduledMessages: boolean
  notifications: boolean
  tireHotel: boolean
  workshopConfig: boolean
  files: boolean
}

const OPTION_META: { key: keyof ExportOptions; labelKey: string; descKey: string }[] = [
  { key: 'settings', labelKey: 'optSettings', descKey: 'optSettingsDesc' },
  { key: 'customers', labelKey: 'optCustomers', descKey: 'optCustomersDesc' },
  { key: 'vehicles', labelKey: 'optVehicles', descKey: 'optVehiclesDesc' },
  { key: 'quotes', labelKey: 'optQuotes', descKey: 'optQuotesDesc' },
  { key: 'inventory', labelKey: 'optInventory', descKey: 'optInventoryDesc' },
  { key: 'technicians', labelKey: 'optTechnicians', descKey: 'optTechniciansDesc' },
  { key: 'inspections', labelKey: 'optInspections', descKey: 'optInspectionsDesc' },
  { key: 'auditLogs', labelKey: 'optAuditLogs', descKey: 'optAuditLogsDesc' },
  { key: 'smsMessages', labelKey: 'optSmsMessages', descKey: 'optSmsMessagesDesc' },
  {
    key: 'scheduledMessages',
    labelKey: 'optScheduledMessages',
    descKey: 'optScheduledMessagesDesc',
  },
  { key: 'notifications', labelKey: 'optNotifications', descKey: 'optNotificationsDesc' },
  { key: 'customFields', labelKey: 'optCustomFields', descKey: 'optCustomFieldsDesc' },
  { key: 'tireHotel', labelKey: 'optTireHotel', descKey: 'optTireHotelDesc' },
  { key: 'workshopConfig', labelKey: 'optWorkshopConfig', descKey: 'optWorkshopConfigDesc' },
  { key: 'files', labelKey: 'optFiles', descKey: 'optFilesDesc' },
]

const ALL_TRUE: ExportOptions = {
  settings: true,
  customers: true,
  vehicles: true,
  quotes: true,
  inventory: true,
  customFields: true,
  technicians: true,
  inspections: true,
  auditLogs: true,
  smsMessages: true,
  scheduledMessages: true,
  notifications: true,
  tireHotel: true,
  workshopConfig: true,
  files: true,
}

export function DataSettings({
  contentCounts,
  lastBackupAt = null,
  workshopName = '',
  isOwner = false,
  hasSampleData = false,
  reauth = 'password',
  backupDestinations = [],
  platformBackup = null,
}: {
  contentCounts: ContentCounts
  lastBackupAt?: string | null
  workshopName?: string
  isOwner?: boolean
  hasSampleData?: boolean
  /** What the delete dialogs must ask for before the server will delete. */
  reauth?: ReauthRequirement
  /** Backup destinations connected under Integrations, with their last and next runs. */
  backupDestinations?: BackupDestinationSummary[]
  /** Backups by Torqvoice; null on a server without them, where the card is not shown. */
  platformBackup?: PlatformBackupOverview | null
}) {
  const t = useTranslations('settings')
  const format = useFormatter()
  // Keeps the "Last backup: x ago" label ticking without a reload.
  const now = useNow({ updateInterval: 60_000 })
  const router = useRouter()
  const modal = useGlassModal()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [exporting, setExporting] = useState(false)
  const [importing, setImporting] = useState(false)
  const [spreadsheetEntity, setSpreadsheetEntity] = useState<ImportEntity | null>(null)
  const [importRuns, setImportRuns] = useState(0)
  const tImport = useTranslations('dataImport.entry')
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [restoreOpen, setRestoreOpen] = useState(false)
  const [options, setOptions] = useState<ExportOptions>({ ...ALL_TRUE })
  // Kept apart from the data options so "Select all" never ticks it.
  const [includeSecrets, setIncludeSecrets] = useState(false)

  const allChecked = Object.values(options).every(Boolean)
  const noneChecked = Object.values(options).every((v) => !v)

  const toggleAll = () => {
    if (allChecked) {
      setOptions(
        Object.fromEntries(
          (Object.keys(ALL_TRUE) as (keyof ExportOptions)[]).map((key) => [key, false])
        ) as unknown as ExportOptions
      )
    } else {
      setOptions({ ...ALL_TRUE })
    }
  }

  const toggleOption = (key: keyof ExportOptions) => {
    setOptions((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  const handleExport = async () => {
    setExporting(true)
    try {
      const res = await fetch('/api/protected/backup/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ include: { ...options, secrets: includeSecrets } }),
      })
      if (!res.ok) {
        throw new Error('Export failed')
      }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download =
        fileNameFromDisposition(res.headers.get('Content-Disposition')) ??
        `torqvoice-backup-${new Date().toISOString().slice(0, 10)}.zip`
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
      modal.open('success', t('data.exportComplete'), t('data.exportCompleteMessage'))
    } catch {
      modal.open('error', t('data.exportFailed'), t('data.exportFailedMessage'))
    }
    setExporting(false)
  }

  const handleImport = async () => {
    if (!selectedFile) return

    setImporting(true)
    try {
      const isZip = selectedFile.name.endsWith('.zip')

      let res: Response

      if (isZip) {
        const buffer = await selectedFile.arrayBuffer()
        res = await fetch('/api/protected/backup/import', {
          method: 'POST',
          headers: { 'Content-Type': 'application/zip' },
          body: buffer,
        })
      } else {
        const text = await selectedFile.text()
        const json = JSON.parse(text)
        res = await fetch('/api/protected/backup/import', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(json),
        })
      }

      if (!res.ok) {
        const body = await res.json()
        // A refusal names its reason; the sentence for it is in the workshop's language.
        // The code is snake_case (`foreign_ids`), the message key camelCase (`foreignIds`).
        const code =
          typeof body.code === 'string'
            ? body.code.replace(/_([a-z])/g, (_: string, c: string) => c.toUpperCase())
            : ''
        throw new Error(
          code && t.has(`data.restoreRefused.${code}`)
            ? t(`data.restoreRefused.${code}`)
            : body.error || 'Import failed'
        )
      }

      setSelectedFile(null)
      if (fileInputRef.current) fileInputRef.current.value = ''
      setRestoreOpen(false)
      modal.open('success', t('data.importComplete'), t('data.importCompleteMessage'))
    } catch (err) {
      const message = err instanceof Error ? err.message : t('data.importFailed')
      modal.open('error', t('data.importFailed'), message)
    }
    setImporting(false)
  }

  // ── LubeLog import dialog ──────────────────────────────────────────────
  const lubelogInputRef = useRef<HTMLInputElement>(null)
  // The menu item that opened an import dialog is gone when the dialog closes,
  // so focus goes back to the button that opened the menu.
  const chooseAppRef = useRef<HTMLButtonElement>(null)
  const returnFocusToChooseApp = (event: Event) => {
    event.preventDefault()
    chooseAppRef.current?.focus()
  }
  const [lubelogOpen, setLubelogOpen] = useState(false)
  const [lubelogFile, setLubelogFile] = useState<File | null>(null)
  const [importingLubelog, setImportingLubelog] = useState(false)

  // Danger zone: delete workshop / delete account
  const [workshopDialogOpen, setWorkshopDialogOpen] = useState(false)
  const [workshopConfirmText, setWorkshopConfirmText] = useState('')
  const [deletingWorkshop, setDeletingWorkshop] = useState(false)
  const [accountDialogOpen, setAccountDialogOpen] = useState(false)
  const [accountConfirmText, setAccountConfirmText] = useState('')
  const [deletingAccount, setDeletingAccount] = useState(false)
  // The password or two-factor code the delete dialogs ask for, and the
  // server's refusal, shown in the dialog rather than a toast so it sits next
  // to the field it is about.
  const [reauthValue, setReauthValue] = useState('')
  const [reauthError, setReauthError] = useState<string | null>(null)
  const reauthReady = reauth === 'none' || reauthValue.trim() !== ''
  const reauthInput =
    reauth === 'password'
      ? { password: reauthValue }
      : reauth === 'totp'
        ? { totpCode: reauthValue }
        : {}
  const resetReauth = () => {
    setReauthValue('')
    setReauthError(null)
  }

  const handleDeleteWorkshop = async () => {
    if (workshopConfirmText !== workshopName || !reauthReady) return
    setDeletingWorkshop(true)
    setReauthError(null)
    try {
      const result = await deleteWorkshop({ confirmName: workshopConfirmText, ...reauthInput })
      if (result.success) {
        toast.success(t('account.deleteWorkshopSuccess'))
        // The layout resolves the next membership, or onboarding if none left.
        window.location.href = '/'
      } else {
        setReauthError(result.error || t('account.deleteWorkshopFailed'))
        setDeletingWorkshop(false)
      }
    } catch {
      toast.error(t('account.deleteWorkshopFailed'))
      setDeletingWorkshop(false)
    }
  }

  const handleDeleteAccount = async () => {
    if (accountConfirmText !== t('account.deleteAccountConfirmPhrase') || !reauthReady) return
    setDeletingAccount(true)
    setReauthError(null)
    try {
      const result = await deleteAccount(reauthInput)
      if (result.success) {
        await signOut()
        resetAnalytics()
        router.push('/auth/sign-in')
      } else {
        setReauthError(result.error || t('account.failedDeleteAccount'))
        setDeletingAccount(false)
      }
    } catch {
      toast.error(t('account.failedDeleteAccount'))
      setDeletingAccount(false)
    }
  }

  const handleLubeLogImport = async () => {
    if (!lubelogFile) return

    setImportingLubelog(true)
    try {
      const buffer = await lubelogFile.arrayBuffer()
      const res = await fetch('/api/protected/backup/import-lubelog', {
        method: 'POST',
        headers: { 'Content-Type': 'application/zip' },
        body: buffer,
      })

      if (!res.ok) {
        const body = await res.json()
        throw new Error(body.error || 'Import failed')
      }

      const result = await res.json()
      setLubelogFile(null)
      if (lubelogInputRef.current) lubelogInputRef.current.value = ''
      setLubelogOpen(false)
      modal.open(
        'success',
        t('data.lubelogImportComplete'),
        `Imported ${result.imported.vehicles} vehicles, ${result.imported.serviceRecords} service records, and ${result.imported.notes} notes.`
      )
    } catch (err) {
      const message = err instanceof Error ? err.message : t('data.importFailed')
      modal.open('error', t('data.importFailed'), message)
    }
    setImportingLubelog(false)
  }

  // ── Invoice Ninja import dialog ──────────────────────────────────────────
  const invoiceNinjaInputRef = useRef<HTMLInputElement>(null)
  const [invoiceNinjaOpen, setInvoiceNinjaOpen] = useState(false)
  const [invoiceNinjaFile, setInvoiceNinjaFile] = useState<File | null>(null)
  const [importingInvoiceNinja, setImportingInvoiceNinja] = useState(false)

  // Delete content state
  const [contentDialogOpen, setContentDialogOpen] = useState(false)
  const [contentConfirmText, setContentConfirmText] = useState('')
  const [deletingContent, setDeletingContent] = useState(false)
  const [tickedContent, setTickedContent] = useState({
    vehicles: false,
    customers: false,
    quotes: false,
    inventory: false,
    inspections: false,
    technicians: false,
    inspectionTemplates: false,
    notifications: false,
    smsMessages: false,
    customFields: false,
  })

  // Every inspection belongs to a vehicle and to a checklist, so deleting either
  // of those deletes the inspections as well. Shown as ticked, not only written.
  const inspectionsGoToo =
    contentCounts.inspections > 0 && (tickedContent.vehicles || tickedContent.inspectionTemplates)
  const contentSelections = {
    ...tickedContent,
    inspections: tickedContent.inspections || inspectionsGoToo,
  }

  const selectedContentCount = Object.values(contentSelections).filter(Boolean).length

  const handleDeleteContent = async () => {
    if (contentConfirmText !== t('account.deleteContentConfirmPhrase')) return
    if (selectedContentCount === 0) return
    setDeletingContent(true)
    try {
      const result = await deleteContent(contentSelections)
      if (result.success) {
        toast.success(t('account.contentDeleted'))
        setContentDialogOpen(false)
        setContentConfirmText('')
        setTickedContent({
          vehicles: false,
          customers: false,
          quotes: false,
          inventory: false,
          inspections: false,
          technicians: false,
          inspectionTemplates: false,
          notifications: false,
          smsMessages: false,
          customFields: false,
        })
        router.refresh()
      } else {
        toast.error(result.error || t('account.failedDeleteContent'))
      }
    } catch {
      toast.error(t('account.failedDeleteContent'))
    }
    setDeletingContent(false)
  }

  const handleInvoiceNinjaImport = async () => {
    if (!invoiceNinjaFile) return

    setImportingInvoiceNinja(true)
    try {
      const buffer = await invoiceNinjaFile.arrayBuffer()
      const res = await fetch('/api/protected/backup/import-invoice-ninja', {
        method: 'POST',
        headers: { 'Content-Type': 'application/zip' },
        body: buffer,
      })

      if (!res.ok) {
        const body = await res.json()
        throw new Error(body.error || 'Import failed')
      }

      const result = await res.json()
      setInvoiceNinjaFile(null)
      if (invoiceNinjaInputRef.current) invoiceNinjaInputRef.current.value = ''
      setInvoiceNinjaOpen(false)
      modal.open(
        'success',
        t('data.invoiceNinjaImportComplete'),
        `Imported ${result.imported.customers} customers, ${result.imported.products} products, ${result.imported.invoices} invoices, ${result.imported.documents} documents, and ${result.imported.payments} payments.`
      )
    } catch (err) {
      const message = err instanceof Error ? err.message : t('data.importFailed')
      modal.open('error', t('data.importFailed'), message)
    }
    setImportingInvoiceNinja(false)
  }

  return (
    <div className="space-y-6">
      <ReadOnlyBanner />
      <div>
        <h2 className="text-lg font-semibold">{t('data.title')}</h2>
        <p className="text-sm text-muted-foreground">{t('data.description')}</p>
      </div>

      {/* The whole-platform heartbeat, for a workshop without restore points of
          its own; one with them reads the same and more on its Backups card. */}
      {lastBackupAt &&
        platformBackup?.active !== true &&
        (() => {
          const ageHours = (now.getTime() - new Date(lastBackupAt).getTime()) / 3_600_000
          // Hourly schedule: green while fresh, amber once a couple of runs were
          // missed, red when a whole day has passed.
          const dot =
            ageHours < 3 ? 'bg-emerald-500' : ageHours < 26 ? 'bg-amber-500' : 'bg-red-500'
          return (
            <AppCard
              id="data-protection"
              icon={ShieldCheck}
              title={t('data.backupStatus.title')}
              className="gap-2 border border-primary/30 shadow-sm"
              contentClassName="space-y-2"
            >
              <p className="text-sm text-muted-foreground">{t('data.backupStatus.description')}</p>
              <p className="flex items-center gap-2 text-sm font-medium">
                <span className={`inline-block h-2 w-2 rounded-full ${dot}`} />
                {t('data.backupStatus.lastBackup')}{' '}
                <span suppressHydrationWarning>
                  {format.relativeTime(new Date(lastBackupAt), now)}
                </span>
              </p>
              <p className="text-xs text-muted-foreground">
                {t('data.backupStatus.supportPrompt')}{' '}
                <button
                  type="button"
                  className="underline underline-offset-2 hover:text-foreground"
                  onClick={() => {
                    // Opening while hidden would dispatch into nothing, so make
                    // it visible first and let the widget mount before opening.
                    if (isSupportBubbleHidden()) {
                      setSupportBubbleHidden(false)
                    }
                    requestAnimationFrame(() => window.dispatchEvent(new Event(SUPPORT_OPEN_EVENT)))
                  }}
                >
                  {t('data.backupStatus.supportAction')}
                </button>
              </p>
            </AppCard>
          )
        })()}

      <ReadOnlyWrapper>
        {/* What keeps the data safe comes before the tools that move it: the
            restore points Torqvoice keeps, then the workshop's own destinations. */}
        {platformBackup && (
          <PlatformBackupsCard overview={platformBackup} reauth={reauth} now={now} />
        )}

        <ScheduledBackupsCard
          destinations={backupDestinations}
          now={now}
          extraCopy={platformBackup?.active === true}
        />

        {/* Bring data in: one card, one row per source */}
        <AppCard
          id="data-import"
          icon={Upload}
          title={t('data.importTitle')}
          description={t('data.importHubDescription')}
          contentClassName="p-0"
        >
          <ul className="divide-y">
            <ImportSourceRow
              id="data-import-spreadsheet"
              icon={FileSpreadsheet}
              title={t('data.sourceSpreadsheet')}
              description={t('data.sourceSpreadsheetDesc')}
            >
              {(['customers', 'vehicles', 'services'] as const).map((entity) => (
                <Button
                  key={entity}
                  variant="outline"
                  size="sm"
                  onClick={() => setSpreadsheetEntity(entity)}
                >
                  {tImport(entity)}
                </Button>
              ))}
            </ImportSourceRow>
            {/* The importers for other apps sit behind one menu: the page names no other product. */}
            <ImportSourceRow
              id="data-import-other"
              icon={ArrowLeftRight}
              title={t('data.sourceOtherApp')}
              description={t('data.sourceOtherAppDesc')}
            >
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button ref={chooseAppRef} variant="outline" size="sm">
                    {t('data.chooseApp')}
                    <ChevronDown className="h-4 w-4" aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" collisionPadding={8}>
                  <DropdownMenuItem onSelect={() => setLubelogOpen(true)}>
                    {t('data.lubelogTitle')}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setInvoiceNinjaOpen(true)}>
                    {t('data.invoiceNinjaTitle')}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </ImportSourceRow>
            <ImportSourceRow
              id="data-import-backup"
              icon={FileArchive}
              title={t('data.sourceBackup')}
              description={t('data.sourceBackupDesc')}
            >
              <Button variant="outline" size="sm" onClick={() => setRestoreOpen(true)}>
                {t('data.restore')}
              </Button>
            </ImportSourceRow>
          </ul>
        </AppCard>

        <ImportHistoryCard refreshKey={importRuns} />

        {/* Export */}
        <AppCard
          id="data-export"
          icon={Download}
          title={t('data.exportTitle')}
          description={t('data.exportDescription')}
          contentClassName="space-y-4"
        >
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">{t('data.includeInBackup')}</span>
              <button
                type="button"
                onClick={toggleAll}
                className="text-xs text-primary hover:underline"
              >
                {allChecked ? t('data.deselectAll') : t('data.selectAll')}
              </button>
            </div>

            <div
              id="data-export-options"
              className="grid grid-cols-1 gap-1 sm:grid-cols-2 lg:grid-cols-3"
            >
              {OPTION_META.map(({ key, labelKey, descKey }) => (
                <label
                  key={key}
                  className="flex cursor-pointer items-start gap-3 rounded-md p-2 hover:bg-muted/50"
                >
                  <Checkbox
                    checked={options[key]}
                    onCheckedChange={() => toggleOption(key)}
                    className="mt-0.5"
                  />
                  <div className="space-y-0.5">
                    <div className="text-sm font-medium leading-none">{t(`data.${labelKey}`)}</div>
                    <div className="text-xs text-muted-foreground">{t(`data.${descKey}`)}</div>
                  </div>
                </label>
              ))}
            </div>

            {options.files && (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <FileArchive className="h-3.5 w-3.5 shrink-0" />
                {t('data.filesWarning')}
              </p>
            )}

            <label className="flex cursor-pointer items-start gap-3 rounded-md border p-2 hover:bg-muted/50">
              <Checkbox
                checked={includeSecrets}
                onCheckedChange={(v) => setIncludeSecrets(v === true)}
                className="mt-0.5"
              />
              <div className="space-y-0.5">
                <div className="text-sm font-medium leading-none">{t('data.includeSecrets')}</div>
                <div className="text-xs text-muted-foreground">{t('data.includeSecretsHelp')}</div>
              </div>
            </label>
          </div>

          <Button onClick={handleExport} disabled={exporting || noneChecked}>
            {exporting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {t('data.downloadBackup')}
          </Button>
        </AppCard>

        {/* Onboarding sample data removal */}
        {hasSampleData && <SampleDataCard />}
      </ReadOnlyWrapper>

      {/* Restore a Torqvoice backup: destructive, so it lives behind a dialog */}
      <Dialog
        open={restoreOpen}
        onOpenChange={(open) => {
          setRestoreOpen(open)
          if (!open) {
            setSelectedFile(null)
            if (fileInputRef.current) fileInputRef.current.value = ''
          }
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FileArchive className="h-5 w-5" />
              {t('data.restoreTitle')}
            </DialogTitle>
            <DialogDescription>{t('data.sourceBackupDesc')}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="flex items-start gap-2 rounded-md bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-400">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                {t.rich('data.importWarning', { bold: (chunks) => <strong>{chunks}</strong> })}
              </span>
            </div>
            <div className="space-y-2">
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,.zip"
                onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
                className="block w-full text-sm text-muted-foreground file:mr-4 file:rounded-md file:border-0 file:bg-primary/10 file:px-4 file:py-2 file:text-sm file:font-medium file:text-primary hover:file:bg-primary/20"
              />
              <p className="text-xs text-muted-foreground">{t('data.importFileHint')}</p>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="ghost" onClick={() => setRestoreOpen(false)}>
                {t('data.cancel')}
              </Button>
              <Button
                variant="destructive"
                onClick={handleImport}
                disabled={!selectedFile || importing}
              >
                {importing && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {t('data.uploadRestore')}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <ImportWizard
        open={spreadsheetEntity !== null}
        onOpenChange={(open) => {
          if (!open) setSpreadsheetEntity(null)
        }}
        entity={spreadsheetEntity ?? 'customers'}
        onImported={() => setImportRuns((n) => n + 1)}
      />

      {/* LubeLog Import Dialog */}
      <Dialog
        open={lubelogOpen}
        onOpenChange={(open) => {
          setLubelogOpen(open)
          if (!open) {
            setLubelogFile(null)
            if (lubelogInputRef.current) lubelogInputRef.current.value = ''
          }
        }}
      >
        <DialogContent
          className="sm:max-w-lg"
          aria-describedby={undefined}
          onCloseAutoFocus={returnFocusToChooseApp}
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-3">{t('data.lubelogTitle')}</DialogTitle>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-3">
              <p className="text-sm font-medium">{t('data.lubelogExportSteps')}</p>
              <ol className="list-inside list-decimal space-y-1.5 text-sm text-muted-foreground">
                <li>{t('data.lubelogStep1')}</li>
                <li>
                  {t.rich('data.lubelogStep2', {
                    bold: (chunks) => <strong className="text-foreground">{chunks}</strong>,
                  })}
                </li>
                <li>
                  {t.rich('data.lubelogStep3', {
                    bold: (chunks) => <strong className="text-foreground">{chunks}</strong>,
                  })}
                </li>
                <li>{t('data.lubelogStep4')}</li>
              </ol>
            </div>

            <div className="flex items-start gap-2 rounded-md bg-blue-500/10 p-3 text-sm text-blue-700 dark:text-blue-400">
              <FileArchive className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                {t.rich('data.lubelogAddNote', { bold: (chunks) => <strong>{chunks}</strong> })}
              </span>
            </div>

            <div className="space-y-2">
              <p className="text-sm font-medium">{t('data.lubelogImported')}</p>
              <ul className="list-inside list-disc space-y-1 text-sm text-muted-foreground">
                <li>{t('data.lubelogVehicles')}</li>
                <li>{t('data.lubelogServiceRecords')}</li>
                <li>{t('data.lubelogNotes')}</li>
              </ul>
            </div>

            <div className="space-y-3 border-t pt-4">
              <input
                ref={lubelogInputRef}
                type="file"
                accept=".zip"
                onChange={(e) => setLubelogFile(e.target.files?.[0] ?? null)}
                className="block w-full text-sm text-muted-foreground file:mr-4 file:rounded-md file:border-0 file:bg-primary/10 file:px-4 file:py-2 file:text-sm file:font-medium file:text-primary hover:file:bg-primary/20"
              />
              <p className="text-xs text-muted-foreground">{t('data.lubelogFileHint')}</p>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="ghost" onClick={() => setLubelogOpen(false)}>
                {t('data.cancel')}
              </Button>
              <Button onClick={handleLubeLogImport} disabled={!lubelogFile || importingLubelog}>
                {importingLubelog && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {t('data.import')}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Danger Zone */}
      <Card id="data-danger-zone" className="border-destructive/30 shadow-sm">
        <CardHeader className="flex flex-row items-center gap-3 pb-4">
          <AlertTriangle className="h-5 w-5 text-destructive" />
          <CardTitle className="text-lg text-destructive">{t('account.dangerZone')}</CardTitle>
        </CardHeader>
        <CardContent>
          <div id="data-delete-content" className="flex items-start justify-between gap-4">
            <div>
              <p className="font-medium">{t('account.deleteContentTitle')}</p>
              <p className="text-sm text-muted-foreground">
                {t('account.deleteContentDescription')}
              </p>
            </div>
            <Button
              variant="outline"
              className="border-destructive/30 text-destructive hover:bg-destructive/10 hover:text-destructive"
              onClick={() => {
                setContentConfirmText('')
                setTickedContent({
                  vehicles: false,
                  customers: false,
                  quotes: false,
                  inventory: false,
                  inspections: false,
                  technicians: false,
                  inspectionTemplates: false,
                  notifications: false,
                  smsMessages: false,
                  customFields: false,
                })
                setContentDialogOpen(true)
              }}
            >
              <Trash2 className="mr-2 h-4 w-4" />
              {t('account.deleteContentButton')}
            </Button>
          </div>

          {isOwner && (
            <>
              <div className="my-4 border-t border-destructive/20" />
              <div id="data-delete-workshop" className="flex items-start justify-between gap-4">
                <div>
                  <p className="font-medium">{t('account.deleteWorkshopTitle')}</p>
                  <p className="text-sm text-muted-foreground">
                    {t('account.deleteWorkshopDescription')}
                  </p>
                </div>
                <Button
                  variant="destructive"
                  onClick={() => {
                    setWorkshopConfirmText('')
                    resetReauth()
                    setWorkshopDialogOpen(true)
                  }}
                >
                  <Trash2 className="mr-2 h-4 w-4" />
                  {t('account.deleteWorkshopButton')}
                </Button>
              </div>
            </>
          )}

          <div className="my-4 border-t border-destructive/20" />
          <div id="data-delete-account" className="flex items-start justify-between gap-4">
            <div>
              <p className="font-medium">{t('account.deleteAccountTitle')}</p>
              <p className="text-sm text-muted-foreground">
                {t('account.deleteAccountDescription')}
              </p>
            </div>
            <Button
              variant="destructive"
              onClick={() => {
                setAccountConfirmText('')
                resetReauth()
                setAccountDialogOpen(true)
              }}
            >
              <Trash2 className="mr-2 h-4 w-4" />
              {t('account.deleteAccountButton')}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Delete Workshop Confirmation Dialog */}
      <Dialog open={workshopDialogOpen} onOpenChange={setWorkshopDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-destructive">
              {t('account.deleteWorkshopDialogTitle')}
            </DialogTitle>
            <DialogDescription>{t('account.deleteWorkshopDialogDescription')}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3">
              <p className="text-sm font-medium text-destructive">
                {t.rich('account.deleteWorkshopConfirmPrompt', {
                  name: workshopName,
                  bold: (chunks) => <span className="font-mono font-bold">{chunks}</span>,
                })}
              </p>
            </div>
            <Input
              value={workshopConfirmText}
              onChange={(e) => setWorkshopConfirmText(e.target.value)}
              placeholder={workshopName}
              autoComplete="off"
            />
            <ReauthField
              id="delete-workshop-reauth"
              requirement={reauth}
              value={reauthValue}
              onChange={setReauthValue}
              onSubmit={handleDeleteWorkshop}
              error={reauthError}
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setWorkshopDialogOpen(false)}
              disabled={deletingWorkshop}
            >
              {t('account.cancel')}
            </Button>
            <Button
              variant="destructive"
              onClick={handleDeleteWorkshop}
              disabled={workshopConfirmText !== workshopName || !reauthReady || deletingWorkshop}
            >
              {deletingWorkshop ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Trash2 className="mr-2 h-4 w-4" />
              )}
              {deletingWorkshop ? t('account.deleting') : t('account.deleteWorkshopButton')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Account Confirmation Dialog */}
      <Dialog open={accountDialogOpen} onOpenChange={setAccountDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-destructive">
              {t('account.deleteAccountDialogTitle')}
            </DialogTitle>
            <DialogDescription>{t('account.deleteAccountDialogDescription')}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3">
              <p className="text-sm font-medium text-destructive">
                {t.rich('account.deleteAccountConfirmPrompt', {
                  bold: (chunks) => <span className="font-mono font-bold">{chunks}</span>,
                })}
              </p>
            </div>
            <Input
              value={accountConfirmText}
              onChange={(e) => setAccountConfirmText(e.target.value)}
              placeholder={t('account.deleteAccountConfirmPhrase')}
              autoComplete="off"
            />
            <ReauthField
              id="delete-account-reauth"
              requirement={reauth}
              value={reauthValue}
              onChange={setReauthValue}
              onSubmit={handleDeleteAccount}
              error={reauthError}
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setAccountDialogOpen(false)}
              disabled={deletingAccount}
            >
              {t('account.cancel')}
            </Button>
            <Button
              variant="destructive"
              onClick={handleDeleteAccount}
              disabled={
                accountConfirmText !== t('account.deleteAccountConfirmPhrase') ||
                !reauthReady ||
                deletingAccount
              }
            >
              {deletingAccount ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Trash2 className="mr-2 h-4 w-4" />
              )}
              {deletingAccount ? t('account.deleting') : t('account.permanentlyDelete')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Content Confirmation Dialog */}
      <Dialog open={contentDialogOpen} onOpenChange={setContentDialogOpen}>
        <DialogContent className="sm:max-w-[640px]">
          <DialogHeader>
            <DialogTitle className="text-destructive">
              {t('account.deleteContentDialogTitle')}
            </DialogTitle>
            <DialogDescription>{t('account.deleteContentDialogDescription')}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {[
                {
                  key: 'vehicles' as const,
                  label: t('account.contentVehicles'),
                  count: contentCounts.vehicles,
                  description: t('account.contentVehiclesDescription'),
                },
                {
                  key: 'customers' as const,
                  label: t('account.contentCustomers'),
                  count: contentCounts.customers,
                  description: t('account.contentCustomersDescription'),
                },
                {
                  key: 'quotes' as const,
                  label: t('account.contentQuotes'),
                  count: contentCounts.quotes,
                  description: t('account.contentQuotesDescription'),
                },
                {
                  key: 'inventory' as const,
                  label: t('account.contentInventory'),
                  count: contentCounts.inventory,
                  description: t('account.contentInventoryDescription'),
                },
                {
                  key: 'inspections' as const,
                  label: t('account.contentInspections'),
                  count: contentCounts.inspections,
                  description: t('account.contentInspectionsDescription'),
                },
                {
                  key: 'technicians' as const,
                  label: t('account.contentTechnicians'),
                  count: contentCounts.technicians,
                  description: t('account.contentTechniciansDescription'),
                },
                {
                  key: 'inspectionTemplates' as const,
                  label: t('account.contentInspectionTemplates'),
                  count: contentCounts.inspectionTemplates,
                  description: t('account.contentInspectionTemplatesDescription'),
                },
                {
                  key: 'notifications' as const,
                  label: t('account.contentNotifications'),
                  count: contentCounts.notifications,
                  description: t('account.contentNotificationsDescription'),
                },
                {
                  key: 'smsMessages' as const,
                  label: t('account.contentSmsMessages'),
                  count: contentCounts.smsMessages,
                  description: t('account.contentSmsMessagesDescription'),
                },
                {
                  key: 'customFields' as const,
                  label: t('account.contentCustomFields'),
                  count: contentCounts.customFields,
                  description: t('account.contentCustomFieldsDescription'),
                },
              ].map((item) => (
                <label
                  key={item.key}
                  className={`flex items-start gap-3 rounded-lg border p-3 cursor-pointer transition-colors ${
                    contentSelections[item.key]
                      ? 'border-destructive/50 bg-destructive/5'
                      : 'hover:bg-muted/50'
                  } ${item.count === 0 ? 'opacity-50 cursor-not-allowed' : ''}`}
                >
                  <Checkbox
                    checked={contentSelections[item.key]}
                    disabled={item.count === 0 || (item.key === 'inspections' && inspectionsGoToo)}
                    onCheckedChange={(checked) =>
                      setTickedContent((prev) => ({ ...prev, [item.key]: checked === true }))
                    }
                    className="mt-0.5"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium">{item.label}</span>
                      <span className="text-xs text-muted-foreground font-mono">{item.count}</span>
                    </div>
                    <p className="text-xs text-muted-foreground mt-0.5">{item.description}</p>
                  </div>
                </label>
              ))}
            </div>

            {selectedContentCount > 0 && (
              <>
                <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3">
                  <p className="text-sm font-medium text-destructive">
                    {t.rich('account.deleteContentConfirmPrompt', {
                      bold: (chunks) => <span className="font-mono font-bold">{chunks}</span>,
                    })}
                  </p>
                </div>
                <Input
                  value={contentConfirmText}
                  onChange={(e) => setContentConfirmText(e.target.value)}
                  placeholder={t('account.deleteContentConfirmPhrase')}
                  autoComplete="off"
                />
              </>
            )}
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setContentDialogOpen(false)}
              disabled={deletingContent}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleDeleteContent}
              disabled={
                selectedContentCount === 0 ||
                contentConfirmText !== t('account.deleteContentConfirmPhrase') ||
                deletingContent
              }
            >
              {deletingContent ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Trash2 className="mr-2 h-4 w-4" />
              )}
              {deletingContent
                ? t('account.deleting')
                : t('account.deleteSelected', { count: selectedContentCount })}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Invoice Ninja Import Dialog */}
      <Dialog
        open={invoiceNinjaOpen}
        onOpenChange={(open) => {
          setInvoiceNinjaOpen(open)
          if (!open) {
            setInvoiceNinjaFile(null)
            if (invoiceNinjaInputRef.current) invoiceNinjaInputRef.current.value = ''
          }
        }}
      >
        <DialogContent
          className="sm:max-w-lg"
          aria-describedby={undefined}
          onCloseAutoFocus={returnFocusToChooseApp}
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-3">
              {t('data.invoiceNinjaTitle')}
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-3">
              <p className="text-sm font-medium">{t('data.invoiceNinjaExportSteps')}</p>
              <ol className="list-inside list-decimal space-y-1.5 text-sm text-muted-foreground">
                <li>{t('data.invoiceNinjaStep1')}</li>
                <li>
                  {t.rich('data.invoiceNinjaStep2', {
                    bold: (chunks) => <strong className="text-foreground">{chunks}</strong>,
                  })}
                </li>
                <li>
                  {t.rich('data.invoiceNinjaStep3', {
                    bold: (chunks) => <strong className="text-foreground">{chunks}</strong>,
                  })}
                </li>
                <li>{t('data.invoiceNinjaStep4')}</li>
              </ol>
            </div>

            <div className="flex items-start gap-2 rounded-md bg-blue-500/10 p-3 text-sm text-blue-700 dark:text-blue-400">
              <FileArchive className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                {t.rich('data.invoiceNinjaAddNote', {
                  bold: (chunks) => <strong>{chunks}</strong>,
                })}
              </span>
            </div>

            <div className="space-y-2">
              <p className="text-sm font-medium">{t('data.invoiceNinjaImported')}</p>
              <ul className="list-inside list-disc space-y-1 text-sm text-muted-foreground">
                <li>{t('data.invoiceNinjaCustomers')}</li>
                <li>{t('data.invoiceNinjaProducts')}</li>
                <li>{t('data.invoiceNinjaInvoices')}</li>
                <li>{t('data.invoiceNinjaDocuments')}</li>
                <li>{t('data.invoiceNinjaPayments')}</li>
              </ul>
            </div>

            <div className="space-y-3 border-t pt-4">
              <input
                ref={invoiceNinjaInputRef}
                type="file"
                accept=".zip"
                onChange={(e) => setInvoiceNinjaFile(e.target.files?.[0] ?? null)}
                className="block w-full text-sm text-muted-foreground file:mr-4 file:rounded-md file:border-0 file:bg-primary/10 file:px-4 file:py-2 file:text-sm file:font-medium file:text-primary hover:file:bg-primary/20"
              />
              <p className="text-xs text-muted-foreground">{t('data.invoiceNinjaFileHint')}</p>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="ghost" onClick={() => setInvoiceNinjaOpen(false)}>
                {t('data.cancel')}
              </Button>
              <Button
                onClick={handleInvoiceNinjaImport}
                disabled={!invoiceNinjaFile || importingInvoiceNinja}
              >
                {importingInvoiceNinja && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {t('data.import')}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

/**
 * One way in. The icon slot is a neutral chip rather than the vendor's
 * colours so the four sources read as one list; a product wordmark goes in
 * the title slot where it has room.
 */
function ImportSourceRow({
  id,
  icon: Icon,
  title,
  description,
  children,
}: {
  /** Anchor for deep links from settings search. */
  id?: string
  icon: React.ComponentType<{ className?: string }>
  title: React.ReactNode
  description: string
  children: React.ReactNode
}) {
  return (
    // Wraps by the room the row really has, not the window: the settings menu
    // takes a column of its own, so a long set of buttons drops below the text
    // instead of squeezing it to a word a line.
    <li id={id} className="flex flex-wrap items-center gap-3 px-5 py-4">
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
        <Icon className="h-5 w-5" />
      </div>
      <div className="min-w-0 flex-1 basis-64">
        <div className="flex items-center text-sm font-medium">{title}</div>
        <p className="text-xs text-muted-foreground">{description}</p>
      </div>
      {/* A label longer than the row breaks inside its button, not out of the card. */}
      <div className="flex max-w-full flex-wrap gap-2 [&>*]:h-auto [&>*]:min-h-8 [&>*]:max-w-full [&>*]:whitespace-normal [&>*]:[overflow-wrap:anywhere]">
        {children}
      </div>
    </li>
  )
}

/**
 * Scheduled backups to the workshop's own storage. The destinations are set
 * up under Integrations; this card says whether they are working and links
 * to each one.
 */
function ScheduledBackupsCard({
  destinations,
  now,
  extraCopy = false,
}: {
  destinations: BackupDestinationSummary[]
  now: Date
  /** Torqvoice backs the workshop up already, so this is the copy the workshop owns. */
  extraCopy?: boolean
}) {
  const t = useTranslations('settings.data.scheduledBackups')
  const format = useFormatter()
  return (
    <AppCard
      icon={DatabaseBackup}
      title={t('title')}
      description={extraCopy ? t('extraCopy') : t('description')}
      contentClassName={destinations.length > 0 ? 'p-0' : undefined}
    >
      {destinations.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t('empty')}{' '}
          <Link
            href="/settings/integrations?category=storage"
            className="font-medium text-primary underline-offset-2 hover:underline"
          >
            {t('setUp')}
          </Link>
        </p>
      ) : (
        <ul className="divide-y">
          {destinations.map((d) => (
            <li key={d.connectorId}>
              <Link
                href={`/settings/integrations/${d.connectorId}`}
                className="flex items-center gap-3 px-5 py-3 text-sm hover:bg-muted/40"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="font-medium">{d.name}</p>
                  <p className="text-xs text-muted-foreground" suppressHydrationWarning>
                    {d.lastGood
                      ? t('lastGood', { when: format.relativeTime(new Date(d.lastGood), now) })
                      : t('noGoodBackup')}
                    {' · '}
                    {d.nextRunAt
                      ? t('nextRun', {
                          when: format.dateTime(new Date(d.nextRunAt), {
                            dateStyle: 'medium',
                            timeStyle: 'short',
                          }),
                        })
                      : t('notScheduled')}
                  </p>
                  {d.lastError && (
                    <p className="break-words text-xs text-destructive">
                      {t('lastError', { error: d.lastError })}
                    </p>
                  )}
                </div>
                <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </AppCard>
  )
}
