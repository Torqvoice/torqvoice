'use client'

import { useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { useConfirm } from '@/components/confirm-dialog'
import { useCopy } from '@/components/copy-value'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Check, Copy, ExternalLink, Link2, Link2Off, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import {
  canRevealRequiredMeters,
  revealRequiredMeters,
} from '@/features/meters/Lib/requiredMetersReveal'
import { generatePublicLink, revokePublicLink } from '@/features/vehicles/Actions/serviceActions'

interface ShareDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  recordId: string
  organizationId: string
  initialToken: string | null
  /** Called once the invoice has actually gone to the customer. */
  onSent?: () => void
}

export function ShareDialog({
  open,
  onOpenChange,
  recordId,
  organizationId,
  initialToken,
  onSent,
}: ShareDialogProps) {
  const t = useTranslations('service.share')
  const tc = useTranslations('common')
  const confirm = useConfirm()
  const [publicToken, setPublicToken] = useState<string | null>(initialToken)
  // The link can be turned off or replaced elsewhere on the page (the Shared
  // Link card, the pay code), and the dialog must not hand out the dead one.
  useEffect(() => setPublicToken(initialToken), [initialToken])
  const [generatingLink, setGeneratingLink] = useState(false)
  const [revoking, setRevoking] = useState(false)
  // The boxes a refusal named, shown once the dialog has closed for them.
  const metersToReveal = useRef<{ vehicleMeterId: string }[] | null>(null)
  // Read when the answer comes back: the person may have closed it meanwhile.
  const openRef = useRef(open)
  openRef.current = open

  const publicUrl =
    publicToken && organizationId
      ? `${typeof window !== 'undefined' ? window.location.origin : ''}/share/invoice/${organizationId}/${publicToken}`
      : null
  const { copied, copy } = useCopy(publicUrl ?? '')

  // An action that cannot reach the server throws instead of answering, so
  // both of these catch it and say the same thing a refusal does.
  const handleGenerate = async () => {
    setGeneratingLink(true)
    const result = await generatePublicLink(recordId).catch(() => null)
    if (result?.success && result.data) {
      setPublicToken(result.data.token)
      // Handing over a link is a way of sending the invoice.
      onSent?.()
    } else if (result?.requiredMeters) {
      // The readings the workshop requires come first, named. The dialog
      // closes to show their boxes, which take the focus once it has gone
      // (onCloseAutoFocus): open, it holds the focus inside itself. On a page
      // without the boxes it stays open with the message.
      toast.error(result.error)
      // Closed by the person while the link was being made, they have moved
      // on: the boxes are marked and the cursor left alone.
      if (!openRef.current) {
        revealRequiredMeters(recordId, result.requiredMeters, { focus: false })
      } else if (canRevealRequiredMeters(recordId)) {
        metersToReveal.current = result.requiredMeters
        onOpenChange(false)
      }
    } else {
      // The server knows what is missing; trying again would change nothing.
      toast.error(result?.error || tc('shareLink.generateFailed'))
    }
    setGeneratingLink(false)
  }

  // The link stays on screen until the server has revoked it: clearing it on
  // a refusal would tell the workshop it is gone while the customer's copy
  // still opens the invoice.
  const handleRevoke = async () => {
    if (revoking) return
    const ok = await confirm({
      title: tc('shareLink.turnOffTitle'),
      description: tc('shareLink.turnOffDescription'),
      confirmLabel: tc('shareLink.turnOff'),
      icon: Link2Off,
      destructive: true,
    })
    if (!ok) return
    setRevoking(true)
    const result = await revokePublicLink(recordId).catch(() => null)
    if (result?.success) {
      setPublicToken(null)
    } else {
      toast.error(tc('shareLink.revokeFailed'))
    }
    setRevoking(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-w-md"
        aria-describedby={undefined}
        onCloseAutoFocus={(event) => {
          const meters = metersToReveal.current
          if (!meters) return
          metersToReveal.current = null
          // The focus goes to the first empty box, not back to the button.
          event.preventDefault()
          revealRequiredMeters(recordId, meters, { focus: true })
        }}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Link2 className="h-5 w-5" />
            {t('title')}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2 text-sm text-muted-foreground">
            <p>{t('description')}</p>
            <p>{t('followsJob')}</p>
          </div>
          {publicUrl ? (
            <>
              <div className="flex items-center gap-2">
                <Input value={publicUrl} readOnly className="text-xs font-mono" />
                <Button variant="outline" size="icon" onClick={copy} aria-label={t('copyLink')}>
                  {copied ? (
                    <Check className="h-4 w-4 text-emerald-500" />
                  ) : (
                    <Copy className="h-4 w-4" />
                  )}
                </Button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <Button variant="outline" size="sm" asChild>
                  <a href={publicUrl} target="_blank" rel="noopener noreferrer">
                    <ExternalLink className="h-4 w-4" />
                    {tc('shareLink.preview')}
                  </a>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-destructive hover:text-destructive"
                  onClick={handleRevoke}
                  disabled={revoking}
                >
                  {revoking && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  {tc('shareLink.turnOff')}
                </Button>
              </div>
            </>
          ) : (
            <Button onClick={handleGenerate} disabled={generatingLink}>
              {generatingLink && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {t('generateLink')}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
