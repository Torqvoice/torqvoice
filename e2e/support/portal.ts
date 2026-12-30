import type { Browser, BrowserContext } from '@playwright/test'
import {
  customerIdOfVehicle,
  forgetWorkshopSetting,
  plantPortalSession,
  setWorkshopSetting,
} from './db'

/**
 * The customer portal, as the customer who owns a vehicle.
 *
 * Signing in goes through a link in an email, which its own specs follow. A
 * spec about what the portal shows starts signed in, from a session of its
 * own.
 */

export interface PortalVisit {
  context: BrowserContext
  /** The portal's address, without a page: `/portal/<workshop>`. */
  home: string
  close: () => Promise<void>
}

export async function signedInToPortal(
  browser: Browser,
  organizationId: string,
  vehicleId: string
): Promise<PortalVisit> {
  const before = await setWorkshopSetting(organizationId, 'portal.enabled', 'true')
  const token = await plantPortalSession(organizationId, await customerIdOfVehicle(vehicleId))
  const context = await browser.newContext({ storageState: undefined })
  const { hostname } = new URL(process.env.E2E_BASE_URL ?? 'http://127.0.0.1:3100')
  await context.addCookies([
    { name: 'customer-session', value: token, domain: hostname, path: '/portal' },
  ])
  return {
    context,
    home: `/portal/${organizationId}`,
    close: async () => {
      await context.close()
      if (before === null) await forgetWorkshopSetting(organizationId, 'portal.enabled')
      else await setWorkshopSetting(organizationId, 'portal.enabled', before)
    },
  }
}
