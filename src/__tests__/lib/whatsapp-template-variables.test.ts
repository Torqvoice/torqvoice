// @vitest-environment node
/**
 * What fills the blanks of an approved WhatsApp template.
 *
 * The vehicle was only looked up for a photo sent from a job, so a template
 * reading "Your {{2}} is ready" went out as "Your - is ready" with every
 * invoice, quote, inspection and scheduled message.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { db } = vi.hoisted(() => ({
  db: {
    customer: { findFirst: vi.fn(async () => ({ name: 'Kari' })) },
    serviceRecord: { findFirst: vi.fn() },
    quote: { findFirst: vi.fn() },
    inspection: { findFirst: vi.fn() },
    vehicle: { findFirst: vi.fn() },
  },
}))
vi.mock('@/lib/db', () => ({ db }))
const sendOrgWhatsapp = vi.hoisted(() => vi.fn())
vi.mock('@/lib/whatsapp', () => ({ sendOrgWhatsapp }))
vi.mock('@/lib/sms', () => ({}))
vi.mock('@/lib/telegram', () => ({}))
vi.mock('@/lib/notify', () => ({ notify: vi.fn() }))
vi.mock('@/features/email/Lib/sendTemplatedMail', () => ({ sendTemplatedMail: vi.fn() }))

import { dispatchScheduledMessage } from '@/features/scheduled-messages/Lib/dispatchScheduledMessage'
import { resolveTemplateVariables } from '@/lib/whatsapp/templateVariables'

const golf = { year: 2020, make: 'VW', model: 'Golf', licensePlate: 'AB12345' }

beforeEach(() => {
  for (const table of [db.serviceRecord, db.quote, db.inspection, db.vehicle]) {
    table.findFirst.mockReset().mockResolvedValue(null)
  }
})

describe('the vehicle in a template', () => {
  it.each([
    ['ServiceRecord', db.serviceRecord],
    ['invoice', db.serviceRecord],
    ['quote', db.quote],
    ['inspection', db.inspection],
  ])('is the one the %s is for', async (relatedEntityType, table) => {
    table.findFirst.mockResolvedValue({ vehicle: golf })
    const values = await resolveTemplateVariables(['vehicle', 'plate'], {
      organizationId: 'org_1',
      relatedEntityType,
      relatedEntityId: 'doc_1',
    })
    expect(values).toEqual(['2020 VW Golf', 'AB12345'])
    expect(table.findFirst.mock.calls[0][0].where).toEqual({
      id: 'doc_1',
      organizationId: 'org_1',
    })
  })

  it('is the one typed on a quote that has no saved one', async () => {
    db.quote.findFirst.mockResolvedValue({
      vehicle: null,
      typedVehicleYear: null,
      typedVehicleMake: 'Ford',
      typedVehicleModel: 'Focus',
      typedVehiclePlate: 'ZZ17 FCS',
    })
    const values = await resolveTemplateVariables(['vehicle', 'plate'], {
      organizationId: 'org_1',
      relatedEntityType: 'quote',
      relatedEntityId: 'doc_1',
    })
    expect(values).toEqual(['Ford Focus', 'ZZ17 FCS'])
  })

  it('is the one a scheduled message was written about', async () => {
    await dispatchScheduledMessage({
      id: 'msg_1',
      channel: 'whatsapp',
      subject: null,
      body: 'Time for a service',
      recipient: '+4712345678',
      organizationId: 'org_1',
      customerId: null,
      vehicleId: 'veh_1',
    })
    const sent = sendOrgWhatsapp.mock.calls[0][1]
    expect(sent.vehicleId).toBe('veh_1')

    db.vehicle.findFirst.mockResolvedValue(golf)
    const values = await resolveTemplateVariables(['vehicle'], { organizationId: 'org_1', ...sent })
    expect(values).toEqual(['2020 VW Golf'])
    expect(db.vehicle.findFirst.mock.calls[0][0].where).toEqual({
      id: 'veh_1',
      organizationId: 'org_1',
    })
  })

  it('is a dash when there is none', async () => {
    const values = await resolveTemplateVariables(['vehicle', 'plate'], {
      organizationId: 'org_1',
      relatedEntityType: 'quote',
      relatedEntityId: 'doc_1',
    })
    expect(values).toEqual(['-', '-'])
  })
})

it('puts a message of several lines on one, which is all a template takes', async () => {
  const values = await resolveTemplateVariables(['message'], {
    organizationId: 'org_1',
    body: 'Your invoice is ready:\nhttps://example.com/1\r\n\r\nRegards\t     Fjord Bil ',
  })
  expect(values).toEqual(['Your invoice is ready: https://example.com/1 Regards Fjord Bil'])
})
