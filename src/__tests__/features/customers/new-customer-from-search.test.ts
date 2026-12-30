import { expect, it } from 'vitest'
import { newCustomerFromSearch } from '@/features/customers/Lib/newCustomerFromSearch'

it('starts a new customer from what was searched for', () => {
  expect(newCustomerFromSearch(' Ola Nordmann ')).toEqual({ name: 'Ola Nordmann' })
  expect(newCustomerFromSearch('+47 412 55 018')).toEqual({ phone: '+47 412 55 018' })
  // Too short to be a number to call: a name like "123" is left as one.
  expect(newCustomerFromSearch('123')).toEqual({ name: '123' })
  expect(newCustomerFromSearch('  ')).toBeUndefined()
})
