/**
 * Deleting a file tile on a work order or an inspection. When the delete
 * never reaches the server the tile says it failed and can be pressed again.
 * It used to stay busy, with its Delete button dead, until the page was
 * reloaded. It asks first: one tap on the bin, beside the eye, used to take a
 * photo of the car as it came in for good.
 */
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const toastError = vi.fn()

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    warning: vi.fn(),
    error: (...args: unknown[]) => toastError(...args),
  },
}))
vi.mock('@/features/vehicles/Actions/addServiceAttachment', () => ({
  addServiceAttachment: vi.fn(),
}))
vi.mock('@/features/vehicles/Actions/updateServiceAttachment', () => ({
  updateServiceAttachment: vi.fn(),
}))
vi.mock('@/features/vehicles/Actions/serviceActions', () => ({
  deleteServiceAttachment: vi.fn(),
}))
vi.mock('@/features/settings/Actions/timezoneActions', () => ({ adoptDetectedTimezone: vi.fn() }))
vi.mock('@/features/whatsapp/Components/SendPhotoToWhatsapp', () => ({
  SendPhotoToWhatsapp: () => null,
}))

import { ConfirmProvider } from '@/components/confirm-dialog'
import {
  MediaGrid,
  type MediaStore,
} from '@/features/vehicles/Components/service-page/modern/MediaGrid'

const FILE = {
  id: 'f1',
  fileName: 'alignment-report.pdf',
  fileUrl: '/uploads/alignment-report.pdf',
  fileType: 'application/pdf',
  fileSize: 120_000,
  category: 'document',
  description: null,
  includeInInvoice: true,
  createdAt: new Date('2026-11-09T09:00:00.000Z'),
}

const remove = vi.fn()
const store: MediaStore = {
  add: vi.fn(),
  update: vi.fn(),
  remove: async (id) => remove(id),
}

const renderGrid = () =>
  render(
    <ConfirmProvider>
      <MediaGrid kind="document" serviceRecordId="job1" store={store} files={[FILE]} />
    </ConfirmProvider>
  )

const pressDelete = () =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
  })

const answer = (name: string) =>
  act(async () => {
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name }))
  })

describe('deleting a file tile', () => {
  beforeEach(() => {
    remove.mockReset()
    toastError.mockClear()
  })

  it('names the file and deletes nothing when the answer is no', async () => {
    renderGrid()

    await pressDelete()
    expect(screen.getByRole('alertdialog', { name: 'Delete Attachment' })).toHaveTextContent(
      'alignment-report.pdf'
    )
    await answer('Cancel')

    expect(remove).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Delete' })).toBeEnabled()
  })

  it('removes the tile once the server has deleted the file', async () => {
    remove.mockResolvedValue({ success: true })
    renderGrid()

    await pressDelete()
    await answer('Delete')

    expect(remove).toHaveBeenCalledWith('f1')
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument()
    expect(toastError).not.toHaveBeenCalled()
  })

  it('says the delete failed and stays usable when the request never reaches the server', async () => {
    remove.mockRejectedValue(new TypeError('Failed to fetch'))
    renderGrid()

    await pressDelete()
    await answer('Delete')

    expect(toastError).toHaveBeenCalledWith('Failed to delete')
    expect(screen.getByRole('button', { name: 'Delete' })).toBeEnabled()
  })
})

describe('for somebody who may only look at the job', () => {
  it('opens the file and offers nothing that changes it', () => {
    render(
      <ConfirmProvider>
        <MediaGrid kind="document" serviceRecordId="job1" store={store} files={[FILE]} readOnly />
      </ConfirmProvider>
    )

    expect(screen.getByRole('link', { name: 'alignment-report.pdf' })).toBeInTheDocument()
    expect(screen.queryAllByRole('button')).toHaveLength(0)
    for (const field of screen.queryAllByRole('textbox')) expect(field).toHaveAttribute('readonly')
  })
})
