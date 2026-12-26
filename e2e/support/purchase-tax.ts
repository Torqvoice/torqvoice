import { expect, type Locator, type Page } from '@playwright/test'
import { Client } from 'pg'
import { ownerOrganizationId, userIdFor } from './db'
import { settle } from './hydration'

/**
 * What a part cost, and the purchase tax in it, wherever the figure is kept.
 *
 * The tax is typed once, on the stocked part, and from then on it is inside
 * the cost. So every place that copies a part has to copy both columns as they
 * are, and these read them back as they are stored.
 */

async function withDb<T>(fn: (db: Client) => Promise<T>): Promise<T> {
  const url = process.env.E2E_DATABASE_URL
  if (!url) throw new Error('E2E_DATABASE_URL is not set. See e2e/README.md.')
  const db = new Client({ connectionString: url })
  await db.connect()
  try {
    return await fn(db)
  } finally {
    await db.end()
  }
}

export interface StoredCost {
  unitCost: number
  /** The purchase tax in the cost, or null when nobody has said. */
  costTaxPercent: number | null
}

/** The stocked part: its cost, the tax in it, and what it sells for. */
export async function stockCost(partId: string): Promise<StoredCost & { sellPrice: number }> {
  return withDb(async (db) => {
    const result = await db.query<StoredCost & { sellPrice: number }>(
      `select "unitCost", "costTaxPercent", "sellPrice" from inventory_parts where id = $1`,
      [partId]
    )
    const row = result.rows[0]
    if (!row) throw new Error(`no inventory part ${partId}`)
    return row
  })
}

export async function stockPartIdNamed(name: string): Promise<string> {
  const organizationId = await ownerOrganizationId()
  return withDb(async (db) => {
    const result = await db.query<{ id: string }>(
      `select id from inventory_parts where "organizationId" = $1 and name = $2`,
      [organizationId, name]
    )
    if (result.rows.length !== 1) {
      throw new Error(`${result.rows.length} inventory parts named ${name}, expected one`)
    }
    return result.rows[0].id
  })
}

export interface StoredLine extends StoredCost {
  unitPrice: number
  total: number
  inventoryPartId: string | null
}

/** The part lines a job or a quote holds, in no order a person would see. */
export async function lineCosts(kind: 'job' | 'quote', documentId: string): Promise<StoredLine[]> {
  const [table, owner] =
    kind === 'job' ? ['service_parts', 'serviceRecordId'] : ['quote_parts', 'quoteId']
  return withDb(async (db) => {
    const result = await db.query<StoredLine>(
      `select "unitCost", "costTaxPercent", "unitPrice", total, "inventoryPartId"
         from ${table} where "${owner}" = $1 order by id`,
      [documentId]
    )
    return result.rows
  })
}

/** Gives a stocked part the barcode a scanner reads off its box. */
export async function giveBarcode(partId: string, barcode: string): Promise<void> {
  await withDb((db) =>
    db.query(`update inventory_parts set barcode = $2 where id = $1`, [partId, barcode])
  )
}

/** A labour preset that brings one stocked part with it, at a price of its own. */
export async function plantPresetWithPart(
  name: string,
  part: { id: string; name: string; unitPrice: number }
): Promise<string> {
  const organizationId = await ownerOrganizationId()
  const userId = await userIdFor('demo@torqvoice.com')
  return withDb(async (db) => {
    const preset = await db.query<{ id: string }>(
      `insert into labor_presets (id, name, "userId", "organizationId", "updatedAt")
       values (md5(random()::text || clock_timestamp()::text), $1, $2, $3, now())
       returning id`,
      [name, userId, organizationId]
    )
    const id = preset.rows[0].id
    await db.query(
      `insert into labor_preset_items (id, description, hours, rate, "presetId")
       values (md5(random()::text || clock_timestamp()::text), $1, 1, 100, $2)`,
      [`${name} labour`, id]
    )
    await db.query(
      `insert into labor_preset_parts (id, name, quantity, "unitPrice", "inventoryPartId", "presetId")
       values (md5(random()::text || clock_timestamp()::text), $1, 1, $2, $3, $4)`,
      [part.name, part.unitPrice, part.id, id]
    )
    return id
  })
}

export async function deletePreset(id: string): Promise<void> {
  await withDb((db) => db.query(`delete from labor_presets where id = $1`, [id]))
}

/** The part form, whichever way it was opened. */
export function partForm(page: Page): Locator {
  return page.getByRole('dialog').filter({ has: page.locator('#unitCost') })
}

/** Opens the stocked part's own page and its form. */
export async function openPartForm(page: Page, partId: string): Promise<Locator> {
  await page.goto(`/inventory/${partId}`)
  await settle(page)
  const form = partForm(page)
  await expect(async () => {
    await page.getByRole('button', { name: 'Edit', exact: true }).first().click()
    await expect(form).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
  return form
}

/** Saves the open part form and waits for it to close. */
export async function savePartForm(form: Locator): Promise<void> {
  await form.locator('button[type="submit"]').click()
  await expect(form).toBeHidden({ timeout: 15_000 })
}

/**
 * Types a figure over the one in the box, key by key. The box shows the net
 * price once it has focus and selects it a frame later; `fill` is faster than
 * that frame, which no person is, and lands beside the old figure.
 */
export async function typeCost(cost: Locator, net: string): Promise<void> {
  await cost.click()
  await cost.page().waitForTimeout(100)
  await cost.page().keyboard.type(net)
  await expect(cost).toHaveValue(net)
}

/** The tag on a Cost box: the rate in the cost, or the question about it. */
export function taxTag(scope: Page | Locator): Locator {
  return scope.getByRole('button', { name: 'Net price and purchase tax' })
}
