'use client'

import { useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import {
  ConfirmConsequenceList,
  ConfirmFrame,
  ConfirmFrameAction,
  ConfirmFrameCancel,
  ConfirmFrameText,
} from '@/components/confirm-dialog'
import { Checkbox } from '@/components/ui/checkbox'
import { Button } from '@/components/ui/button'
import { Eye, FileText, Loader2, Lock, Sparkles } from 'lucide-react'
import { AppCard } from '@/components/app-card'
import { useModernWorkOrder } from '@/components/work-order-layout-context'
import { RichTextEditor } from './RichTextEditor'
import type { InitialData } from './form-types'
import { aiGenerateServiceNotes } from '@/features/ai/Actions/aiActions'
import { IncludedAiNotice, useIncludedAi } from '@/features/ai/Components/IncludedAi'
import { handleGated } from '@/components/upgrade-gate'

const SKIP_AI_DIALOG_KEY = 'torqvoice:skipAiWriteDialog'
/**
 * Kept apart for the AI in the plan: whoever skipped the dialog while the
 * workshop had its own provider has not been told where this one sends things.
 */
const SKIP_INCLUDED_AI_DIALOG_KEY = 'torqvoice:skipIncludedAiWriteDialog'

interface NotesSectionProps {
  initialData: InitialData
  onNotesChange: (field: 'invoiceNotes' | 'diagnosticNotes' | 'description', value: string) => void
  serviceRecordId?: string
  aiEnabled?: boolean
  /** The customer notes print on the invoice, so a locked invoice freezes them. */
  publicLocked?: boolean
  /** Only when the internal notes have no save of their own on a locked invoice. */
  internalLocked?: boolean
  /**
   * Notes saved elsewhere that the page has taken, because nothing was typed
   * in them here; see useServiceFormState. A note being typed is never in it.
   */
  adopted?: {
    invoiceNotes?: { value: unknown }
    diagnosticNotes?: { value: unknown }
  }
}

function hasContent(html: string): boolean {
  const text = html.replace(/<[^>]*>/g, '').trim()
  return text.length > 0
}

export function NotesSection({
  initialData,
  onNotesChange,
  serviceRecordId,
  aiEnabled,
  publicLocked = false,
  internalLocked = false,
  adopted,
}: NotesSectionProps) {
  const t = useTranslations('service.notes')
  const modern = useModernWorkOrder()
  const { included, check } = useIncludedAi()
  const skipKeyOf = (isIncluded: boolean) =>
    isIncluded ? SKIP_INCLUDED_AI_DIALOG_KEY : SKIP_AI_DIALOG_KEY
  const [noteType, setNoteType] = useState<'public' | 'internal'>('public')
  const [publicNotes, setPublicNotes] = useState(initialData.invoiceNotes || '')
  const [internalNotes, setInternalNotes] = useState(initialData.diagnosticNotes || '')
  const [generating, setGenerating] = useState(false)
  const [checking, setChecking] = useState(false)
  const [showDialog, setShowDialog] = useState(false)
  const [dontShowAgain, setDontShowAgain] = useState(false)

  const notes = useRef({ public: publicNotes, internal: internalNotes })
  notes.current = { public: publicNotes, internal: internalNotes }

  const adoptedPublic = adopted?.invoiceNotes
  const adoptedInternal = adopted?.diagnosticNotes
  useEffect(() => {
    if (adoptedPublic) setPublicNotes(String(adoptedPublic.value ?? ''))
  }, [adoptedPublic])
  useEffect(() => {
    if (adoptedInternal) setInternalNotes(String(adoptedInternal.value ?? ''))
  }, [adoptedInternal])

  const handlePublicChange = (html: string) => {
    setPublicNotes(html)
    onNotesChange('invoiceNotes', html)
  }

  const handleInternalChange = (html: string) => {
    setInternalNotes(html)
    onNotesChange('diagnosticNotes', html)
  }

  const runAiGenerate = async (
    mode: 'replace' | 'append',
    target: 'public' | 'internal' = noteType,
    isIncluded = included
  ) => {
    if (!serviceRecordId) return
    setGenerating(true)
    const before = notes.current[target]
    try {
      const result = await aiGenerateServiceNotes(serviceRecordId, isIncluded)
      if (result.success && result.data) {
        const html = result.data.replace(/\n/g, '<br>')
        // What was typed while the text was being written is kept, above it.
        const currentNotes = notes.current[target]
        const typedSince = currentNotes !== before && hasContent(currentNotes)
        const finalHtml = mode === 'append' || typedSince ? `${currentNotes}<br><br>${html}` : html

        if (target === 'public') {
          setPublicNotes(finalHtml)
          onNotesChange('invoiceNotes', finalHtml)
        } else {
          setInternalNotes(finalHtml)
          onNotesChange('diagnosticNotes', finalHtml)
        }
        toast.success(t('aiGenerated'))
      } else if (!handleGated(result)) {
        toast.error(result.error ?? t('aiGenerateFailed'))
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('aiGenerateFailed'))
    } finally {
      setGenerating(false)
    }
  }

  // The overhauled page shows both notes at once, so the button says which
  // one it writes to; the classic page writes to the open tab.
  const handleAiClick = async (target: 'public' | 'internal' = noteType) => {
    setNoteType(target)
    // Whose AI it is decides which dialog was skipped, so it is asked first.
    setChecking(true)
    const isIncluded = await check()
    setChecking(false)
    const skipDialog = localStorage.getItem(skipKeyOf(isIncluded)) === 'true'
    // As they are now: somebody may have typed while it was asked.
    const currentNotes = notes.current[target]

    if (skipDialog && !hasContent(currentNotes)) {
      runAiGenerate('replace', target, isIncluded)
    } else {
      setDontShowAgain(false)
      setShowDialog(true)
    }
  }

  const handleGenerate = (mode: 'replace' | 'append') => {
    if (dontShowAgain) {
      localStorage.setItem(skipKeyOf(included), 'true')
    }
    setShowDialog(false)
    runAiGenerate(mode)
  }

  const notesHaveContent = hasContent(noteType === 'public' ? publicNotes : internalNotes)
  const publicHasContent = hasContent(publicNotes)
  const internalHasContent = hasContent(internalNotes)

  const aiDialog = (
    <ConfirmFrame
      open={showDialog}
      onDismiss={() => setShowDialog(false)}
      title={t('aiDialogTitle')}
      icon={Sparkles}
      footer={
        <>
          <ConfirmFrameCancel>{t('aiOverwriteCancel')}</ConfirmFrameCancel>
          {notesHaveContent && (
            <ConfirmFrameAction variant="outline" onClick={() => handleGenerate('append')}>
              {t('aiOverwriteAppend')}
            </ConfirmFrameAction>
          )}
          <ConfirmFrameAction onClick={() => handleGenerate('replace')}>
            {notesHaveContent ? t('aiOverwriteReplace') : t('aiGenerate')}
          </ConfirmFrameAction>
        </>
      }
    >
      <ConfirmFrameText className={notesHaveContent ? 'pb-1' : undefined}>
        <p>{t('aiDialogDescription')}</p>
        <IncludedAiNotice use="serviceDescription" className="mt-2" />
      </ConfirmFrameText>
      {notesHaveContent && (
        <ConfirmConsequenceList lines={[{ text: t('aiOverwriteDescription'), emphasis: true }]} />
      )}
      <div className="border-card-edge/45 flex items-center gap-2.5 border-t px-5 py-3">
        <Checkbox
          id="dont-show-again"
          checked={dontShowAgain}
          onCheckedChange={(checked) => setDontShowAgain(checked === true)}
        />
        <label htmlFor="dont-show-again" className="text-muted-foreground text-[13px]">
          {t('aiDontShowAgain')}
        </label>
      </div>
    </ConfirmFrame>
  )

  const isLocked = (target: 'public' | 'internal') =>
    target === 'public' ? publicLocked : internalLocked
  const aiButton = (target: 'public' | 'internal') =>
    aiEnabled && serviceRecordId && !isLocked(target) ? (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-7 gap-1.5 text-xs"
        onClick={() => handleAiClick(target)}
        disabled={generating || checking}
      >
        {generating && noteType === target ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <Sparkles className="h-3.5 w-3.5" />
        )}
        {t('aiWrite')}
      </Button>
    ) : null

  // Both notes open at once, side by side: the staff one tinted so nobody
  // types a remark about the customer into the box that prints on the invoice.
  if (modern) {
    return (
      <div className="grid grid-cols-1 gap-3 @2xl:grid-cols-2" data-testid="notes-section">
        <div data-testid="notes-internal">
          <AppCard
            icon={Lock}
            title={t('internalTitle')}
            description={t('internalHelper')}
            action={aiButton('internal')}
            className="border-amber-500/30 bg-amber-500/5 hover:border-amber-500/40"
            // The editor fills the card to its edges: the card is the field,
            // where it used to be a frame around a second, smaller box.
            contentClassName="p-0"
          >
            <RichTextEditor
              variant="flush"
              content={internalNotes}
              onChange={handleInternalChange}
              editable={!internalLocked}
              placeholder={t('internalPlaceholder')}
            />
          </AppCard>
        </div>
        <div data-testid="notes-customer">
          <AppCard
            icon={Eye}
            title={t('publicTitle')}
            description={t('publicHelper')}
            action={aiButton('public')}
            contentClassName="p-0"
          >
            <RichTextEditor
              variant="flush"
              content={publicNotes}
              onChange={handlePublicChange}
              editable={!publicLocked}
              placeholder={t('publicPlaceholder')}
            />
          </AppCard>
        </div>
        {aiDialog}
      </div>
    )
  }

  return (
    // The panel is the field, as on the quote: header, tabs, then the editor
    // to the panel's edges and one line saying who reads the note.
    <div className="overflow-hidden rounded-lg border">
      <h3 className="flex items-center gap-2 px-3 pt-3 text-sm font-semibold">
        <FileText className="h-3.5 w-3.5" />
        {t('title')}
      </h3>

      <Tabs value={noteType} onValueChange={(v) => setNoteType(v as 'public' | 'internal')}>
        <div className="flex items-center justify-between gap-2 px-3 py-2">
          <TabsList className="h-8">
            <TabsTrigger value="public" className="text-xs">
              {t('public')}
              {publicHasContent && (
                <span aria-hidden className="ml-1.5 h-1.5 w-1.5 rounded-full bg-sky-500" />
              )}
            </TabsTrigger>
            <TabsTrigger value="internal" className="text-xs">
              {t('internal')}
              {internalHasContent && (
                <span aria-hidden className="ml-1.5 h-1.5 w-1.5 rounded-full bg-orange-500" />
              )}
            </TabsTrigger>
          </TabsList>
          {aiEnabled && serviceRecordId && !isLocked(noteType) && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 gap-1.5 text-xs"
              onClick={() => handleAiClick()}
              disabled={generating || checking}
            >
              {generating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              {t('aiWrite')}
            </Button>
          )}
        </div>

        <TabsContent value="public" className="mt-0 border-t">
          <RichTextEditor
            variant="flush"
            gutter="panel"
            content={publicNotes}
            onChange={handlePublicChange}
            editable={!publicLocked}
            placeholder={t('publicPlaceholder')}
          />
          <p className="border-t bg-muted/30 px-3 py-1.5 text-xs text-muted-foreground">
            {t('publicHelper')}
          </p>
        </TabsContent>

        <TabsContent value="internal" className="mt-0 border-t">
          <RichTextEditor
            variant="flush"
            gutter="panel"
            content={internalNotes}
            onChange={handleInternalChange}
            editable={!internalLocked}
            placeholder={t('internalPlaceholder')}
          />
          <p className="border-t bg-muted/30 px-3 py-1.5 text-xs text-muted-foreground">
            {t('internalHelper')}
          </p>
        </TabsContent>
      </Tabs>

      {aiDialog}
    </div>
  )
}
