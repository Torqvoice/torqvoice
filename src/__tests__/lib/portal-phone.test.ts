import { describe, expect, it } from 'vitest'
import {
  getPhoneLookupVariants,
  normalizePortalPhone,
  portalPhoneCandidates,
} from '@/lib/portal-phone'

describe('normalizePortalPhone', () => {
  it('keeps a number already in E.164', () => {
    expect(normalizePortalPhone('+4712345678', '+47')).toBe('+4712345678')
  })

  it('reads 00 as the international prefix', () => {
    expect(normalizePortalPhone('004747604248', '+47')).toBe('+4747604248')
  })

  it('reads 00 even with no default country set', () => {
    expect(normalizePortalPhone('004912345678', null)).toBe('+4912345678')
  })

  it('does not mistake 00 for a trunk prefix and country code', () => {
    // The old path stripped both zeros and prepended the country code, which
    // turned a Norwegian number into +47 47 47604248 without complaining.
    expect(normalizePortalPhone('004747604248', '+47')).not.toBe('+474747604248')
  })

  it('adds the country code to a local number', () => {
    expect(normalizePortalPhone('012 34 56 78', '+47')).toBe('+4712345678')
    expect(normalizePortalPhone('12345678', '+47')).toBe('+4712345678')
  })

  it('leaves out a 0 written in brackets after the country code', () => {
    expect(normalizePortalPhone('+44 (0)7700 900123', '+47')).toBe('+447700900123')
    expect(normalizePortalPhone('+49 (0)171 1234567', null)).toBe('+491711234567')
    expect(normalizePortalPhone('0044 (0) 7700 900123', '+44')).toBe('+447700900123')
    // Without a country code it is the ordinary trunk 0.
    expect(normalizePortalPhone('(0)171 1234567', '+49')).toBe('+491711234567')
  })

  it('keeps a leading 0 where it is part of the number', () => {
    expect(normalizePortalPhone('01 02 03 04 05', '+225')).toBe('+2250102030405')
    expect(normalizePortalPhone('06 1234 5678', '+39')).toBe('+390612345678')
    expect(normalizePortalPhone('333 123 4567', '+39')).toBe('+393331234567')
  })

  it('does not count the 1 of a North American number twice', () => {
    expect(normalizePortalPhone('1-555-123-4567', '+1')).toBe('+15551234567')
    expect(normalizePortalPhone('(555) 123-4567', '+1')).toBe('+15551234567')
    // A form that puts the country code in front of what was typed.
    expect(normalizePortalPhone('+11 555 123 4567', '+1')).toBe('+15551234567')
  })

  it('leaves a country code typed without its + alone, since it may be a local number', () => {
    expect(normalizePortalPhone('4791234567', '+47')).toBe('+474791234567')
  })

  it('refuses a local number when no country is known', () => {
    expect(normalizePortalPhone('12345678', null)).toBeNull()
  })

  it('refuses what is not a number at all', () => {
    expect(normalizePortalPhone('', '+47')).toBeNull()
    expect(normalizePortalPhone('00', '+47')).toBeNull()
    expect(normalizePortalPhone('+0123', '+47')).toBeNull()
  })
})

describe('portalPhoneCandidates', () => {
  it('reads a trunk 0 after the country code both ways, without it first', () => {
    expect(portalPhoneCandidates('+4901711234567', '+49')).toEqual([
      '+491711234567',
      '+4901711234567',
    ])
  })

  it('does not leave out a 0 that is part of the number', () => {
    expect(portalPhoneCandidates('+2250102030405', '+225')).toEqual(['+2250102030405'])
  })

  it('reads a country code typed into a field that already has it, last', () => {
    expect(portalPhoneCandidates('+474791234567', '+47')).toEqual(['+474791234567', '+4791234567'])
  })

  it('has one answer for any other number, and none for what is not one', () => {
    expect(portalPhoneCandidates('+4791234567', '+47')).toEqual(['+4791234567'])
    expect(portalPhoneCandidates('+4901711234567', '+47')).toEqual(['+4901711234567'])
    expect(portalPhoneCandidates('hello', '+47')).toEqual([])
  })
})

describe('getPhoneLookupVariants', () => {
  it('offers every shape the same number may be stored in', () => {
    const variants = getPhoneLookupVariants('+4712345678', '+47')
    expect(variants).toContain('+4712345678')
    expect(variants).toContain('004712345678')
    expect(variants).toContain('12345678')
    expect(variants).toContain('012345678')
  })

  it('still offers the dialled-from-abroad form without a country code', () => {
    expect(getPhoneLookupVariants('+4912345678', null)).toEqual(['+4912345678', '004912345678'])
  })
})
