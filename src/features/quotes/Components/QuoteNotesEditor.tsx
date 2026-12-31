'use client'

import { memo } from 'react'
import { FileText } from 'lucide-react'
import { RichTextEditor } from '@/features/vehicles/Components/service-edit/RichTextEditor'

interface QuoteNotesEditorProps {
  description: string
  onDescriptionChange: (v: string) => void
  notes: string
  onNotesChange: (v: string) => void
  /**
   * A locked quote refuses edits. The fieldset around this turns off inputs
   * and buttons but not a contenteditable, so the editor has to be told, or
   * text typed into a locked quote looks accepted and is never saved.
   */
  locked?: boolean
  t: (key: string) => string
}

export const QuoteNotesEditor = memo(function QuoteNotesEditor({
  description,
  onDescriptionChange,
  notes,
  onNotesChange,
  locked = false,
  t,
}: QuoteNotesEditorProps) {
  // Both notes are on the page at once. One used to hide behind a drop-down
  // that opened on the public one, so a customer's message kept in the internal
  // note was missed.
  return (
    // The panel is the field: its header, then each editor to the panel's
    // edges, under one line saying who reads the note. It used to be a frame
    // around a second, smaller bordered box.
    <div className="overflow-hidden rounded-lg border">
      <h3 className="flex items-center gap-2 px-3 py-2 text-sm font-semibold">
        <FileText className="h-3.5 w-3.5" />
        {t('notes.title')}
      </h3>
      <section aria-label={t('notes.public')}>
        <NoteHeading label={t('notes.public')} helper={t('notes.publicHelper')} />
        <RichTextEditor
          variant="flush"
          gutter="panel"
          editable={!locked}
          content={description}
          onChange={onDescriptionChange}
          placeholder={t('notes.publicPlaceholder')}
        />
      </section>
      <section aria-label={t('notes.internal')}>
        <NoteHeading label={t('notes.internal')} helper={t('notes.internalHelper')} />
        <RichTextEditor
          variant="flush"
          gutter="panel"
          editable={!locked}
          content={notes}
          onChange={onNotesChange}
          placeholder={t('notes.internalPlaceholder')}
        />
      </section>
    </div>
  )
})

function NoteHeading({ label, helper }: { label: string; helper: string }) {
  return (
    <p className="border-y bg-muted/30 px-3 py-1.5 text-xs text-muted-foreground">
      <span className="font-medium text-foreground">{label}</span> · {helper}
    </p>
  )
}
