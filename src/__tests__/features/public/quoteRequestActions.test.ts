import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// The link is open: whether an expired one is refused is share-link-open's
// business, and each of these tests is about what happens after that.
const findSharedDocument = vi.hoisted(() => vi.fn(async () => ({ open: true })))
vi.mock('@/lib/share-link.server', () => ({ findSharedDocument }))

vi.mock('@/lib/db', () => ({
  db: {
    appSetting: { findUnique: vi.fn(async () => null) },
    inspection: {
      findFirst: vi.fn(),
    },
    inspectionQuoteRequest: {
      findFirst: vi.fn(),
      create: vi.fn(),
      delete: vi.fn(),
    },
  },
}))

vi.mock('@/lib/notify', () => ({
  notify: vi.fn(),
}))

import {
  createQuoteRequest,
  cancelQuoteRequest,
} from '@/features/inspections/Actions/quoteRequestActions'
import { db } from '@/lib/db'
import { notify } from '@/lib/notify'
import {
  RestoreInProgressError,
  freezeOrganization,
  unfreezeOrganization,
} from '@/lib/backup/freeze'

const mockFindInspection = vi.mocked(db.inspection.findFirst)
const mockFindRequest = vi.mocked(db.inspectionQuoteRequest.findFirst)
const mockCreateRequest = vi.mocked(db.inspectionQuoteRequest.create)
const mockDeleteRequest = vi.mocked(db.inspectionQuoteRequest.delete)
const mockNotify = vi.mocked(notify)

const INSPECTION = {
  id: 'insp-1',
  publicToken: 'pub-tok-1',
  organizationId: 'org-1',
  vehicle: { customer: { name: 'Jane Smith' } },
}

const PENDING_REQUEST = {
  id: 'req-1',
  inspectionId: 'insp-1',
  status: 'pending',
}

beforeEach(() => {
  vi.resetAllMocks()
  findSharedDocument.mockResolvedValue({ open: true })
  mockCreateRequest.mockResolvedValue({} as any)
  mockDeleteRequest.mockResolvedValue({} as any)
})

afterEach(() => {
  unfreezeOrganization('org-1')
})

describe('while the workshop is being restored', () => {
  it('createQuoteRequest refuses and writes nothing', async () => {
    freezeOrganization('org-1')
    mockFindInspection.mockResolvedValue(INSPECTION as any)
    mockFindRequest.mockResolvedValue(null)
    await expect(
      createQuoteRequest({
        inspectionId: 'insp-1',
        publicToken: 'pub-tok-1',
        selectedItemIds: ['item-1'],
      })
    ).rejects.toBeInstanceOf(RestoreInProgressError)
    expect(mockCreateRequest).not.toHaveBeenCalled()
    expect(mockNotify).not.toHaveBeenCalled()
  })

  it('cancelQuoteRequest refuses and deletes nothing', async () => {
    freezeOrganization('org-1')
    mockFindInspection.mockResolvedValue(INSPECTION as any)
    mockFindRequest.mockResolvedValue(PENDING_REQUEST as any)
    await expect(
      cancelQuoteRequest({ inspectionId: 'insp-1', publicToken: 'pub-tok-1' })
    ).rejects.toBeInstanceOf(RestoreInProgressError)
    expect(mockDeleteRequest).not.toHaveBeenCalled()
  })
})

describe('createQuoteRequest', () => {
  it('throws ZodError when required fields are missing', async () => {
    await expect(createQuoteRequest({})).rejects.toThrow()
  })

  it('throws ZodError when selectedItemIds is empty', async () => {
    await expect(
      createQuoteRequest({ inspectionId: 'insp-1', publicToken: 'tok-1', selectedItemIds: [] })
    ).rejects.toThrow()
  })

  it('returns error when inspection is not found', async () => {
    mockFindInspection.mockResolvedValue(null)
    const result = await createQuoteRequest({
      inspectionId: 'bad-id',
      publicToken: 'bad-token',
      selectedItemIds: ['item-1'],
    })
    expect(result).toEqual({ success: false, error: 'Inspection not found' })
  })

  it('returns error when a pending request already exists', async () => {
    mockFindInspection.mockResolvedValue(INSPECTION as any)
    mockFindRequest.mockResolvedValue(PENDING_REQUEST as any)
    const result = await createQuoteRequest({
      inspectionId: 'insp-1',
      publicToken: 'pub-tok-1',
      selectedItemIds: ['item-1'],
    })
    expect(result).toEqual({
      success: false,
      error: 'A quote request is already pending for this inspection',
      alreadyRequested: true,
    })
  })

  it('creates the request and returns success', async () => {
    mockFindInspection.mockResolvedValue(INSPECTION as any)
    mockFindRequest.mockResolvedValue(null)
    const result = await createQuoteRequest({
      inspectionId: 'insp-1',
      publicToken: 'pub-tok-1',
      selectedItemIds: ['item-1', 'item-2'],
    })
    expect(result).toEqual({ success: true })
    expect(mockCreateRequest).toHaveBeenCalledWith({
      data: expect.objectContaining({
        inspectionId: 'insp-1',
        selectedItemIds: ['item-1', 'item-2'],
        organizationId: 'org-1',
      }),
    })
  })

  it('stores optional message in the quote request', async () => {
    mockFindInspection.mockResolvedValue(INSPECTION as any)
    mockFindRequest.mockResolvedValue(null)
    await createQuoteRequest({
      inspectionId: 'insp-1',
      publicToken: 'pub-tok-1',
      selectedItemIds: ['item-1'],
      message: 'Please prioritize the brakes',
    })
    expect(mockCreateRequest).toHaveBeenCalledWith({
      data: expect.objectContaining({ message: 'Please prioritize the brakes' }),
    })
  })

  it('sends a notification after creating the request', async () => {
    mockFindInspection.mockResolvedValue(INSPECTION as any)
    mockFindRequest.mockResolvedValue(null)
    await createQuoteRequest({
      inspectionId: 'insp-1',
      publicToken: 'pub-tok-1',
      selectedItemIds: ['item-1', 'item-2'],
    })
    expect(mockNotify).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'org-1',
        type: 'inspection_quote_request',
        entityId: 'insp-1',
      })
    )
  })

  it('includes item count in notification message', async () => {
    mockFindInspection.mockResolvedValue(INSPECTION as any)
    mockFindRequest.mockResolvedValue(null)
    await createQuoteRequest({
      inspectionId: 'insp-1',
      publicToken: 'pub-tok-1',
      selectedItemIds: ['item-1', 'item-2', 'item-3'],
    })
    expect(mockNotify).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining('3 item(s)') })
    )
  })

  it('names the requested checks in the notification, and counts the rest', async () => {
    mockFindInspection.mockResolvedValue({
      ...INSPECTION,
      items: [
        { id: 'item-1', name: 'Brake hose' },
        { id: 'item-2', name: 'Tyres' },
        { id: 'item-3', name: 'Wipers' },
        { id: 'item-4', name: 'Horn' },
      ],
    } as any)
    mockFindRequest.mockResolvedValue(null)
    await createQuoteRequest({
      inspectionId: 'insp-1',
      publicToken: 'pub-tok-1',
      selectedItemIds: ['item-1', 'item-2', 'item-3', 'item-4'],
    })
    expect(mockNotify).toHaveBeenCalledWith(
      expect.objectContaining({
        message:
          'Jane Smith requested a quote for Brake hose, Tyres, Wipers and 1 more from an inspection',
      })
    )
    // Only the ticked checks are looked up, in checklist order.
    expect((mockFindInspection.mock.calls[0][0] as any).include.items).toMatchObject({
      where: { id: { in: ['item-1', 'item-2', 'item-3', 'item-4'] } },
      orderBy: { sortOrder: 'asc' },
    })
  })

  it('uses customer name in notification message', async () => {
    mockFindInspection.mockResolvedValue(INSPECTION as any)
    mockFindRequest.mockResolvedValue(null)
    await createQuoteRequest({
      inspectionId: 'insp-1',
      publicToken: 'pub-tok-1',
      selectedItemIds: ['item-1'],
    })
    expect(mockNotify).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining('Jane Smith') })
    )
  })

  it("falls back to 'A customer' when customer is missing", async () => {
    mockFindInspection.mockResolvedValue({ ...INSPECTION, vehicle: { customer: null } } as any)
    mockFindRequest.mockResolvedValue(null)
    await createQuoteRequest({
      inspectionId: 'insp-1',
      publicToken: 'pub-tok-1',
      selectedItemIds: ['item-1'],
    })
    expect(mockNotify).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining('A customer') })
    )
  })
})

describe('cancelQuoteRequest', () => {
  it('returns error when inspection is not found', async () => {
    mockFindInspection.mockResolvedValue(null)
    const result = await cancelQuoteRequest({ inspectionId: 'bad-id', publicToken: 'bad-token' })
    expect(result).toEqual({ success: false, error: 'Inspection not found' })
  })

  it('returns error when no pending request exists', async () => {
    mockFindInspection.mockResolvedValue(INSPECTION as any)
    mockFindRequest.mockResolvedValue(null)
    const result = await cancelQuoteRequest({ inspectionId: 'insp-1', publicToken: 'pub-tok-1' })
    expect(result).toEqual({ success: false, error: 'No pending quote request found' })
  })

  it('deletes the pending request and returns success', async () => {
    mockFindInspection.mockResolvedValue(INSPECTION as any)
    mockFindRequest.mockResolvedValue(PENDING_REQUEST as any)
    const result = await cancelQuoteRequest({ inspectionId: 'insp-1', publicToken: 'pub-tok-1' })
    expect(result).toEqual({ success: true })
    expect(mockDeleteRequest).toHaveBeenCalledWith({ where: { id: 'req-1' } })
    // The workshop was told of the request, so it hears when it is taken back.
    expect(mockNotify).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'org-1',
        title: 'Quote Request Cancelled',
        message: expect.stringContaining('Jane Smith'),
        entityId: 'insp-1',
      })
    )
  })

  it('does not delete when inspection token does not match', async () => {
    mockFindInspection.mockResolvedValue(null)
    await cancelQuoteRequest({ inspectionId: 'insp-1', publicToken: 'wrong-token' })
    expect(mockDeleteRequest).not.toHaveBeenCalled()
  })
})
