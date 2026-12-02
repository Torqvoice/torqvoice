/**
 * What Billit's answers become in Torqvoice: its refusal in its own words,
 * the id a send comes back with, and where a sent document stands. Shapes
 * from docs.billit.be; the exact 200 body has not been seen live yet, so
 * the id is read from each shape it could plausibly take.
 */
import { describe, expect, it } from 'vitest'
import { deliveryFrom, messageIdFrom, refusalText } from '@/integrations/billit/server'

describe('a refusal', () => {
  it("is Billit's description, from a single error or a list", () => {
    expect(
      refusalText(
        JSON.stringify({
          Code: 'TheCustomerDoesNotSupportPeppolForType_0',
          Description: 'De klant ondersteunt geen Peppol',
        })
      )
    ).toBe('De klant ondersteunt geen Peppol')
    expect(refusalText(JSON.stringify({ errors: [{ Code: 'SomethingNew' }] }))).toBe('SomethingNew')
  })

  it("stores a refused key as Torqvoice's own reason, worded on screen", () => {
    expect(refusalText(JSON.stringify({ errors: [{ Code: 'ApiKeyNotValid' }] }))).toBe(
      'code:accessPointKey'
    )
  })

  it("passes Billit's own description through, as seen from the sandbox on 2 Dec 2026", () => {
    expect(
      refusalText(
        '{"errors":[{"Code":"TheCustomerDoesNotSupportPeppolForType_0_","Description":"The customer does not support Peppol for type Invoice"}]}'
      )
    ).toBe('The customer does not support Peppol for type Invoice')
  })

  it('is the body itself when it is not JSON', () => {
    expect(refusalText('Bad Request')).toBe('Bad Request')
  })
})

describe('the id of a send', () => {
  it('is read from a bare number, an object or a list', () => {
    expect(messageIdFrom('12345')).toBe('12345')
    expect(messageIdFrom(JSON.stringify({ InboxItemID: 777 }))).toBe('777')
    expect(messageIdFrom(JSON.stringify([{ InboxItemId: 'abc' }]))).toBe('abc')
    expect(messageIdFrom('')).toBeNull()
  })
})

describe('where a sent document stands', () => {
  it('maps Delivered, Error and Pending, and says unknown for anything else', () => {
    expect(
      deliveryFrom({
        CurrentDocumentDeliveryDetails: {
          DocumentDeliveryStatus: 'Delivered',
          DocumentDeliveryDate: '2027-01-14T10:41:00Z',
        },
      })
    ).toEqual({ status: 'delivered', at: new Date('2027-01-14T10:41:00Z') })
    expect(
      deliveryFrom({
        CurrentDocumentDeliveryDetails: {
          DocumentDeliveryStatus: 'Error',
          DocumentRefusedInfo: 'Unknown buyer reference',
          DocumentRefusedReasonTC: 'InvalidInvoice',
        },
      })
    ).toEqual({ status: 'failed', detail: 'Unknown buyer reference · InvalidInvoice' })
    expect(
      deliveryFrom({ CurrentDocumentDeliveryDetails: { DocumentDeliveryStatus: 'Pending' } })
    ).toEqual({
      status: 'sending',
    })
    expect(deliveryFrom({})).toEqual({ status: 'unknown' })
  })
})
