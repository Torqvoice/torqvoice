'use client'

import { AppCard } from '@/components/app-card'
import { useModernWorkOrder } from '@/components/work-order-layout-context'
import React, { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { AlertTriangle, ExternalLink, Pencil, Plus, ScanLine, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import {
  FaultCodeFindingLine,
  useFaultCodesOnJob,
  useUpdatedMeanings,
} from '@/features/fault-codes/Components/FaultCodesOnJob'
import { deleteFinding } from '../../Actions/findingActions'

interface Finding {
  id: string
  description: string
  severity: string
  status: string
  notes: string | null
  /** Set when the finding is a diagnostic trouble code. */
  faultCode?: string | null
  faultStatus?: string | null
  faultModule?: string | null
  faultMeaning?: string | null
  faultMeaningSource?: string | null
  /** The work order it was put on since. */
  resolvedServiceRecord?: { id: string; title: string } | null
}

interface ServiceFindingsSectionProps {
  vehicleId: string
  serviceRecordId: string
  findings: Finding[]
  onAddFinding?: () => void
  onEditFinding?: (finding: Finding) => void
}

const severityColors: Record<string, string> = {
  urgent: 'bg-red-500/10 text-red-500 border-red-500/20',
  needs_work: 'bg-amber-500/10 text-amber-600 border-amber-500/20',
  monitor: 'bg-blue-500/10 text-blue-500 border-blue-500/20',
}

export const ServiceFindingsSection = React.memo(function ServiceFindingsSection({
  vehicleId,
  findings,
  onAddFinding,
  onEditFinding,
}: ServiceFindingsSectionProps) {
  const router = useRouter()
  const t = useTranslations('vehicles.findings')
  const modern = useModernWorkOrder()
  const tc = useTranslations('faultCodes.entry')
  const faultCodes = useFaultCodesOnJob()
  const [loading, setLoading] = useState<string | null>(null)
  const { updates, take } = useUpdatedMeanings(
    findings.filter((f) => f.faultCode && f.status !== 'resolved').map((f) => f.id)
  )

  if (findings.length === 0) return null

  const handleDelete = async (id: string) => {
    setLoading(id)
    // An action that cannot reach the server throws instead of answering, so
    // it is caught and reported the way a refusal is.
    const result = await deleteFinding(id).catch(() => null)
    if (result?.success) {
      toast.success(t('findingDeleted'))
      router.refresh()
    } else {
      toast.error(result?.error || t('deleteError'))
    }
    setLoading(null)
  }

  const openCount = findings.filter((f) => f.status === 'open').length

  const addButton = (
    <div className="flex flex-wrap items-center justify-end gap-1.5">
      {faultCodes?.connected && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 text-xs"
          onClick={() => faultCodes.openEntry()}
        >
          <ScanLine className="mr-1 h-3 w-3" />
          {tc('button')}
        </Button>
      )}
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="h-7 text-xs"
        onClick={() => onAddFinding?.()}
      >
        <Plus className="mr-1 h-3 w-3" />
        {t('addFinding')}
      </Button>
    </div>
  )

  const list = (
    <div className="space-y-1.5">
      {findings.map((f) => (
        <div
          key={f.id}
          className="flex items-start justify-between gap-2 rounded-md border px-2.5 py-1.5"
        >
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <Badge
                variant="outline"
                className={`text-[10px] px-1.5 py-0 ${severityColors[f.severity] || ''}`}
              >
                {t(
                  `severity.${f.severity}` as
                    | 'severity.urgent'
                    | 'severity.needs_work'
                    | 'severity.monitor'
                )}
              </Badge>
            </div>
            {f.faultCode ? (
              <div className="mt-0.5">
                <FaultCodeFindingLine
                  finding={{ ...f, faultCode: f.faultCode }}
                  update={updates[f.id]}
                  onTake={() => void take(f.id)}
                />
              </div>
            ) : (
              <p className="mt-0.5 text-sm">{f.description}</p>
            )}
            {f.notes && <p className="mt-0.5 text-xs text-muted-foreground">{f.notes}</p>}
            {f.resolvedServiceRecord && (
              <Link
                href={`/vehicles/${vehicleId}/service/${f.resolvedServiceRecord.id}`}
                className="mt-1 inline-flex items-center gap-1 text-xs text-blue-600 underline decoration-blue-600/30 dark:text-blue-400 dark:decoration-blue-400/30"
              >
                <ExternalLink className="h-3 w-3" />
                {t('resolvedIn')}: {f.resolvedServiceRecord.title}
              </Link>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="h-6 w-6"
              onClick={() => onEditFinding?.(f)}
              aria-label={t('edit')}
            >
              <Pencil className="h-3 w-3" />
            </Button>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="h-6 w-6 text-destructive"
              disabled={loading === f.id}
              onClick={() => handleDelete(f.id)}
              aria-label={t('delete')}
            >
              <Trash2 className="h-3 w-3" />
            </Button>
          </div>
        </div>
      ))}
    </div>
  )

  if (modern) {
    return (
      <AppCard
        icon={AlertTriangle}
        title={t('sectionTitle')}
        badge={openCount || undefined}
        action={addButton}
      >
        {list}
      </AppCard>
    )
  }

  return (
    <div className="rounded-lg border bg-card p-3">
      <div className="mb-2 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 text-amber-500" />
          <h3 className="text-sm font-semibold">{t('sectionTitle')}</h3>
          {openCount > 0 && (
            <Badge variant="destructive" className="h-5 min-w-5 px-1 text-[10px]">
              {openCount}
            </Badge>
          )}
        </div>
        {addButton}
      </div>

      {list}
    </div>
  )
})
