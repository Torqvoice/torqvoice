'use client'

import { FileText, Lock } from 'lucide-react'
import { useTranslations } from 'next-intl'
import type { DesignerRecord } from '../Lib/recordDocument'
import type { SaveTarget } from '../Lib/saveTarget'

/**
 * Whose document is on the canvas, and what Save will write. Every word about
 * saving follows what Save would do right now, not how the designer was opened.
 */
export function DesignerRecordBar({
  record,
  target,
  basis,
  ownDesign,
}: {
  record: Pick<DesignerRecord, 'type' | 'number' | 'customer' | 'locked'>
  target: SaveTarget
  /** The saved design the canvas is based on, when it is based on one. */
  basis: { id: string; name: string } | null
  /** The document's own design, when it has one that is not the default. */
  ownDesign: { id: string; name: string } | null
}) {
  const t = useTranslations('settings.designer.record')
  const { type } = record

  const saves =
    target === 'own'
      ? t('saveOwn', { name: basis?.name ?? '' })
      : target === 'default'
        ? type === 'certificate' && record.locked
          ? t('saveDefaultLockedCertificate')
          : t(`saveDefault.${type}`)
        : basis
          ? t(`saveReplace.${type}`, { name: basis.name })
          : t(`saveTemplate.${type}`)
  // The document follows a design Save is not going to touch.
  const keeps = ownDesign && basis?.id !== ownDesign.id ? t('keepsOwn', ownDesign) : null

  return (
    <div
      data-testid="designer-record-bar"
      className="flex min-h-[42px] flex-none flex-wrap items-center gap-x-2.5 gap-y-1 border-b border-[#e3e5e9] bg-white px-4 py-2 text-[13px]"
    >
      <FileText size={16} aria-hidden="true" className="flex-none" />
      <span className="font-semibold">{t(`title.${type}`, { number: record.number })}</span>
      {record.customer && (
        <span className="max-w-[280px] truncate text-[#5b6068]">{record.customer}</span>
      )}
      {record.locked && (
        <span className="inline-flex items-center gap-1.5 rounded-md bg-[#f0f1f4] px-2 py-0.5 text-xs font-medium text-[#4b5058]">
          <Lock size={12} aria-hidden="true" />
          {t('locked')}
        </span>
      )}
      {target === 'own' && basis && (
        <span className="max-w-[260px] truncate rounded-md bg-[#fef3c7] px-2 py-0.5 text-xs font-medium text-[#92400e]">
          {t('design', { name: basis.name })}
        </span>
      )}
      <span
        aria-live="polite"
        className="ml-auto text-right"
        style={{ color: target === 'default' && !keeps ? '#5b6068' : '#92400e' }}
      >
        {[saves, keeps].filter(Boolean).join('. ')}
      </span>
    </div>
  )
}
