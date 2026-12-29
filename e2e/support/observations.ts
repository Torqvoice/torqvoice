import { expect, type Page } from '@playwright/test'
import { settle } from './hydration'

/**
 * Records an observation on the open job. The button sits in the labor toolbar,
 * and turns into a menu once the vehicle has open observations from before.
 */
export async function addObservation(page: Page, jobUrl: string, description: string) {
  await page.goto(jobUrl)
  await settle(page)
  const dialog = page.getByRole('dialog', { name: 'Add Observation' })
  const fresh = page.getByRole('menuitem', { name: 'New Observation' })
  await expect(async () => {
    if (!(await fresh.isVisible())) {
      await page.getByRole('button', { name: 'Observation', exact: true }).first().click()
    }
    await expect(dialog.or(fresh)).toBeVisible({ timeout: 2_000 })
    if (await fresh.isVisible()) await fresh.click()
    await expect(dialog).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
  await dialog.locator('#finding-description').fill(description)
  await dialog.getByRole('button', { name: 'Add Observation', exact: true }).click()
  await expect(dialog).toBeHidden({ timeout: 30_000 })
  // The menu stays open behind the dialog and covers the rest of the page.
  if (await fresh.isVisible()) await page.keyboard.press('Escape')
  await expect(fresh).toBeHidden()
}
