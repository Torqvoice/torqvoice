/**
 * What the customer sees of a file just added to a job. A photo is shown; a
 * document starts hidden, because it can be a supplier's invoice with the
 * buying prices on it, and it used to be printed with the customer's invoice
 * without anybody choosing that.
 */
import { fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() } }))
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
vi.mock('@/lib/compress-image', () => ({ compressImage: async (file: File) => file }))

import { ConfirmProvider } from '@/components/confirm-dialog'
import {
  type MediaKind,
  MediaGrid,
  type MediaStore,
} from '@/features/vehicles/Components/service-page/modern/MediaGrid'

const add = vi.fn(async (_file: unknown) => ({ success: false, error: 'stop here' }))
const store = { add, update: vi.fn(), remove: vi.fn() } as unknown as MediaStore

async function addTo(kind: MediaKind, file: File) {
  const { container } = render(
    <ConfirmProvider>
      <MediaGrid kind={kind} serviceRecordId="job1" store={store} files={[]} />
    </ConfirmProvider>
  )
  const input = container.querySelector('input[type="file"]') as HTMLInputElement
  fireEvent.change(input, { target: { files: [file] } })
  await waitFor(() => expect(add).toHaveBeenCalled())
  return (add.mock.calls[0][0] as { includeInInvoice: boolean }).includeInInvoice
}

describe('a file just added to a job', () => {
  beforeEach(() => {
    add.mockClear()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ url: '/f', fileName: 'f', fileType: 't', fileSize: 1 }),
      }))
    )
  })
  afterEach(() => vi.unstubAllGlobals())

  it.each<[MediaKind, string, string]>([
    ['document', 'supplier.pdf', 'application/pdf'],
    ['diagnostic', 'scan.pdf', 'application/pdf'],
    ['dropoff', 'arrival.png', 'image/png'],
  ])('is hidden from the customer as %s', async (kind, name, type) => {
    expect(await addTo(kind, new File(['x'], name, { type }))).toBe(false)
  })

  it('is shown to the customer as a photo', async () => {
    expect(await addTo('image', new File(['x'], 'brakes.png', { type: 'image/png' }))).toBe(true)
  })
})
