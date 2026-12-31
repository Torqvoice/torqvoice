import { cn } from '@/lib/utils'

/**
 * A control with its name in small print above it.
 *
 * For the lines of a document (a part, an hour of labor) where a bare row of
 * number boxes gives no clue which is the price and which is the markup. Pass
 * `labelClassName` to hide the name where a header row already carries it, and
 * give the control its own `aria-label`: a hidden name is not read out.
 */
export function StackedField({
  label,
  className,
  labelClassName,
  children,
}: {
  label: string
  className?: string
  labelClassName?: string
  children: React.ReactNode
}) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-1', className)}>
      <span className={cn('truncate text-xs text-muted-foreground', labelClassName)} title={label}>
        {label}
      </span>
      {children}
    </div>
  )
}
