import { ShieldOff } from 'lucide-react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'

/**
 * What a page shows instead of itself when its data did not come.
 *
 * When this person's role refused it, that is said plainly, with who can
 * change it and a way back, rather than one grey line in the middle of an
 * empty page. Anything else is the reason the action gave, or `fallback`.
 */
export function PageRefused({
  result,
  fallback,
  home = true,
}: {
  result: { error?: string; forbidden?: boolean }
  fallback?: string
  /** False on the start page itself, where the button would lead nowhere. */
  home?: boolean
}) {
  const t = useTranslations('common.noAccess')

  if (!result.forbidden) {
    return (
      <div className="flex h-[50vh] items-center justify-center">
        <p className="text-muted-foreground">{result.error || fallback}</p>
      </div>
    )
  }

  return (
    <div className="flex h-[50vh] items-center justify-center p-4">
      <div className="w-full max-w-md space-y-4 rounded-lg border bg-card p-6 text-center">
        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-muted">
          <ShieldOff aria-hidden className="h-5 w-5 text-muted-foreground" />
        </div>
        <div className="space-y-2">
          <h2 className="font-semibold text-lg">{t('title')}</h2>
          <p className="text-muted-foreground text-sm">{t('body')}</p>
        </div>
        {home && (
          <Button asChild variant="outline">
            <Link href="/">{t('home')}</Link>
          </Button>
        )}
      </div>
    </div>
  )
}
