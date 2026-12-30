import { expect, type Locator, type Page, test } from '@playwright/test'
import {
  forgetWorkshopSetting,
  ownerOrganizationId,
  restoreTaxSettings,
  setWorkshopSetting,
  storedServiceRecord,
  type TaxSettingsState,
  taxSettingsState,
  workshopSetting,
} from '../../support/db'
import { settle } from '../../support/hydration'
import { addPartFromInventory, setPartQuantityField } from '../../support/inventory'
import { pdfContent } from '../../support/pdf'
import {
  deletePreset,
  giveBarcode,
  lineCosts,
  openPartForm,
  partForm,
  plantPresetWithPart,
  savePartForm,
  stockCost,
  stockPartIdNamed,
  taxTag,
  typeCost,
} from '../../support/purchase-tax'
import { newQuote, quotePdfUrl, quoteShareLink, saveQuote } from '../../support/quote'
import {
  archiveInventoryPart,
  chooseExistingOrder,
  openConvertDialog,
  type PlantedVehicle,
  plantInventoryPart,
  plantVehicle,
} from '../../support/quote-conversion'
import { setTax } from '../../support/settings'
import {
  jobIdOf,
  newWorkOrder,
  partRowOf,
  partRows,
  saveWorkOrder,
  shareLink,
  totalsRow,
} from '../../support/work-order'

/**
 * The purchase tax on a stocked part is added once, when it is typed.
 *
 * A workshop that cannot reclaim the tax on what it buys types the net price
 * off the supplier's invoice and the cost holds both: 40.00 at 7% is stocked
 * at 42.80. From there the part travels, onto a job by five routes, onto a
 * quote, from the quote onto a job, and every one of those screens has a cost
 * box that also knows how to add the tax. Added a second time anywhere it
 * would be 45.80, a figure nobody would question on a busy day.
 *
 * The invoice's own sales tax is another tax, on the price the customer pays.
 * Nothing the customer opens may show the cost or the tax inside it.
 */

test.describe.configure({ mode: 'serial' })

const stamp = Date.now()
const PART = `E2E Taxed Filter ${stamp}`
const BARCODE = `73${stamp}`

const RATE_KEY = 'parts.purchaseTaxPercent'
const MULTIPLIER_KEY = 'inventory.markupMultiplier'
const SETTINGS = [
  RATE_KEY,
  MULTIPLIER_KEY,
  // Either of these would price the stocked part from its cost again.
  'parts.defaultMarkupPercent',
  'parts.markupAppliesToInventory',
  'parts.markupTiers',
]

/** 40.00 net and 7%, sold at one and a half times what it cost. */
const STOCKED = { unitCost: 42.8, costTaxPercent: 7, sellPrice: 64.2 }
const LINE = { unitCost: 42.8, costTaxPercent: 7, unitPrice: 64.2 }

let organizationId = ''
let before: { key: string; value: string | null }[] = []
let taxBefore: TaxSettingsState
let vehicle: PlantedVehicle
let vehicleUrl = ''
let partId = ''
let presetId = ''
let jobUrl = ''
let quoteUrl = ''
const planted: string[] = []

test.beforeAll(async () => {
  organizationId = await ownerOrganizationId()
  taxBefore = await taxSettingsState()
  before = []
  for (const key of SETTINGS) {
    before.push({ key, value: await workshopSetting(organizationId, key) })
    await forgetWorkshopSetting(organizationId, key)
  }
  await setWorkshopSetting(organizationId, RATE_KEY, '7')
  await setWorkshopSetting(organizationId, MULTIPLIER_KEY, '1.5')
  vehicle = await plantVehicle(`Taxed${stamp}`)
  vehicleUrl = `/vehicles/${vehicle.id}`
})

test.afterAll(async () => {
  for (const { key, value } of before) {
    if (value === null) await forgetWorkshopSetting(organizationId, key)
    else await setWorkshopSetting(organizationId, key, value)
  }
  if (taxBefore) await restoreTaxSettings(taxBefore)
  if (presetId) await deletePreset(presetId)
  for (const id of planted) await archiveInventoryPart(id)
})

/** Opens the "Add New Part" form from the list. */
async function openNewPartForm(page: Page): Promise<Locator> {
  await page.goto('/inventory')
  await settle(page)
  const form = partForm(page)
  await expect(async () => {
    await page.getByRole('button', { name: 'Add Part', exact: true }).first().click()
    await expect(form).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
  return form
}

async function addStockedPart(page: Page, name: string): Promise<string> {
  const form = await openNewPartForm(page)
  await form.locator('#name').fill(name)
  await typeCost(form.locator('#unitCost'), '40')
  await savePartForm(form)
  await expect.poll(() => stockPartIdNamed(name).catch(() => null)).not.toBeNull()
  const id = await stockPartIdNamed(name)
  planted.push(id)
  return id
}

/** Clicks into a cost box and out again, which swaps net for gross and back. */
async function passThrough(cost: Locator) {
  await cost.focus()
  await expect(cost).toHaveValue('40')
  await cost.blur()
  await expect(cost).toHaveValue('42.8')
}

const jobCostBoxes = (page: Page) => page.getByPlaceholder('Cost', { exact: true })

/** A quote's number boxes carry no names: quantity, cost, markup, price. */
function quoteCostBox(name: Locator): Locator {
  return name
    .locator('xpath=ancestor::div[.//input[@type="number"]][1]')
    .locator('input[type="number"]')
    .nth(1)
}

async function pickSuggestion(page: Page, name: Locator) {
  // Typed, not filled: the list opens on a change to what is in the field.
  await name.pressSequentially(PART.slice(0, -1), { delay: 5 })
  const offered = page.getByRole('button', { name: new RegExp(PART) })
  await offered.dispatchEvent('mousedown')
  await expect(name).toHaveValue(PART)
}

async function applyPreset(page: Page, rows: Locator) {
  const count = await rows.count()
  await page.getByRole('button', { name: 'From Presets', exact: true }).first().click()
  const picker = page.getByRole('dialog', { name: 'Select Labor Package' })
  await picker.getByPlaceholder('Search packages...').fill(`Preset ${stamp}`)
  await picker
    .getByRole('button', { name: new RegExp(`Preset ${stamp}`) })
    .first()
    .click()
  await expect(rows).toHaveCount(count + 1)
}

test.describe('the stocked part', () => {
  test('is saved with the tax added to the net price once', async ({ page }) => {
    const form = await openNewPartForm(page)
    await form.locator('#name').fill(PART)
    const cost = form.locator('#unitCost')
    await typeCost(cost, '40')
    await expect(form.locator('#sellPrice')).toHaveValue('64.2')
    await passThrough(cost)
    await expect(taxTag(form)).toHaveText('+7%')
    await savePartForm(form)

    await expect.poll(() => stockPartIdNamed(PART).catch(() => null)).not.toBeNull()
    partId = await stockPartIdNamed(PART)
    planted.push(partId)
    expect(await stockCost(partId)).toEqual(STOCKED)
  })

  test('stays there however often it is opened and saved', async ({ page }) => {
    for (const round of [1, 2, 3]) {
      const form = await openPartForm(page, partId)
      const cost = form.locator('#unitCost')
      await expect(cost).toHaveValue('42.8')
      // Once left alone, then clicked through, then with something else changed.
      if (round > 1) await passThrough(cost)
      if (round > 2) await form.locator('#location').fill('Shelf 4')
      await savePartForm(form)
      expect(await stockCost(partId), `after save ${round}`).toEqual(STOCKED)
    }
  })

  test('takes a new net price, with the tax added once', async ({ page }) => {
    const form = await openPartForm(page, partId)
    await typeCost(form.locator('#unitCost'), '50')
    await savePartForm(form)
    expect(await stockCost(partId)).toMatchObject({ unitCost: 53.5, costTaxPercent: 7 })

    const again = await openPartForm(page, partId)
    await typeCost(again.locator('#unitCost'), '40')
    await again.locator('#sellPrice').fill('64.2')
    await savePartForm(again)
    expect(await stockCost(partId)).toEqual(STOCKED)
  })

  test('can be bought without the tax', async ({ page }) => {
    const name = `E2E Used Alternator ${stamp}`
    const form = await openNewPartForm(page)
    await form.locator('#name').fill(name)
    await typeCost(form.locator('#unitCost'), '40')
    await taxTag(form).click()
    await page.getByRole('button', { name: '0% (no tax)', exact: true }).click()
    await page.keyboard.press('Escape')
    await expect(form.locator('#unitCost')).toHaveValue('40')
    await savePartForm(form)

    await expect.poll(() => stockPartIdNamed(name).catch(() => null)).not.toBeNull()
    const id = await stockPartIdNamed(name)
    planted.push(id)
    expect(await stockCost(id)).toEqual({ unitCost: 40, costTaxPercent: 0, sellPrice: 60 })

    // Its own rate, so the workshop's is not put back on the next save.
    await savePartForm(await openPartForm(page, id))
    expect(await stockCost(id)).toEqual({ unitCost: 40, costTaxPercent: 0, sellPrice: 60 })
  })
})

test.describe('a part stocked before the tax was kept', () => {
  const answers = [
    { answer: null, cost: 28, rate: null },
    { answer: 'Yes, 7% is included', cost: 28, rate: 7 },
    { answer: 'No, add 7% to the cost', cost: 29.96, rate: 7 },
    { answer: '0% (no tax)', cost: 28, rate: 0 },
  ]
  for (const { answer, cost, rate } of answers) {
    test(
      answer ? `answered "${answer}"` : 'is left as it was until somebody says',
      async ({ page }) => {
        const id = await plantInventoryPart({
          name: `E2E Old Stock ${stamp} ${answer ?? 'unasked'}`,
          quantity: 5,
          unitCost: 28,
          sellPrice: 45,
        })
        planted.push(id)

        const form = await openPartForm(page, id)
        await expect(taxTag(form)).toHaveText('Tax?')
        if (answer) {
          await taxTag(form).click()
          await page.getByRole('button', { name: answer, exact: true }).click()
          await expect(taxTag(form)).toHaveText(rate ? `+${rate}%` : '0%')
          await page.keyboard.press('Escape')
        }
        await savePartForm(form)
        const settled = { unitCost: cost, costTaxPercent: rate, sellPrice: 45 }
        expect(await stockCost(id)).toEqual(settled)

        await savePartForm(await openPartForm(page, id))
        expect(await stockCost(id), 'and again on the next save').toEqual(settled)
      }
    )
  }
})

test.describe('on a work order', () => {
  test('costs the same from the picker, a suggestion, a scan and a preset', async ({ page }) => {
    await giveBarcode(partId, BARCODE)
    presetId = await plantPresetWithPart(`Preset ${stamp}`, {
      id: partId,
      name: PART,
      unitPrice: STOCKED.sellPrice,
    })

    jobUrl = await newWorkOrder(page, vehicleUrl, `E2E taxed job ${stamp}`)
    const rows = partRows(page)

    await addPartFromInventory(page, PART, 1)

    await page.getByRole('button', { name: 'Add Part' }).first().click()
    await expect(rows).toHaveCount(2)
    await pickSuggestion(page, rows.first())

    await applyPreset(page, rows)

    // A scanner is a keyboard that types very fast and presses Enter.
    await page.getByTestId('service-title').first().click()
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.type(BARCODE)
    await page.keyboard.press('Enter')
    await expect(rows).toHaveCount(4)

    for (const box of await jobCostBoxes(page).all()) await expect(box).toHaveValue('42.8')
    await saveWorkOrder(page)

    const lines = await lineCosts('job', jobIdOf(jobUrl))
    expect(lines).toHaveLength(4)
    for (const line of lines) expect(line).toMatchObject({ ...LINE, inventoryPartId: partId })
  })

  test('stays the same however often the job is saved', async ({ page }) => {
    for (const round of [1, 2, 3]) {
      await page.goto(jobUrl)
      await settle(page)
      const boxes = jobCostBoxes(page)
      await expect(boxes).toHaveCount(4)
      for (const box of await boxes.all()) await passThrough(box)
      // Something has to change for there to be anything to save.
      await setPartQuantityField(page, round + 1)
      await saveWorkOrder(page)
      for (const line of await lineCosts('job', jobIdOf(jobUrl))) {
        expect(line, `after save ${round}`).toMatchObject(LINE)
      }
    }
  })

  test('a line given another rate leaves the stocked part alone', async ({ page }) => {
    await page.goto(jobUrl)
    await settle(page)
    const row = partRowOf(partRows(page).first())
    await taxTag(row).click()
    await page.getByRole('button', { name: '0% (no tax)', exact: true }).click()
    await page.keyboard.press('Escape')
    await saveWorkOrder(page)

    const lines = await lineCosts('job', jobIdOf(jobUrl))
    expect(lines.filter((line) => line.costTaxPercent === 0)).toMatchObject([{ unitCost: 40 }])
    const untouched = lines.filter((line) => line.costTaxPercent !== 0)
    expect(untouched).toHaveLength(3)
    for (const line of untouched) expect(line).toMatchObject(LINE)
    expect(await stockCost(partId)).toEqual(STOCKED)
  })
})

test.describe('on a quote', () => {
  test('costs the same from the picker, a suggestion and a preset', async ({ page }) => {
    quoteUrl = await newQuote(page, `E2E taxed quote ${stamp}`, vehicle.model)
    await settle(page)
    const rows = page.getByPlaceholder('Name *')

    await page.getByRole('button', { name: 'From stock', exact: true }).click()
    const picker = page.getByRole('dialog', { name: 'Select Part from Inventory' })
    await picker.getByPlaceholder('Search inventory...').fill(PART)
    await picker
      .getByRole('button', { name: new RegExp(PART) })
      .first()
      .click()
    await expect(rows).toHaveCount(1)

    await page.getByRole('button', { name: 'Add Part', exact: true }).first().click()
    await expect(rows).toHaveCount(2)
    await pickSuggestion(page, rows.last())

    await applyPreset(page, rows)
    await saveQuote(page)

    const id = jobIdOf(quoteUrl)
    expect(await lineCosts('quote', id)).toHaveLength(3)
    for (const line of await lineCosts('quote', id)) {
      expect(line).toMatchObject({ ...LINE, inventoryPartId: partId })
    }

    // Saved again after a click through every cost box.
    await page.reload()
    await settle(page)
    for (const name of await rows.all()) await passThrough(quoteCostBox(name))
    await page.locator('#title').fill(`E2E taxed quote ${stamp} again`)
    await saveQuote(page)
    for (const line of await lineCosts('quote', id)) expect(line).toMatchObject(LINE)
  })

  test('is not shown to the customer', async ({ page }) => {
    await page.goto(quoteUrl)
    await settle(page)
    await expectNoCost(page, await quoteShareLink(page), quotePdfUrl)
  })

  test('comes over to a new job as it was quoted', async ({ page }) => {
    await page.goto(quoteUrl)
    const dialog = await openConvertDialog(page)
    await dialog.getByRole('button', { name: 'Convert', exact: true }).click()
    await page.waitForURL(/\/service\/[^/]+$/, { timeout: 30_000 })

    const lines = await lineCosts('job', jobIdOf(page.url()))
    expect(lines).toHaveLength(3)
    for (const line of lines) expect(line).toMatchObject({ ...LINE, inventoryPartId: partId })

    await settle(page)
    for (const box of await jobCostBoxes(page).all()) await passThrough(box)
  })

  test('comes over to a job that is already open', async ({ page }) => {
    const title = `E2E open job ${stamp}`
    const openJob = await newWorkOrder(page, vehicleUrl, title)
    await addPartFromInventory(page, PART, 1)
    await saveWorkOrder(page)
    const number = await page.getByLabel('Invoice Number').inputValue()

    const url = await newQuote(page, `E2E second quote ${stamp}`, vehicle.model)
    await settle(page)
    await page.getByRole('button', { name: 'Add Part', exact: true }).first().click()
    await pickSuggestion(page, page.getByPlaceholder('Name *').last())
    await saveQuote(page)

    await page.goto(url)
    const dialog = await openConvertDialog(page)
    const confirm = await chooseExistingOrder(page, dialog, `${number} · ${title}`)
    await expect(confirm).toBeEnabled({ timeout: 15_000 })
    await confirm.click()
    await page.waitForURL(/\/service\/[^/]+$/, { timeout: 30_000 })
    expect(jobIdOf(page.url())).toBe(jobIdOf(openJob))

    const lines = await lineCosts('job', jobIdOf(openJob))
    expect(lines).toHaveLength(2)
    for (const line of lines) expect(line).toMatchObject({ ...LINE, inventoryPartId: partId })
  })
})

/** Neither the page nor the PDF names the cost, the net price or the tax in it. */
async function expectNoCost(page: Page, share: string, pdfUrl: (share: string) => string) {
  await page.goto(share)
  // The sheet is measured in a hidden copy first, so the one on show is asked for.
  await expect(page.getByText('$64.20').filter({ visible: true }).first()).toBeVisible()
  const shown = await page.locator('body').innerText()
  // The source too: a figure sent along but not drawn has still been sent. The
  // words are in there regardless, with the rest of the app's translations.
  const source = await page.content()
  expect(source).not.toMatch(/\b42\.80?\b/)
  expect(source).not.toMatch(/(costTaxPercent|unitCost)[\\"]+:\s*-?\d/)

  const pdf = await page.request.get(pdfUrl(share))
  expect(pdf.ok()).toBe(true)
  const printed = (await pdfContent(await pdf.body())).flat
  expect(printed).toContain('$64.20')
  for (const text of [shown, printed]) {
    expect(text).not.toMatch(/\b42\.80?\b/)
    expect(text).not.toMatch(/purchase tax/i)
  }
}

function invoicePdfUrl(share: string): string {
  const [orgId, token] = new URL(share).pathname.split('/').slice(-2)
  return `/api/public/share/invoice/${orgId}/${token}/pdf`
}

test.describe('the invoice’s own sales tax', () => {
  const setups = [
    { inclusive: false, tax: 16.05, total: 80.25, printed: '$80.25' },
    { inclusive: true, tax: 12.84, total: 64.2, printed: '$64.20' },
  ]
  for (const { inclusive, tax, total, printed } of setups) {
    test(`is worked out from the sell price, ${inclusive ? 'inside it' : 'on top'}`, async ({
      page,
    }) => {
      await setTax(page, { enabled: true, rate: 25, inclusive })
      const url = await newWorkOrder(page, vehicleUrl, `E2E sales tax ${inclusive} ${stamp}`)
      await addPartFromInventory(page, PART, 1)
      await saveWorkOrder(page)
      await expect(totalsRow(page, 'Total')).toContainText(printed)

      const stored = await storedServiceRecord(jobIdOf(url))
      expect(stored.taxAmount).toBeCloseTo(tax, 2)
      expect(stored.totalAmount).toBeCloseTo(total, 2)
      expect(await lineCosts('job', jobIdOf(url))).toMatchObject([LINE])

      await expectNoCost(page, await shareLink(page), invoicePdfUrl)
    })
  }
})

test.describe('when the workshop’s rate changes', () => {
  for (const rate of ['10', null]) {
    test(
      rate ? `to ${rate}%, what is stocked keeps its own` : 'to none, so does it',
      async ({ page }) => {
        if (rate) await setWorkshopSetting(organizationId, RATE_KEY, rate)
        else await forgetWorkshopSetting(organizationId, RATE_KEY)

        const form = await openPartForm(page, partId)
        await expect(taxTag(form)).toHaveText('+7%')
        await passThrough(form.locator('#unitCost'))
        await savePartForm(form)
        expect(await stockCost(partId)).toEqual(STOCKED)

        await newWorkOrder(page, vehicleUrl, `E2E rate ${rate} ${stamp}`)
        await addPartFromInventory(page, PART, 2)
        await passThrough(jobCostBoxes(page).first())
        await saveWorkOrder(page)
        expect(await lineCosts('job', jobIdOf(page.url()))).toMatchObject([LINE])
      }
    )
  }

  test('a workshop without one types a cost and gets that cost', async ({ page }) => {
    await forgetWorkshopSetting(organizationId, RATE_KEY)
    const id = await addStockedPart(page, `E2E Untaxed ${stamp}`)
    expect(await stockCost(id)).toEqual({ unitCost: 40, costTaxPercent: null, sellPrice: 60 })
    const form = await openPartForm(page, id)
    await expect(taxTag(form)).toHaveCount(0)
  })
})
