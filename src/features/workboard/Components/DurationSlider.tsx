'use client'

import { cn } from '@/lib/utils'
import { useTranslations } from 'next-intl'

const HOUR_PRESETS = [1, 2, 4, 5, 7]

export function formatDuration(minutes: number): string {
  if (minutes < 60) return `${minutes}min`
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (m === 0) return `${h}h`
  return `${h}h ${m}min`
}

interface DurationPickerProps {
  value: number | null
  onChange: (hours: number) => void
  /** No start time to count the hours from yet. */
  disabled?: boolean
  className?: string
}

export function DurationPicker({ value, onChange, disabled, className }: DurationPickerProps) {
  const t = useTranslations('workBoard.jobDetail')
  return (
    <div className={cn('space-y-1.5', className)}>
      <span className="text-xs font-medium text-muted-foreground">{t('estimatedHours')}</span>
      <div className="flex flex-wrap gap-1">
        {HOUR_PRESETS.map((hours) => (
          <button
            key={hours}
            type="button"
            disabled={disabled}
            onClick={() => onChange(hours)}
            className={cn(
              'rounded-md border px-2.5 py-1 text-xs font-medium transition-colors disabled:pointer-events-none disabled:opacity-50',
              value === hours
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-border bg-background text-foreground hover:bg-muted'
            )}
          >
            {hours}h
          </button>
        ))}
      </div>
      {disabled && <p className="text-xs text-muted-foreground">{t('startTimeFirst')}</p>}
    </div>
  )
}
