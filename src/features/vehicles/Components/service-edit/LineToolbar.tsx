'use client'

import type { LucideIcon } from 'lucide-react'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'

/**
 * The ways to add a line, across the top of the labor and the parts card. Each
 * says what it does in words: as icons in the card's corner nobody could tell
 * the wrench from the box without hovering, and a finger cannot hover. The
 * line lands right below the buttons.
 */
export function LineToolbar({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-wrap gap-1.5 pb-1">{children}</div>
}

export function LineToolbarButton({
  label,
  icon: Icon,
  badge,
  ...props
}: Omit<React.ComponentProps<typeof Button>, 'children' | 'size' | 'variant'> & {
  label: string
  icon: LucideIcon
  badge?: React.ReactNode
}) {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="h-9 grow px-2.5 text-[13px] @2xl:h-8 @2xl:grow-0"
      {...props}
    >
      <Icon className="size-4" aria-hidden="true" />
      {label}
      {badge}
    </Button>
  )
}

/** One more line under the last, so a long list need not be scrolled back up. */
export function AddLineBelow({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      className="flex min-h-9 w-full items-center justify-center gap-1 rounded-md border border-dashed border-muted-foreground/40 py-1.5 text-sm text-muted-foreground transition-colors hover:border-muted-foreground/60 hover:text-foreground"
      onClick={onClick}
    >
      <Plus className="h-4 w-4" aria-hidden="true" />
      {label}
    </button>
  )
}
