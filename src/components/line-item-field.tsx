'use client'

import { cn } from '@/lib/utils'

interface FieldRowProps {
  /** Column name, shown beside the control while the table is stacked. */
  label: string
  /** Optional explanation, surfaced on hover of the label. */
  hint?: string
  className?: string
  children: React.ReactNode
}

/**
 * One cell of a line-item editor (parts, labor, quote lines).
 *
 * While its container is narrow an editor stacks into cards, where a bare
 * column of number inputs gives no clue which box is the price and which is the
 * markup, so each control keeps its column name beside it. Once the container
 * is `@2xl`, the width at which the editors become a table, the wrapper
 * collapses to `display: contents` and the control drops straight into the
 * parent grid, under the shared header row. The two have to switch at the same
 * width, so this follows the container and not the screen.
 */
export function FieldRow({ label, hint, className, children }: FieldRowProps) {
  return (
    <div className={cn('flex items-center gap-2 @2xl:contents', className)}>
      <span className="w-24 shrink-0 text-xs text-muted-foreground @2xl:hidden" title={hint}>
        {label}
      </span>
      {children}
    </div>
  )
}
