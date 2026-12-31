/**
 * @vitest-environment node
 *
 * Which searches are looked up as a plate or a phone number with the spaces,
 * dots and dashes left out, and what the lookup hands to the lists. That the
 * SQL finds the rows is count-sort.db.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/db', () => ({ db: { $queryRaw: vi.fn() } }))

import { db } from '@/lib/db'
import {
  customersByPhone,
  everyWord,
  phoneKey,
  plateKey,
  vehiclesByPlate,
} from '@/lib/plate-phone-search.server'

const query = vi.mocked(db.$queryRaw)

beforeEach(() => {
  query.mockReset()
  query.mockResolvedValue([])
})

describe('what could be a plate', () => {
  it.each([
    ['HU 12345', 'HU12345'],
    ['hu-12345', 'HU12345'],
    ['1-ABC-234', '1ABC234'],
    ['ав 1234 вс', 'АВ1234ВС'],
  ])('%s', (typed, key) => expect(plateKey(typed)).toBe(key))

  it.each(['volvo', 'Kari Hansen', '12', '50%', 'a_1', 'ola1@example.com', ''])('not %j', (typed) =>
    expect(plateKey(typed)).toBeNull())
})

describe('what could be a phone number', () => {
  it.each([
    ['+47 900 11 221', '4790011221'],
    ['(555) 807-5566', '5558075566'],
    ['900.11.221', '90011221'],
  ])('%s', (typed, key) => expect(phoneKey(typed)).toBe(key))

  it.each(['+47', '900', 'HU 12345', 'kari', ''])('not %j', (typed) =>
    expect(phoneKey(typed)).toBeNull())
})

describe('the lookup', () => {
  it('asks the database nothing for a name, a make or an empty box', async () => {
    for (const search of [undefined, '', '  ', 'volvo', 'Kari Hansen']) {
      expect(await vehiclesByPlate('org-1', search)).toEqual({ whole: [], byWord: {} })
      expect(await customersByPhone('org-1', search)).toEqual({ whole: [], byWord: {} })
    }
    expect(query).not.toHaveBeenCalled()
  })

  it('asks once, for this workshop, and sorts the answers by word', async () => {
    query.mockResolvedValue([
      { id: 'v-1', key: 'HU12345' },
      { id: 'v-2', key: 'XX2012' },
    ])
    expect(await vehiclesByPlate('org-1', 'volvo 2012 hu-12345')).toEqual({
      whole: [],
      byWord: { '2012': ['v-2'], 'hu-12345': ['v-1'] },
    })
    expect(query).toHaveBeenCalledTimes(1)
    expect(query.mock.calls[0]).toContain('org-1')
    expect(query.mock.calls[0]).toContainEqual(['%2012%', '%HU12345%'])
  })

  it('reads everything typed as one plate as well', async () => {
    query.mockResolvedValue([{ id: 'v-1', key: 'HU12345' }])
    const hits = await vehiclesByPlate('org-1', 'HU 12 345')
    expect(hits.whole).toEqual(['v-1'])
  })
})

describe('every word', () => {
  const match = (word: string) => [{ name: word }]

  it('has to match, unless everything typed is one plate or number', () => {
    const each = { AND: [{ OR: [{ name: 'a' }] }, { OR: [{ name: 'b' }] }] }
    expect(everyWord(['a', 'b'], match)).toEqual(each)
    expect(everyWord(['a', 'b'], match, [{ name: 'ab' }])).toEqual({ OR: [each, { name: 'ab' }] })
  })
})
