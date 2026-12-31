/**
 * The menu of saved texts, while writing to a customer.
 *
 * A text with the workshop's name in it, as "Ready for Pickup" often has, was
 * left out of the menu. The name is known here, so it is filled in.
 */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'

vi.mock('@/features/sms/Actions/smsActions', () => ({
  getSmsTemplates: async () => ({
    success: true,
    data: {
      templates: {
        ready: 'Your car is ready. {company_name}',
        invoice: 'Your invoice: {share_link}',
      },
      companyName: 'Bergen Auto',
      currentUser: 'Kari',
    },
  }),
}))

import { SmsTemplateMenu } from '@/features/sms/Components/SmsTemplateMenu'

it('offers texts that need only the names of the workshop and the writer', async () => {
  const onPick = vi.fn()
  render(<SmsTemplateMenu onPick={onPick} />)
  await userEvent.click(await screen.findByRole('button', { name: 'Templates' }))
  const items = await screen.findAllByRole('menuitem')
  expect(items.map((item) => item.textContent)).toEqual(['Your car is ready. Bergen Auto'])
  await userEvent.click(items[0])
  expect(onPick).toHaveBeenCalledWith('Your car is ready. Bergen Auto')
})
