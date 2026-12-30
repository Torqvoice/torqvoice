import { type Browser, expect, type Page, test } from '@playwright/test'
import { invoicePdf } from '../../support/condition-map'
import { ownerOrganizationId } from '../../support/db'
import { settle } from '../../support/hydration'
import { takePayment } from '../../support/invoice-payments'
import { addObservation } from '../../support/observations'
import { pdfContent } from '../../support/pdf'
import { type PortalVisit, signedInToPortal } from '../../support/portal'
import { setInvoiceLock, setTax } from '../../support/settings'
import {
  addLabor,
  jobIdOf,
  newWorkOrder,
  saveWorkOrder,
  seededVehicleUrl,
  shareLink,
} from '../../support/work-order'

/**
 * An invoice follows its job until it is paid or locked.
 *
 * A link is often shared while the work is still going on. What is added to
 * the job afterwards has to be on the link and the PDF: a workshop that wrote
 * a dozen observations found only the first few on them. Once the invoice is
 * locked it stays as it is, says so, and is reopened to change anything.
 *
 * The customer may read it in four places: the link, its PDF, the portal and
 * the portal's PDF. All four have to say the same at every step.
 *
 * Serial: one job goes all the way through.
 */

test.describe.configure({ mode: 'serial' })

const stamp = Date.now()
let jobUrl = ''
let link = ''
let portal: PortalVisit

const title = `E2E follows job ${stamp}`
const seen = (name: string) => `${name} ${stamp}`
const addButton = (page: Page) =>
  page.getByRole('button', { name: 'Add Observation', exact: true }).first()

async function openJob(page: Page) {
  await page.goto(jobUrl)
  await settle(page)
}

/** What the customer gets: the link opened signed out, the portal, and the PDF each one gives. */
async function expectCustomerSees(
  browser: Browser,
  page: Page,
  { there, not = [], left }: { there: string[]; not?: string[]; left: string }
) {
  const context = await browser.newContext({ storageState: undefined })
  const customer = await context.newPage()
  await customer.goto(link)
  await settle(customer)
  // The page holds one copy for phones and one for wider screens, one of them hidden.
  for (const text of there) {
    await expect(customer.getByText(text).filter({ visible: true }).first()).toBeVisible()
  }
  for (const text of not) await expect(customer.getByText(text)).toHaveCount(0)
  const linkPdf = await customer.request.get(
    `/api/public${new URL(link).pathname.replace(/\/$/, '')}/pdf`
  )
  expect(linkPdf.status()).toBe(200)

  const jobId = jobIdOf(jobUrl)
  const signedIn = await portal.context.newPage()
  await signedIn.goto(`${portal.home}/invoices/${jobId}`)
  await settle(signedIn)
  await expect(signedIn.getByRole('region', { name: 'Left to pay' })).toContainText(left)
  const sheet = signedIn.getByRole('region', { name: 'The full invoice' })
  for (const text of there) {
    await expect(sheet.getByText(text).filter({ visible: true }).first()).toBeVisible()
  }
  for (const text of not) await expect(sheet.getByText(text)).toHaveCount(0)
  const portalPdf = await signedIn.request.get(`${portal.home}/invoices/${jobId}/pdf`)
  expect(portalPdf.status()).toBe(200)
  await signedIn.close()

  for (const [from, pdf] of [
    ['the workshop', await invoicePdf(page, jobId)],
    ['the link', await pdfContent(await linkPdf.body())],
    ['the portal', await pdfContent(await portalPdf.body())],
  ] as const) {
    for (const text of there) expect(pdf.flat, `the PDF from ${from}`).toContain(text)
    for (const text of not) expect(pdf.flat, `the PDF from ${from}`).not.toContain(text)
  }
  await context.close()
}

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage({ storageState: 'e2e/.auth/owner.json' })
  await setTax(page, { enabled: false })
  await setInvoiceLock(page, { enabled: true, trigger: 'paid' })
  const vehicleUrl = await seededVehicleUrl(page)
  portal = await signedInToPortal(
    browser,
    await ownerOrganizationId(),
    vehicleUrl.split('/').pop() ?? ''
  )
  jobUrl = await newWorkOrder(page, vehicleUrl, title)
  await addLabor(page, { description: 'Replace brake pads', hours: 2, rate: 150 })
  await saveWorkOrder(page)
  await page.close()
})

test.afterAll(async ({ browser }) => {
  await portal?.close()
  const page = await browser.newPage({ storageState: 'e2e/.auth/owner.json' })
  await setInvoiceLock(page, { enabled: false, trigger: 'paid' })
  await setTax(page, { enabled: true, rate: 25, inclusive: false, label: '' })
  await page.close()
})

test('the portal has no invoice while the job is under way', async () => {
  const customer = await portal.context.newPage()
  await customer.goto(`${portal.home}/invoices`)
  await settle(customer)
  await expect(customer.getByText(title)).toHaveCount(0)

  await customer.goto(`${portal.home}/invoices/${jobIdOf(jobUrl)}`)
  await expect(customer.getByText('We could not find that page')).toBeVisible()
  const pdf = await customer.request.get(`${portal.home}/invoices/${jobIdOf(jobUrl)}/pdf`)
  expect(pdf.status()).toBe(404)
  await customer.close()
})

test('observations added after the link was shared are on the link and the PDF', async ({
  page,
  browser,
}) => {
  await addObservation(page, jobUrl, seen('Worn pads'))
  link = await shareLink(page)

  await addObservation(page, jobUrl, seen('Oil leak'))
  await expectCustomerSees(browser, page, {
    there: [seen('Worn pads'), seen('Oil leak')],
    left: '$300.00',
  })
})

test('a part payment does not stop it', async ({ page, browser }) => {
  await openJob(page)
  await takePayment(page, 100)
  await addObservation(page, jobUrl, seen('Cracked belt'))
  await expectCustomerSees(browser, page, {
    there: [seen('Worn pads'), seen('Oil leak'), seen('Cracked belt')],
    left: '$200.00',
  })
})

test('paid in full it is locked, says so, and takes nothing more', async ({ page, browser }) => {
  await openJob(page)
  await takePayment(page, 200)
  await openJob(page)

  await expect(
    page.getByText('This invoice is locked because it has been paid', { exact: true })
  ).toBeVisible()
  await expect(page.getByText('To add or change anything, reopen it first.')).toBeVisible()
  await expect(addButton(page)).toBeDisabled()
  await expectCustomerSees(browser, page, {
    there: [seen('Worn pads'), seen('Oil leak'), seen('Cracked belt')],
    left: '$0.00',
  })
})

test('reopened it takes changes again, and keeps them when locked again', async ({
  page,
  browser,
}) => {
  await openJob(page)
  const ask = page.getByRole('alertdialog', { name: 'Reopen this document?' })
  await expect(async () => {
    await page.getByRole('button', { name: 'Reopen to edit', exact: true }).click()
    await expect(ask).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
  await ask.getByRole('button', { name: 'Reopen to edit', exact: true }).click()
  await expect(page.getByText('This document is open for editing again')).toBeVisible()

  await addObservation(page, jobUrl, seen('Loose mount'))
  const all = [seen('Worn pads'), seen('Oil leak'), seen('Cracked belt'), seen('Loose mount')]
  await expectCustomerSees(browser, page, { there: all, left: '$0.00' })

  await page.getByRole('button', { name: 'Lock again', exact: true }).click()
  await expect(addButton(page)).toBeDisabled()
  await expectCustomerSees(browser, page, { there: all, left: '$0.00' })
})
