'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { ArrowLeft, RotateCw } from 'lucide-react'
import { Button } from '@/components/ui/button'

/**
 * What a phone or an upright tablet shows instead of a designer.
 *
 * The designers are a list, a sheet of paper and a panel of settings side by
 * side. Under about 1000px the sheet disappeared behind the other two and the
 * Save button sat past the edge, with nothing to say why. This says it, says
 * what to do about it, and gives the way back. The designer stays mounted
 * underneath, so turning the tablet brings it up with the work still in it.
 */
export function DesignerNeedsRoom() {
  const t = useTranslations('settings.designer')
  const email = usePathname().startsWith('/email-designer')

  return (
    <div className="absolute inset-0 flex items-center justify-center overflow-y-auto bg-background p-6 text-foreground lg:hidden">
      <div className="max-w-sm space-y-4 text-center">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-primary/10 text-primary">
          <RotateCw className="h-6 w-6" />
        </div>
        <h1 className="text-xl font-semibold">{t('needsRoomTitle')}</h1>
        <p className="text-sm text-muted-foreground">{t('needsRoomBody')}</p>
        <Button asChild size="lg" className="w-full">
          <Link href={email ? '/settings/email-templates' : '/settings/templates'}>
            <ArrowLeft className="h-4 w-4" />
            {t('backToSettings')}
          </Link>
        </Button>
      </div>
    </div>
  )
}
