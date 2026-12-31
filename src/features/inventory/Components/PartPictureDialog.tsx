'use client'

import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'

/**
 * A part's pictures at full size, over the form they were opened from. The
 * form stays open behind it, with everything typed so far.
 */
export function PartPictureDialog({
  urls,
  index,
  onIndexChange,
}: {
  urls: string[]
  /** Which picture is shown, or null when none is. */
  index: number | null
  onIndexChange: (index: number | null) => void
}) {
  const t = useTranslations('inventory')
  const tMedia = useTranslations('inspections.media')
  const url = index === null ? undefined : urls[index]

  return (
    <Dialog open={!!url} onOpenChange={(open) => !open && onIndexChange(null)}>
      <DialogContent aria-describedby={undefined} className="max-h-[90vh] sm:max-w-3xl">
        <DialogTitle>
          {t('form.image')}
          {index !== null && urls.length > 1 && ` ${index + 1} / ${urls.length}`}
        </DialogTitle>
        {url && index !== null && (
          <div className="flex items-center justify-center gap-2">
            {urls.length > 1 && (
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="shrink-0"
                aria-label={tMedia('previous')}
                disabled={index === 0}
                onClick={() => onIndexChange(index - 1)}
              >
                <ChevronLeft className="h-5 w-5" />
              </Button>
            )}
            <img
              src={url}
              alt={`Part ${index + 1}`}
              className="max-h-[70vh] min-w-0 flex-1 object-contain"
            />
            {urls.length > 1 && (
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="shrink-0"
                aria-label={tMedia('next')}
                disabled={index === urls.length - 1}
                onClick={() => onIndexChange(index + 1)}
              >
                <ChevronRight className="h-5 w-5" />
              </Button>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
