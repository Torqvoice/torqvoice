/**
 * "AI Write" on a job, in a tab kept open while the workshop's AI changed. The
 * dialog that says where the job is sent can be skipped for good, so whose AI
 * it is has to be asked before it is.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const aiGenerateServiceNotes = vi.fn()
vi.mock('@/features/ai/Actions/aiActions', () => ({
  aiGenerateServiceNotes: (...args: unknown[]) => aiGenerateServiceNotes(...args),
}))
vi.mock('@/lib/analytics', () => ({ track: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/features/vehicles/Components/service-edit/RichTextEditor', () => ({
  RichTextEditor: ({ content, onChange }: { content: string; onChange: (v: string) => void }) => (
    <textarea aria-label="notes" value={content} onChange={(e) => onChange(e.target.value)} />
  ),
}))

import { IncludedAiProvider } from '@/features/ai/Components/IncludedAi'
import { NotesSection } from '@/features/vehicles/Components/service-edit/NotesSection'

const onNotesChange = vi.fn()
const status = vi.fn()

function show(included: boolean) {
  render(
    <IncludedAiProvider workshop="org" possible included={included} status={status}>
      <NotesSection
        initialData={{ invoiceNotes: '', diagnosticNotes: '' } as never}
        onNotesChange={onNotesChange}
        serviceRecordId="sr1"
        aiEnabled
      />
    </IncludedAiProvider>
  )
}
const press = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name }))
  })

beforeEach(() => {
  localStorage.clear()
  onNotesChange.mockReset()
  status.mockReset().mockResolvedValue({ success: true, data: { included: true } })
  aiGenerateServiceNotes.mockReset().mockResolvedValue({ success: true, data: 'New pads.' })
})

describe('AI Write in a tab that thought the workshop had its own provider', () => {
  it('shows the notice even where the dialog was skipped for that provider', async () => {
    localStorage.setItem('torqvoice:skipAiWriteDialog', 'true')
    show(false)
    await press('AI Write')

    expect(await screen.findByText(/Included AI, run by Anthropic/)).toBeInTheDocument()
    expect(aiGenerateServiceNotes).not.toHaveBeenCalled()
    await press('Generate')
    expect(aiGenerateServiceNotes).toHaveBeenCalledWith('sr1', true)
  })

  it('skips the dialog for the AI in the plan once that one was skipped', async () => {
    localStorage.setItem('torqvoice:skipIncludedAiWriteDialog', 'true')
    show(false)
    await press('AI Write')
    await waitFor(() => expect(aiGenerateServiceNotes).toHaveBeenCalledWith('sr1', true))
  })
})

describe('a note typed while it is asked whose AI this is', () => {
  it('is not overwritten: the dialog asks first', async () => {
    localStorage.setItem('torqvoice:skipIncludedAiWriteDialog', 'true')
    let answer: (value: unknown) => void = () => undefined
    status.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    show(true)
    await press('AI Write')
    fireEvent.change(screen.getByLabelText('notes'), { target: { value: 'Call first.' } })
    await act(async () => answer({ success: true, data: { included: true } }))

    expect(await screen.findByRole('button', { name: /Append/ })).toBeInTheDocument()
    expect(aiGenerateServiceNotes).not.toHaveBeenCalled()
  })
})

describe('the text that comes back', () => {
  it('does not replace what was typed while it was being written', async () => {
    let arrive: (value: unknown) => void = () => undefined
    aiGenerateServiceNotes.mockImplementation(() => new Promise((resolve) => (arrive = resolve)))
    show(true)
    await press('AI Write')
    await press('Generate')
    fireEvent.change(screen.getByLabelText('notes'), { target: { value: 'Call first.' } })
    await act(async () => arrive({ success: true, data: 'New pads.' }))

    expect(onNotesChange).toHaveBeenLastCalledWith('invoiceNotes', 'Call first.<br><br>New pads.')
  })
})
