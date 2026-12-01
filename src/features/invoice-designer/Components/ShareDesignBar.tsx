import { FileText, Lock, Palette } from 'lucide-react'
import { Button } from '@/components/ui/button'

/**
 * What a member of the workshop sees over a document it has shared: which
 * design it prints with, and the way into the designer. Rendered on the
 * server with its words already settled (shareDesignBar), never sent to a
 * customer, and never printed.
 */
export function ShareDesignBar({
  locked,
  title,
  body,
  audience,
  open,
  locale,
}: {
  locked: boolean
  title: string
  body: string
  /** Who else sees it, in the wording for a wide and for a narrow screen. */
  audience: { wide: string; narrow: string }
  /** Null for someone who may not design. Hidden on a phone, where the designer does not fit. */
  open: { label: string; href: string } | null
  locale: string
}) {
  const Icon = locked ? Lock : FileText
  return (
    <aside lang={locale} aria-label={title} className="border-b bg-card print:hidden">
      <div className="mx-auto flex max-w-3xl items-start gap-3 px-4 py-3 sm:px-8 md:items-center">
        <div
          aria-hidden="true"
          className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground"
        >
          <Icon className="size-[17px]" />
        </div>
        <div className="min-w-0 flex-1 text-sm leading-snug">
          <p className="break-words font-semibold text-foreground">{title}</p>
          <p className="mt-0.5 text-[13px] text-muted-foreground">
            {body} <span className="hidden md:inline">{audience.wide}</span>
            <span className="md:hidden">{audience.narrow}</span>
          </p>
        </div>
        {open && (
          <Button asChild variant="outline" className="hidden shrink-0 md:inline-flex">
            {/* A whole page load: the share page pins the light theme for customers. */}
            <a href={open.href}>
              <Palette aria-hidden="true" />
              {open.label}
            </a>
          </Button>
        )}
      </div>
    </aside>
  )
}
