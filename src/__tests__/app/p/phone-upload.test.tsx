/**
 * Photos sent from a phone in the workshop: made smaller before they leave, as
 * a camera's own file can be more than the server takes, and one that did not
 * get through can be sent again without finding it once more.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'

const compressImage = vi.hoisted(() => vi.fn())
vi.mock('@/lib/compress-image', () => ({ compressImage }))

import { FixHandoffClient } from '@/app/(public)/p/[token]/fix-handoff-client'
import { InspectionHandoffClient } from '@/app/(public)/p/[token]/inspection-handoff-client'
import { VehicleHandoffClient } from '@/app/(public)/p/[token]/vehicle-handoff-client'

const camera = new File(['straight off the camera'], 'IMG_1.jpg', { type: 'image/jpeg' })
const small = new File(['small'], 'IMG_1.jpg', { type: 'image/jpeg' })
const fetchMock = vi.fn()
const answer = (status: number, body: object = {}) => new Response(JSON.stringify(body), { status })
const posts = () => fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')
const sentFile = (n: number) => (posts()[n][1].body as FormData).get('file') as File

beforeEach(() => {
  vi.clearAllMocks()
  compressImage.mockResolvedValue(small)
  vi.stubGlobal('fetch', fetchMock)
  URL.createObjectURL = vi.fn(() => 'blob:preview')
  URL.revokeObjectURL = vi.fn()
})

const choose = (container: HTMLElement) =>
  fireEvent.change(container.querySelector('input[type="file"]') as HTMLInputElement, {
    target: { files: [camera] },
  })

describe('a photo from the phone', () => {
  it("of the vehicle is sent small, and again when it didn't get through", async () => {
    fetchMock.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(answer(200))
    const { container } = render(
      <VehicleHandoffClient
        token="vh1.a.b"
        brand={null}
        vehicle={{ plate: 'EV11223', name: '2019 Volvo V90' }}
      />
    )
    choose(container)
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Added')).toBeInTheDocument()
    expect(posts()).toHaveLength(2)
    expect(sentFile(0).size).toBe(small.size)
    expect(sentFile(1).size).toBe(small.size)
  })

  it('of a repair is sent small, and again from its own tile', async () => {
    let tries = 0
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.method !== 'POST') return answer(200, { count: 0, max: 4 })
      tries += 1
      if (tries === 1) throw new Error('offline')
      return answer(200, { count: 1 })
    })
    const { container } = render(
      <FixHandoffClient token="fx1.a.b" brand={null} code="P0420" purpose="fix" />
    )
    choose(container)
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(posts()).toHaveLength(2))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull())
    expect(sentFile(1).size).toBe(small.size)
  })

  it('of a check says on that check that it was not added', async () => {
    fetchMock.mockRejectedValue(new Error('offline'))
    const item = (id: string, name: string) => ({
      id,
      name,
      section: 'Brakes',
      code: null,
      condition: 'not_inspected',
      defect: false,
      photoRequired: false,
      photoCount: 0,
    })
    const { container } = render(
      <InspectionHandoffClient
        token="ih1.a.b"
        brand={null}
        inspection={{
          completed: false,
          name: 'Yearly check',
          plate: 'EV11223',
          vehicle: '2019 Volvo V90',
          items: [item('i1', 'Brake discs'), item('i2', 'Brake pads')],
        }}
      />
    )
    const row = screen.getAllByTestId('handoff-item')[0]
    fireEvent.click(within(row).getAllByRole('button')[0])
    choose(container)
    const [discs, pads] = screen.getAllByTestId('handoff-item')
    expect(await within(discs).findByText('Not added')).toBeInTheDocument()
    expect(within(pads).queryByText('Not added')).toBeNull()
  })
})
