import { expect, type Locator, type Page, test } from '@playwright/test'
import {
  paymentsFor,
  restoreTaxSettings,
  storedServiceRecord,
  type TaxSettingsState,
  taxSettingsState,
} from '../../support/db'
import { setTax } from '../../support/settings'
import {
  addPart,
  jobIdOf,
  newWorkOrder,
  saveWorkOrder,
  seededVehicleUrl,
  totalsRow,
} from '../../support/work-order'

/**
 * "Accept less": a customer invoiced 1800 pays 1700 and the workshop takes
 * it. The invoice is brought down to 1700 by a discount, so the tax on it is
 * charged on what was paid, and the job is then paid in full.
 *
 * Once with the tax added on top and once with it in the prices, at 25%, the
 * case the feature was asked for: 80 net off with 340 tax on top, or 100 off
 * the gross with 340 tax inside it. Either way the invoice says 1700. The
 * tax settings are put back at the end.
 */

test.describe.configure({ mode: 'serial' })

const stamp = Date.now()

function paymentsPanel(page: Page): Locator {
  return page.getByTestId('payments-section')
}

/** The customer is offered a message when money is recorded; declined here. */
async function declineNotification(page: Page): Promise<void> {
  const dialog = page.getByRole('dialog').filter({ hasText: /^Notify / })
  const offered = await dialog
    .waitFor({ state: 'visible', timeout: 5_000 })
    .then(() => true)
    .catch(() => false)
  if (offered) await dialog.getByRole('button', { name: 'Skip', exact: true }).click()
  await expect(dialog).toBeHidden()
}

/** A job of one part that comes to 1800 under the workshop's tax setting. */
async function an1800Job(page: Page, title: string, unitPrice: number): Promise<string> {
  const url = await newWorkOrder(page, vehicleUrl, title)
  await addPart(page, { name: `E2E gearbox ${stamp}`, quantity: 1, unitPrice })
  await saveWorkOrder(page)
  await expect(totalsRow(page, 'Total')).toContainText('$1,800.00')
  return url
}

/** Presses the quiet link and settles the job for `amount`. */
async function acceptLess(page: Page, amount: number): Promise<void> {
  const panel = paymentsPanel(page)
  const field = page.getByLabel('Amount accepted')
  await expect(field).toBeHidden()
  await expect(async () => {
    await panel.getByRole('button', { name: 'Accept less', exact: true }).click()
    await expect(field).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
  await field.fill(String(amount))
  await panel.getByRole('button', { name: /^Accept \$/ }).click()
  await expect(page.getByText(/^Invoice settled at /)).toBeVisible()
  await declineNotification(page)
}

let vehicleUrl = ''
let taxBefore: TaxSettingsState | null = null

test.beforeAll(async ({ browser }) => {
  taxBefore = await taxSettingsState()
  const page = await browser.newPage({ storageState: 'e2e/.auth/owner.json' })
  vehicleUrl = await seededVehicleUrl(page)
  await page.close()
})

test.afterAll(async () => {
  if (taxBefore) await restoreTaxSettings(taxBefore)
})

test('tax added on top: 1700 accepted on 1800 is 80 off net and 340 tax', async ({ page }) => {
  await setTax(page, { enabled: true, rate: 25, inclusive: false, label: '' })
  // 1440 net and 360 tax: 1800.
  const url = await an1800Job(page, `E2E accept less exclusive ${stamp}`, 1440)

  await acceptLess(page, 1700)

  await expect(totalsRow(page, 'Discount')).toContainText('-$80.00')
  await expect(totalsRow(page, 'Tax')).toContainText('$340.00')
  await expect(totalsRow(page, 'Total')).toContainText('$1,700.00')
  await expect(page.getByTestId('payment-status')).toHaveText('Paid')
  await expect(paymentsPanel(page).getByTestId('payments-settled')).toHaveText('Paid in full')

  const id = jobIdOf(url)
  expect(await storedServiceRecord(id)).toMatchObject({
    discountType: 'fixed',
    discountAmount: 80,
    taxAmount: 340,
    totalAmount: 1700,
  })
  expect((await paymentsFor(id)).map((p) => p.amount)).toEqual([1700])

  // A reload reads it all back from the server, and saving again keeps it.
  await page.reload()
  await expect(totalsRow(page, 'Total')).toContainText('$1,700.00')
})

test('tax in the prices: 1700 accepted after 500 paid is 100 off and 340 tax inside', async ({
  page,
}) => {
  await setTax(page, { enabled: true, rate: 25, inclusive: true, label: '' })
  const url = await an1800Job(page, `E2E accept less inclusive ${stamp}`, 1800)

  // Part of it came in first.
  const panel = paymentsPanel(page)
  await expect(async () => {
    await panel.getByRole('button', { name: 'Record Payment', exact: true }).click()
    await expect(page.locator('#paymentAmount')).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
  await page.locator('#paymentAmount').fill('500')
  await panel.getByRole('button', { name: 'Save Payment', exact: true }).click()
  await expect(page.getByText('Payment recorded', { exact: true })).toBeVisible()
  await declineNotification(page)

  await acceptLess(page, 1700)

  // 100 comes off the gross; the card shows figures before tax, so 80 of it.
  await expect(totalsRow(page, 'Discount')).toContainText('-$80.00')
  await expect(totalsRow(page, 'Tax')).toContainText('$340.00')
  await expect(totalsRow(page, 'Total')).toContainText('$1,700.00')
  await expect(page.getByTestId('payment-status')).toHaveText('Paid')

  const id = jobIdOf(url)
  expect(await storedServiceRecord(id)).toMatchObject({
    discountAmount: 100,
    taxAmount: 340,
    totalAmount: 1700,
    taxInclusive: true,
  })
  // What was still owed of the 1700, and nothing more.
  expect((await paymentsFor(id)).map((p) => p.amount)).toEqual([500, 1200])
})
