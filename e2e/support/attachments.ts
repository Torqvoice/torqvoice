import { expect, type Page } from '@playwright/test'

/**
 * Putting a file on a work order, through the files card's tab that takes it.
 *
 * Shared because two specs need it for different reasons: one asks what an
 * attachment does to the printed invoice, the other needs a file that
 * genuinely belongs to one workshop before it can check another cannot fetch
 * it. Neither may depend on the other having run.
 */
export async function attach(
  page: Page,
  tab: 'Photos' | 'Documents',
  file: { name: string; mimeType: string; buffer: Buffer }
): Promise<void> {
  // The tab counts what it holds, "Documents 1" once there is one, so it is
  // found by what it starts with rather than by its whole name. The first
  // click can land before hydration, so it is repeated until the tab turns.
  const files = page.getByTestId('files-media')
  const trigger = files.getByRole('tab', { name: new RegExp(`^${tab}`) })
  await expect(async () => {
    await trigger.click()
    await expect(trigger).toHaveAttribute('aria-selected', 'true', { timeout: 2_000 })
  }).toPass({ timeout: 30_000 })

  await files.locator('input[type="file"]').setInputFiles(file)

  // Each file lands as a tile named for it. A photo is re-encoded in the
  // browser on the way up and may come back with another extension.
  const stem = file.name.replace(/\.[^.]+$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  await expect(
    files
      .getByTestId('media-tile')
      .filter({ has: page.getByLabel(new RegExp(stem)) })
      .first(),
    `${file.name} reached the job`
  ).toBeVisible({ timeout: 30_000 })
}

/** A document's tile on the files card's documents tab, under the name it was uploaded with. */
async function documentTile(page: Page, name: string) {
  const files = page.getByTestId('files-media')
  await expect(async () => {
    await files.getByRole('tab', { name: /^Documents/ }).click()
    await expect(files.getByLabel(name).first()).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
  return files.getByTestId('media-tile').filter({ has: page.getByLabel(name) })
}

/**
 * Turns the eye on a document's tile: whether the customer sees it, and so
 * whether it prints. A document starts hidden. Clicked until it turns: before
 * the page is interactive the click does nothing at all, and looks the same.
 *
 * It turns before the write lands, so the answer is read back from the server
 * rather than from the screen: asked any sooner, the PDF is built from rows
 * the click has not reached yet. The write is waited for first, because a
 * reload while it is still in flight cancels it, and on a busy machine the
 * switch then goes back.
 */
export async function setCustomerSees(page: Page, name: string, sees: boolean): Promise<void> {
  const [press, becomes] = sees
    ? ['Show to the customer', 'Hide from the customer']
    : ['Hide from the customer', 'Show to the customer']
  const toggle = (await documentTile(page, name)).getByRole('button', { name: press })
  await expect(async () => {
    await toggle.click()
    await expect(
      (await documentTile(page, name)).getByRole('button', { name: becomes })
    ).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
  await page.waitForLoadState('networkidle')
  await page.reload()
  await expect(
    (await documentTile(page, name)).getByRole('button', { name: becomes })
  ).toBeVisible()
}
