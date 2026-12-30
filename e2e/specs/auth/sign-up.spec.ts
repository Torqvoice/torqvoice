import { expect, type Page, test } from '@playwright/test'
import {
  deletePersonWithEmail,
  ownerOrganizationId,
  plantInvitation,
  removeInvitations,
} from '../../support/db'
import { linkIn, waitForMail } from '../../support/mail'

/**
 * How people arrive: a stranger, and a colleague who was invited into the
 * workshop that exists.
 *
 * A self-hosted install runs one workshop, so the stranger does not open a
 * second one: they are told to ask its owner for an invitation
 * (single-workshop.spec.ts holds the rest of that). The colleague's path is
 * the one that matters on such an install.
 *
 * Both start signed out. The colleague follows the link out of the invitation
 * mail itself, caught by the harness's mail sink, so the address the app
 * writes into that mail is under test as much as the sign-up page is.
 */

test.use({ storageState: { cookies: [], origins: [] } })

const stamp = Date.now()
const SHARED_PC = `e2e-shared-pc-${stamp}@example.com`
const HAS_ACCOUNT = `e2e-has-account-${stamp}@example.com`
const LATE = `e2e-late-${stamp}@example.com`

test.afterAll(async () => {
  for (const email of [SHARED_PC, HAS_ACCOUNT, LATE]) await removeInvitations(email)
  await deletePersonWithEmail(HAS_ACCOUNT)
})

async function fillSignUp(page: Page, name: string, email: string | null, password: string) {
  await page.locator('#name').fill(name)
  if (email) await page.locator('#email').fill(email)
  await page.locator('#password').fill(password)
  await page.locator('#terms').click()
  await page.getByRole('button', { name: /create account/i }).click()
}

test('a new account reaches onboarding, where the install says it has its workshop', async ({
  page,
}) => {
  await page.goto('/auth/sign-up')
  await fillSignUp(page, 'E2E Founder', `e2e-founder-${stamp}@example.com`, `E2e-pass-${stamp}`)

  await page.waitForURL(/\/onboarding/, { timeout: 30_000 })
  await expect(
    page.getByRole('heading', { name: 'This installation already has its workshop' })
  ).toBeVisible()
})

test('an invited colleague signs up straight into the workshop', async ({ page, browser }) => {
  const invitee = `e2e-colleague-${stamp}@example.com`

  // The owner sends the invitation from the team page.
  const owner = await browser.newContext({ storageState: 'e2e/.auth/owner.json' })
  const ownerPage = await owner.newPage()
  await ownerPage.goto('/settings/team')
  await ownerPage.getByRole('button', { name: 'Add', exact: true }).click()
  await ownerPage.getByText('Someone in the office').click()
  await ownerPage.locator('#member-email').fill(invitee)
  // The form will not send an invitation with no role chosen. This spec is
  // about the sign-up, so the colleague gets the one choice every workshop
  // has, whatever roles it has made.
  const dialog = ownerPage.getByRole('dialog').filter({ has: ownerPage.locator('#member-email') })
  await dialog.getByRole('combobox').click()
  await ownerPage.getByRole('option', { name: 'No role', exact: true }).click()
  await ownerPage.getByRole('button', { name: 'Invite', exact: true }).click()
  await expect(ownerPage.getByText(invitee).first()).toBeVisible()
  await owner.close()

  // The invitation is a mail with a link in it, and nothing else. An app that
  // records the invitation but posts a link nobody can follow has failed at
  // the only part the colleague ever sees.
  const invitation = await waitForMail(invitee)
  const link = linkIn(invitation, /\/auth\/sign-up\?invite=/)

  await page.goto(link)
  // The link knows who it is for: the address is there and cannot be changed
  // into one the invitation would then refuse.
  await expect(page.getByRole('heading', { name: 'Join Demo Auto Workshop' })).toBeVisible()
  await expect(page.locator('#email')).toHaveValue(invitee)
  await expect(page.locator('#email')).not.toBeEditable()
  await fillSignUp(page, 'E2E Colleague', null, `E2e-pass-${stamp}`)

  // No onboarding: they land in the workshop that invited them.
  await page.waitForURL((url) => !/^\/(auth|onboarding)/.test(url.pathname), { timeout: 30_000 })
  await expect(page.getByText('Demo Auto Workshop').first()).toBeVisible()
})

test('an invitation opened while a colleague is signed in says whose it is', async ({
  browser,
}) => {
  const token = await plantInvitation(SHARED_PC, await ownerOrganizationId())

  const shared = await browser.newContext({ storageState: 'e2e/.auth/owner.json' })
  const page = await shared.newPage()
  await page.goto(`/auth/sign-up?invite=${token}`)
  await expect(page.getByRole('heading', { name: 'Someone else is signed in' })).toBeVisible()
  await expect(page.getByText(SHARED_PC)).toBeVisible()
  await shared.close()
})

test('a person with an account signs in and comes back to the invitation', async ({ page }) => {
  const password = `E2e-pass-${stamp}`
  await page.goto('/auth/sign-up')
  await fillSignUp(page, 'E2E Has Account', HAS_ACCOUNT, password)
  await page.waitForURL(/\/onboarding/, { timeout: 30_000 })
  await page.context().clearCookies()

  const token = await plantInvitation(HAS_ACCOUNT, await ownerOrganizationId())
  await page.goto(`/auth/sign-up?invite=${token}`)
  await fillSignUp(page, 'E2E Has Account', null, password)
  await page.getByRole('link', { name: 'Sign in instead' }).click()
  await page.waitForURL(/\/auth\/sign-in/)
  await page.locator('#email').fill(HAS_ACCOUNT)
  await page.locator('#password').fill(password)
  await page.getByRole('button', { name: 'Sign In', exact: true }).click()

  await page.getByRole('button', { name: 'Join the workshop' }).click({ timeout: 30_000 })
  await page.waitForURL((url) => !/^\/(auth|onboarding)/.test(url.pathname), { timeout: 30_000 })
  await expect(page.getByText('Demo Auto Workshop').first()).toBeVisible()
})

test('an invitation that ran out asks for no details', async ({ page }) => {
  const token = await plantInvitation(LATE, await ownerOrganizationId(), { expired: true })
  await page.goto(`/auth/sign-up?invite=${token}`)
  await expect(page.getByRole('heading', { name: 'This invitation has run out' })).toBeVisible()
  await expect(page.getByText('Ask Demo Auto Workshop to send it again.')).toBeVisible()
  await expect(page.locator('#name')).toHaveCount(0)
})
