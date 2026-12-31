'use client'

import { useTranslations } from 'next-intl'
import { ButtonGroup } from '@/components/ui/button-group'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useViewerRights } from '@/components/viewer-rights-context'
import { cn } from '@/lib/utils'
import {
  Ban,
  Check,
  Download,
  Eye,
  Globe,
  Loader2,
  type LucideIcon,
  Send,
  MessageSquare,
  MoreVertical,
  Save,
  Trash2,
  Video,
  Printer,
} from 'lucide-react'

export interface ServiceHeaderActionsProps {
  /** Save belongs to the details form; the sections that save on their own do not need it. */
  showSave: boolean
  downloading: boolean
  saving: boolean
  hasUnsavedChanges?: boolean
  showSaved?: boolean
  onDownloadPDF: () => void
  onPreviewPDF: () => void
  /** The work order as a sheet to print and sign, opened in the preview. */
  onPrintWorkOrder?: () => void
  onDelete: () => void
  /**
   * What the menu's last item does with the job. An invoice that went out is
   * never deleted, so it is offered for cancelling instead; a cancelled one
   * offers neither. Delete when left out.
   */
  removal?: 'delete' | 'cancel' | 'none'
  onCancelInvoice?: () => void
  onShowEmail: () => void
  onShowShare: () => void
  onNotifyCustomer?: () => void
  hasCustomer?: boolean
  /** The invoice-design submenu, when this invoice has a frozen look to change. */
  designMenu?: React.ReactNode
  /** Video call link from a connected calendar, when one exists. */
  meetingUrl?: string | null
  /** The viewer may read the job and not change it: only looking, printing and joining a call. */
  viewOnly?: boolean
}

/**
 * One button of the row, always with its word: an icon alone has to be known
 * already, and the tooltip that explained it never shows on a touch screen.
 * Narrow (a phone, an upright tablet with the menu open) the word sits under
 * the icon and the buttons share the full width; with room it stands beside it.
 * A long name can be a shorter word on screen; a screen reader gets the name.
 */
function ToolbarButton({
  label,
  shortLabel,
  icon: Icon,
  loading = false,
  badge,
  className,
  disabled,
  ...props
}: Omit<React.ComponentProps<typeof Button>, 'children' | 'size'> & {
  label: string
  /** The word on the button, when the label is too long for it. */
  shortLabel?: string
  icon: LucideIcon
  loading?: boolean
  badge?: React.ReactNode
}) {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      aria-label={label}
      title={label}
      disabled={disabled || loading}
      className={cn(
        'relative h-12 min-w-0 flex-auto shrink flex-col gap-1 px-0.5 text-[10.5px] leading-none tracking-tight has-[>svg]:px-0.5',
        '@2xl:h-8 @2xl:flex-none @2xl:flex-row @2xl:gap-1.5 @2xl:text-[13px] @2xl:tracking-normal @2xl:has-[>svg]:px-2.5',
        className
      )}
      {...props}
    >
      {loading ? (
        <Loader2 className="size-4 animate-spin" aria-hidden="true" />
      ) : (
        <Icon className="size-4" aria-hidden="true" />
      )}
      {/* py-px keeps the tails of g and p inside the cut. */}
      <span className="max-w-full truncate py-px">{shortLabel ?? label}</span>
      {badge}
    </Button>
  )
}

/**
 * Everything that can be done with the job as a whole: save it, look at the
 * invoice, send it, tell the customer, and the rest behind the menu. Drawn in
 * the page's header.
 */
export function ServiceHeaderActions({
  showSave,
  downloading,
  saving,
  hasUnsavedChanges = false,
  showSaved = false,
  onDownloadPDF,
  onPreviewPDF,
  onPrintWorkOrder,
  onDelete,
  removal: offeredRemoval = 'delete',
  onCancelInvoice,
  onShowEmail,
  onShowShare,
  onNotifyCustomer,
  hasCustomer = false,
  designMenu,
  meetingUrl = null,
  viewOnly = false,
}: ServiceHeaderActionsProps) {
  const t = useTranslations('service.header')
  const tPreview = useTranslations('common.pdfPreview')
  const tShort = useTranslations('service.modern.moneyBar')
  const tMore = useTranslations('navigation.sidebar')
  // Deleting a job and cancelling its invoice both take the right to delete jobs.
  const { may } = useViewerRights()
  const removal = viewOnly || !may('delete', 'services') ? 'none' : offeredRemoval

  return (
    <div className="flex w-full min-w-0 flex-wrap items-center gap-x-1.5 gap-y-2 @2xl:w-auto @2xl:gap-x-2">
      {showSave && (
        <>
          {/* The save state is shown on the Save button itself, as a dot while
              there are unsaved changes and a check once saved, with the words
              in its tooltip. A second label beside it changed the row's width,
              which pushed the buttons onto a second line on every edit. Screen
              readers still hear the words, from this status line. */}
          <span role="status" className="sr-only">
            {hasUnsavedChanges ? t('unsavedChanges') : showSaved ? t('saved') : ''}
          </span>
          <ToolbarButton
            type="submit"
            form="service-record-form"
            label={t('save')}
            title={
              hasUnsavedChanges
                ? `${t('save')} · ${t('unsavedChanges')}`
                : showSaved
                  ? t('saved')
                  : t('save')
            }
            icon={Save}
            loading={saving}
            variant={hasUnsavedChanges ? 'default' : 'outline'}
            className={cn(
              'flex-none px-1.5 has-[>svg]:px-1.5',
              hasUnsavedChanges && 'animate-pulse'
            )}
            badge={
              hasUnsavedChanges ? (
                <span
                  aria-hidden="true"
                  className="-right-1 -top-1 absolute size-2.5 rounded-full bg-amber-500 ring-2 ring-background"
                />
              ) : showSaved ? (
                <span
                  aria-hidden="true"
                  className="-right-1.5 -top-1.5 absolute flex size-3.5 items-center justify-center rounded-full bg-green-600 text-white ring-2 ring-background"
                >
                  <Check className="size-2.5" />
                </span>
              ) : undefined
            }
          />
        </>
      )}
      {meetingUrl && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="order-last w-full text-[13px] @2xl:order-none @2xl:w-auto"
          onClick={() => window.open(meetingUrl, '_blank', 'noopener')}
        >
          <Video className="size-4" aria-hidden="true" />
          {t('joinCall')}
        </Button>
      )}
      <ButtonGroup className="min-w-0 flex-1 @2xl:flex-none">
        <ToolbarButton
          label={tPreview('preview')}
          shortLabel={tShort('previewShort')}
          icon={Eye}
          onClick={onPreviewPDF}
        />
        <ToolbarButton
          label={t('pdf')}
          icon={Download}
          loading={downloading}
          onClick={onDownloadPDF}
        />
        {!viewOnly && (
          <>
            <ToolbarButton label={t('send')} icon={Send} onClick={onShowEmail} />
            <ToolbarButton label={t('share')} icon={Globe} onClick={onShowShare} />
          </>
        )}
        {!viewOnly && hasCustomer && onNotifyCustomer && (
          <ToolbarButton label={t('notify')} icon={MessageSquare} onClick={onNotifyCustomer} />
        )}
        {/* New actions go in here rather than widening the row, and Delete is
            here with them: a destructive button one pixel from Share is a
            misclick waiting to happen. */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <ToolbarButton
              label={t('moreActions')}
              shortLabel={tMore('more')}
              icon={MoreVertical}
            />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-56">
            {onPrintWorkOrder && (
              <>
                <DropdownMenuItem onClick={onPrintWorkOrder}>
                  <Printer className="mr-2 size-4" aria-hidden="true" />
                  {t('printWorkOrder')}
                </DropdownMenuItem>
                {(designMenu || removal !== 'none') && <DropdownMenuSeparator />}
              </>
            )}
            {designMenu && (
              <>
                {designMenu}
                {removal !== 'none' && <DropdownMenuSeparator />}
              </>
            )}
            {removal === 'delete' && (
              <DropdownMenuItem className="text-destructive" onClick={onDelete}>
                <Trash2 className="mr-2 size-4" aria-hidden="true" />
                {t('delete')}
              </DropdownMenuItem>
            )}
            {removal === 'cancel' && onCancelInvoice && (
              <DropdownMenuItem className="text-destructive" onClick={onCancelInvoice}>
                <Ban className="mr-2 size-4" aria-hidden="true" />
                {t('cancelInvoice')}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </ButtonGroup>
    </div>
  )
}
