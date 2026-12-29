import { expect, type Page } from '@playwright/test'

/**
 * Taking money for the job that is open on screen, through its own payments
 * panel. The panel's own behaviour is what `payments.spec.ts` checks; this is
 * for a spec that needs a paid invoice.
 */

const panelOf = (page: Page) => page.getByTestId('payments-section')

/** There is no mail or SMS in the test environment, so the offer to tell the customer is declined. */
async function declineNotification(page: Page): Promise<void> {
  const dialog = page.getByRole('dialog').filter({ hasText: /^Notify / })
  const offered = await dialog
    .waitFor({ state: 'visible', timeout: 5_000 })
    .then(() => true)
    .catch(() => false)
  if (offered) await dialog.getByRole('button', { name: 'Skip', exact: true }).click()
  await expect(dialog).toBeHidden()
}

export async function markPaid(page: Page): Promise<void> {
  await expect(async () => {
    await panelOf(page).getByRole('button', { name: 'Mark as Paid', exact: true }).click()
    await expect(page.getByText('Marked as paid', { exact: true })).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
  await declineNotification(page)
}

export async function takePayment(page: Page, amount: number): Promise<void> {
  await expect(async () => {
    await panelOf(page).getByRole('button', { name: 'Record Payment', exact: true }).click()
    await expect(page.locator('#paymentAmount')).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
  await page.locator('#paymentAmount').fill(String(amount))
  await panelOf(page).getByRole('button', { name: 'Save Payment', exact: true }).click()
  await expect(page.getByText('Payment recorded', { exact: true })).toBeVisible()
  await declineNotification(page)
}
