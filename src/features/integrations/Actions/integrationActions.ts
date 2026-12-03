'use server'

import {
  manifestForWorkshop,
  trimManifest,
  withoutGatedChoices,
  workshopFeatures,
} from '@/features/integrations/Lib/workshop-manifest'
import { getTranslations } from 'next-intl/server'
import { connectorName } from '@/features/integrations/Lib/display-name'
import { randomUUID } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { db } from '@/lib/db'
import { withAuth } from '@/lib/with-auth'
import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { FeatureGatedError, getFeatures, isCloudMode } from '@/lib/features'
import { demoGuard } from '@/lib/demo'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'
import {
  cloudOnlyElsewhere,
  comingSoon,
  getConnector,
  getManifest,
  listManifests,
} from '@/integrations/registry'
import { conditionMet } from '../Lib/conditions'
import { invoicesForBackfill } from '../Lib/accounting-sync'
import { clearPulledEvents } from '../Lib/calendar-sync'
import {
  INSPECTION_CAPABILITY,
  type InspectionSyncOverview,
  inspectionSyncOverview,
} from '../Lib/inspection-sync'
import {
  appUrl as configuredAppUrl,
  effectiveSettings,
  loadConnection,
  setConnectionStatus,
  storeCredentials,
  writeLog,
} from '../Lib/connections'
import { enqueueJob, runJob } from '../Lib/jobs'
import { oauthSpec, platformClient, redirectUriFor } from '../Lib/oauth'
import { describeSettingChanges } from '../Lib/setting-changes'
import { Prisma } from '@/generated/prisma/client'
import type {
  PreviewTestResult,
  ActivityBatch,
  ActivityCursor,
  ActivityItem,
  ActivityJob,
  ActivityPage,
  ConnectionStatus,
  ConnectorManifest,
  SettingOption,
} from '../Lib/types'
import type { BackupOverview } from '../Lib/backup-types'
import { BACKUP_CAPABILITY, backupOverview, canRestoreBackups } from '../Lib/backup'
import { messagingProvider, providersForChannel } from '@/integrations/messaging/catalog'
import {
  type InboundWebhook,
  completeMessagingCredentials,
  inboundWebhook,
  markChannelAdopted,
  retireOtherProviders,
} from '../Lib/messaging'
import { openCredentials } from '../Lib/vault'
import { AI_CONNECTOR_IDS, adoptLegacyAi, markAiAdopted, retireOtherAiProviders } from '../Lib/ai'
import {
  PAYMENT_CONNECTOR_IDS,
  adoptLegacyPayments,
  isOffered,
  isPaymentConnector,
  markPaymentsAdopted,
  paymentWebhook,
} from '../Lib/payments'
import { anyConnectorAllowed, connectorAllowed } from '../Lib/plan'
import { autoConnectAll, markAutoConnectOptOut } from '../Lib/auto-connect'

/**
 * The inbound URL for a messaging connection, from its sealed secret, or the
 * notification URL a payment vendor must be given. A row whose credentials
 * cannot be opened shows no URL rather than no page.
 */
function inboundFor(
  row: { connectorId: string; organizationId: string; credentials: string | null },
  appUrl: string
): InboundWebhook | null {
  if (isPaymentConnector(row.connectorId)) return paymentWebhook(row.connectorId, appUrl)
  if (!messagingProvider(row.connectorId)) return null
  try {
    return inboundWebhook(
      row.connectorId,
      row.organizationId,
      openCredentials(row.credentials),
      appUrl
    )
  } catch {
    return null
  }
}

/**
 * The keys a connection still waits for: the ones its manifest lets wait
 * until the vendor issues them, with nothing stored under them yet. A row
 * whose credentials cannot be opened waits for nothing it can be told about.
 */
function awaitingKeysFor(manifest: ConnectorManifest, sealed: string | null): string[] {
  if (manifest.auth.type === 'oauth2') return []
  const later = manifest.auth.fields.filter((f) => f.deferrable)
  if (later.length === 0) return []
  try {
    const stored = openCredentials(sealed)
    return later.filter((f) => !String(stored[f.key] ?? '').trim()).map((f) => f.key)
  } catch {
    return []
  }
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

const settingsSchema = z.record(
  z.string(),
  z.union([z.string().max(2000), z.number(), z.boolean()])
)

/** The settings the manifest declares, typed the way it declares them; the rest is dropped. */
function cleanSettings(manifest: ConnectorManifest, raw: unknown): Record<string, unknown> {
  const input = settingsSchema.parse(raw)
  const clean: Record<string, unknown> = {}
  for (const field of manifest.settings) {
    if (!(field.key in input)) continue
    const v = input[field.key]
    if (field.type === 'boolean') clean[field.key] = Boolean(v)
    else if (field.type === 'number') clean[field.key] = Number(v)
    else if (field.type === 'date') clean[field.key] = ISO_DAY.test(String(v)) ? String(v) : ''
    else clean[field.key] = String(v)
  }
  return clean
}

/**
 * The one way a connection becomes live. A workshop sends through one SMS
 * vendor, one mail vendor and so on, the way the old provider dropdown
 * worked, so going live stands the channel's other vendors down, and records
 * that the channel is decided by its connections from now on. Payment
 * vendors run side by side, so going live there only records the move.
 */
async function activateConnection(
  connectionId: string,
  organizationId: string,
  connectorId: string,
  userId: string
): Promise<void> {
  await setConnectionStatus(connectionId, 'active')
  if (AI_CONNECTOR_IDS.includes(connectorId as (typeof AI_CONNECTOR_IDS)[number])) {
    await retireOtherAiProviders(organizationId, connectorId)
    await markAiAdopted(organizationId, userId)
    return
  }
  if (isPaymentConnector(connectorId)) {
    await markPaymentsAdopted(organizationId, userId)
    return
  }
  const provider = messagingProvider(connectorId)
  if (!provider) return
  await retireOtherProviders(organizationId, connectorId)
  await markChannelAdopted(organizationId, provider.channel, userId)
}

/** Settings a connector learned on its own, folded under what the workshop saved. */
async function mergeSettings(connectionId: string, patch: Record<string, unknown>) {
  const row = await db.integrationConnection.findUnique({
    where: { id: connectionId },
    select: { settings: true },
  })
  const settings = { ...((row?.settings as Record<string, unknown>) ?? {}), ...patch }
  await db.integrationConnection.update({
    where: { id: connectionId },
    data: { settings: settings as object },
  })
}

const SETTINGS_PERMISSION = [
  { action: PermissionAction.UPDATE, subject: PermissionSubject.SETTINGS },
]
const READ_PERMISSION = [{ action: PermissionAction.READ, subject: PermissionSubject.SETTINGS }]

export interface CatalogEntry {
  manifest: ConnectorManifest
  status: ConnectionStatus | null
  externalAccountName: string | null
  lastError: string | null
  /** Whether this install can start an OAuth flow without the workshop's own app. */
  platformApp: boolean
  featured: boolean
  /** False when the plan does not include this connector; the card says PRO and connect refuses. */
  enabled: boolean
  /**
   * A connector that exists on the cloud only, listed on a self-hosted
   * install so it can be seen. Not in the registry here: no page, no connect.
   */
  cloudOnly: boolean
  /**
   * Listed on this install but not offered yet, such as a partner app the
   * vendor has still to approve. Not in the registry here: no page, no connect.
   */
  comingSoon?: boolean
}

function manifestForClient(m: ConnectorManifest): ConnectorManifest {
  // Manifests are plain data already; this documents the boundary.
  return m
}

/**
 * The plan check `saveIntegrationCredentials` makes, repeated for every
 * later action on the connection. A connection made on Pro must stop
 * syncing and sending when the plan no longer includes it.
 */
async function requireConnectorPlan(organizationId: string, connectorId: string) {
  const manifest = getManifest(connectorId)
  if (!manifest) throw new Error('Unknown integration')
  const features = await getFeatures(organizationId)
  if (!connectorAllowed(manifest, features)) {
    throw new FeatureGatedError(
      manifest.plan ?? 'integrations',
      `${manifest.name} is not included in your plan.`
    )
  }
}

export async function getIntegrationCatalog() {
  return withAuth(
    async ({ organizationId }) => {
      // AI and online payments moved into the catalog from settings pages of
      // their own. Adopting here as well as on first use means a workshop
      // that had them switched on opens this page and finds them already
      // connected.
      // A service that is on for every workshop is connected here too.
      await Promise.all([
        adoptLegacyAi(organizationId),
        adoptLegacyPayments(organizationId),
        autoConnectAll(organizationId),
      ])
      const [features, connections, countrySetting] = await Promise.all([
        getFeatures(organizationId),
        db.integrationConnection.findMany({
          where: { organizationId },
          select: { connectorId: true, status: true, externalAccountName: true, lastError: true },
        }),
        db.appSetting.findUnique({
          where: {
            organizationId_key: { organizationId, key: SETTING_KEYS.WORKSHOP_DEFAULT_COUNTRY_CODE },
          },
          select: { value: true },
        }),
      ])
      const byId = new Map(connections.map((c) => [c.connectorId, c]))
      const country = countrySetting?.value ?? null
      // Settings that belong to a feature this workshop has not switched on
      // are not in the manifests it is handed.
      const has = await workshopFeatures(organizationId)
      // Every connector is listed, whatever the plan. A free workshop sees
      // what an upgrade brings, marked as such, instead of a catalog with
      // two entries under a navigation badge that says PRO.
      const entries: CatalogEntry[] = listManifests().map((manifest) => {
        const c = byId.get(manifest.id)
        const spec = oauthSpec(manifest)
        return {
          manifest: manifestForClient(trimManifest(manifest, has)),
          enabled: connectorAllowed(manifest, features),
          status: (c?.status as ConnectionStatus | undefined) ?? null,
          externalAccountName: c?.externalAccountName ?? null,
          lastError: c?.lastError ?? null,
          platformApp: spec ? Boolean(platformClient(spec)) : true,
          featured:
            manifest.countries === 'global' ||
            (country ? manifest.countries.includes(country) : false),
          cloudOnly: false,
        }
      })
      // A self-hosted install sees the cloud's own services too, greyed out,
      // so a workshop knows they exist. Nothing behind the card can be opened.
      for (const manifest of cloudOnlyElsewhere()) {
        entries.push({
          manifest: manifestForClient(manifest),
          enabled: false,
          status: null,
          externalAccountName: null,
          lastError: null,
          platformApp: false,
          featured: false,
          cloudOnly: true,
        })
      }
      for (const manifest of comingSoon()) {
        entries.push({
          manifest: manifestForClient(manifest),
          enabled: false,
          status: null,
          externalAccountName: null,
          lastError: null,
          platformApp: false,
          featured: false,
          cloudOnly: false,
          comingSoon: true,
        })
      }
      return {
        entries,
        enabled: anyConnectorAllowed(features),
        isCloud: isCloudMode(),
      }
    },
    { requiredPermissions: READ_PERMISSION }
  )
}

export interface ConnectionView {
  manifest: ConnectorManifest
  connection: {
    id: string
    status: ConnectionStatus
    externalAccountName: string | null
    externalAccountId: string | null
    settings: Record<string, unknown>
    lastHealthAt: string | null
    lastSyncAt: string | null
    lastError: string | null
    createdAt: string
    /** Tenant-owned OAuth client id, when the workshop entered one. */
    tenantClientId: string | null
  } | null
  platformApp: boolean
  enabled: boolean
  isCloud: boolean
  webhookUrl: string | null
  /** For registries that can keep inspection dates fresh: what a pass covers. Null otherwise. */
  inspectionSync: InspectionSyncOverview | null
  /** For backup destinations: last and next runs. Null for every other connector. */
  backup: BackupOverview | null
  /**
   * Where a messaging vendor must deliver inbound messages, built from the
   * connection's own secret. Null for vendors that register it themselves
   * or have nothing inbound.
   */
  inbound: InboundWebhook | null
  /**
   * Keys the vendor issues only after the connection is live, still not
   * entered. The connection stands, the webhook answers, and nothing can be
   * sent until these are in; the page says so and asks for them.
   */
  awaitingKeys: string[]
  /**
   * The vendor connecting this one would stand down, when only one at a time
   * is allowed: the other AI provider, or the vendor already sending on this
   * messaging channel. Null when connecting takes nothing away.
   */
  supersedes: { connectorId: string; name: string } | null
  /**
   * The callback the OAuth start route will send to the vendor. Computed on
   * the server from the configured app URL, so it is the same on the server
   * render and in the browser, and it matches what the vendor sees.
   */
  redirectUri: string
}

/**
 * Vendors that would be stood down by connecting this one.
 *
 * A workshop sends through one SMS vendor and asks one AI vendor, so
 * connecting a second retires the first rather than leaving the app to guess.
 * That is worth saying before the button is pressed rather than after.
 */
function siblingIdsOf(connectorId: string): string[] {
  if (AI_CONNECTOR_IDS.includes(connectorId as (typeof AI_CONNECTOR_IDS)[number])) {
    return AI_CONNECTOR_IDS.filter((id) => id !== connectorId)
  }
  const provider = messagingProvider(connectorId)
  if (!provider) return []
  return providersForChannel(provider.channel)
    .map((p) => p.id)
    .filter((id) => id !== connectorId)
}

async function supersededVendor(
  organizationId: string,
  connectorId: string
): Promise<{ connectorId: string; name: string } | null> {
  const siblings = siblingIdsOf(connectorId)
  if (siblings.length === 0) return null
  const rows = await db.integrationConnection.findMany({
    where: { organizationId, connectorId: { in: siblings }, status: 'active' },
    orderBy: { updatedAt: 'desc' },
    select: { connectorId: true },
  })
  const ti = await getTranslations('integrations')
  for (const row of rows) {
    const manifest = getManifest(row.connectorId)
    if (manifest) return { connectorId: manifest.id, name: connectorName(ti, manifest) }
  }
  return null
}

export async function getIntegrationConnection(connectorId: string) {
  return withAuth(
    async ({ organizationId, userId, isAdmin }): Promise<ConnectionView> => {
      const manifest = getManifest(connectorId)
      if (!manifest) throw new Error('Unknown integration')
      // Opening a vendor's page directly, without passing the catalog, still
      // finds an old settings-page setup already connected.
      if (AI_CONNECTOR_IDS.includes(connectorId as (typeof AI_CONNECTOR_IDS)[number])) {
        await adoptLegacyAi(organizationId)
      }
      if (isPaymentConnector(connectorId)) await adoptLegacyPayments(organizationId)
      const [features, row, supersedes] = await Promise.all([
        getFeatures(organizationId),
        db.integrationConnection.findUnique({
          where: { organizationId_connectorId: { organizationId, connectorId } },
        }),
        supersededVendor(organizationId, connectorId),
      ])
      const spec = oauthSpec(manifest)
      let tenantClientId: string | null = null
      if (row && spec?.tenantFields) {
        const creds = openCredentials(row.credentials)
        tenantClientId = typeof creds.clientId === 'string' ? creds.clientId : null
      }
      const awaitingKeys = row ? awaitingKeysFor(manifest, row.credentials) : []
      const appUrl = (process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/$/, '')
      return {
        manifest: manifestForClient(await manifestForWorkshop(manifest, organizationId)),
        connection: row
          ? {
              id: row.id,
              status: row.status as ConnectionStatus,
              externalAccountName: row.externalAccountName,
              externalAccountId: row.externalAccountId,
              settings: effectiveSettings(
                connectorId,
                (row.settings as Record<string, unknown>) ?? {}
              ),
              lastHealthAt: row.lastHealthAt?.toISOString() ?? null,
              lastSyncAt: row.lastSyncAt?.toISOString() ?? null,
              lastError: row.lastError,
              createdAt: row.createdAt.toISOString(),
              tenantClientId,
            }
          : null,
        platformApp: spec ? Boolean(platformClient(spec)) : true,
        enabled: connectorAllowed(manifest, features),
        isCloud: isCloudMode(),
        webhookUrl:
          row && appUrl ? `${appUrl}/api/integrations/${connectorId}/${row.id}/webhook` : null,
        inbound: row ? inboundFor(row, configuredAppUrl()) : null,
        awaitingKeys,
        supersedes,
        redirectUri: redirectUriFor(configuredAppUrl(), connectorId),
        inspectionSync:
          row && manifest.capabilities.includes(INSPECTION_CAPABILITY)
            ? await inspectionSyncOverview(
                organizationId,
                (row.state as Record<string, unknown>) ?? {},
                effectiveSettings(connectorId, (row.settings as Record<string, unknown>) ?? {})
              )
            : null,
        backup:
          row && manifest.capabilities.includes(BACKUP_CAPABILITY)
            ? await backupOverview(
                {
                  id: row.id,
                  organizationId,
                  settings: effectiveSettings(
                    connectorId,
                    (row.settings as Record<string, unknown>) ?? {}
                  ),
                  state: (row.state as Record<string, unknown>) ?? {},
                },
                { canRestore: await canRestoreBackups({ userId, organizationId, isAdmin }) }
              )
            : null,
      }
    },
    { requiredPermissions: READ_PERMISSION, allowDuringRestore: true }
  )
}

const credentialsSchema = z.record(z.string(), z.string().max(4000))

/**
 * Store credentials the workshop typed in: API keys, client-credential
 * keys, or its own OAuth client id and secret ahead of the handshake.
 */
export async function saveIntegrationCredentials(
  connectorId: string,
  raw: unknown,
  rawSettings?: unknown
) {
  return withAuth(
    async ({ organizationId, userId }) => {
      demoGuard()
      const manifest = getManifest(connectorId)
      if (!manifest) throw new Error('Unknown integration')
      const features = await getFeatures(organizationId)
      // A connector that names its own plan feature keeps the gate it had as a
      // settings page; everything else needs the integrations flag.
      if (manifest.plan && !features[manifest.plan])
        throw new FeatureGatedError(manifest.plan, `${manifest.name} is not included in your plan.`)
      if (!manifest.plan && !features.integrations)
        throw new FeatureGatedError('integrations', 'Integrations are not included in your plan.')
      const input = credentialsSchema.parse(raw)
      // Settings typed on the connect page, saved before the key check runs:
      // an SMTP port needs its TLS choice and a Mailgun key needs its region
      // before either can be proved.
      const settings = rawSettings === undefined ? {} : cleanSettings(manifest, rawSettings)

      const fields =
        manifest.auth.type === 'oauth2' ? (manifest.auth.tenantFields ?? []) : manifest.auth.fields
      const existing = await db.integrationConnection.findUnique({
        where: { organizationId_connectorId: { organizationId, connectorId } },
      })
      const previous = openCredentials(existing?.credentials)
      // A live connection keeps its working keys when new ones fail their
      // check: the row is put back as it was, sealed credentials and
      // settings alike, and stays active, so a mistyped late key never takes
      // a running webhook down with it. Anything not live goes to error as
      // before, which is what the page's "Update keys" path reads.
      const live =
        existing?.status === 'active'
          ? { id: existing.id, credentials: existing.credentials, settings: existing.settings }
          : null
      const refuse = async (connectionId: string, message: string): Promise<never> => {
        if (live) {
          await db.integrationConnection.update({
            where: { id: live.id },
            data: { credentials: live.credentials, settings: (live.settings ?? {}) as object },
          })
          await writeLog(live.id, 'warn', `New keys refused, the stored ones stay: ${message}`)
        } else {
          await setConnectionStatus(connectionId, 'error', message)
        }
        throw new Error(message)
      }
      // A key that is only asked for under one provider choice is only
      // required there; the choice is in the settings typed on the same page.
      const chosen = { ...(rawSettings === undefined ? {} : settings) }
      for (const f of fields) {
        if (!f.required || !conditionMet(f.showWhen, chosen)) continue
        if (input[f.key]?.trim()) continue
        // A form that adds the keys a vendor issued late sends only those;
        // the ones already stored and left out of it stay as they are.
        if (!(f.key in input) && previous[f.key]) continue
        throw new Error(`${f.key} is required`)
      }
      const allowed = new Set(fields.map((f) => f.key))
      const clean: Record<string, string> = {}
      // An optional field sent back empty is being cleared, not left alone.
      const cleared = new Set<string>()
      for (const [k, v] of Object.entries(input)) {
        if (!allowed.has(k)) continue
        if (v.trim()) clean[k] = v.trim()
        else cleared.add(k)
      }
      for (const k of cleared) delete previous[k]
      // Nothing is live until the keys have been checked: the row keeps the
      // status it had, and a brand-new one starts pending, so a send that
      // lands in the middle of a connect neither picks up half-stored keys
      // nor mints a secret over them.
      const connection = await db.integrationConnection.upsert({
        where: { organizationId_connectorId: { organizationId, connectorId } },
        create: { organizationId, connectorId, status: 'pending', createdById: userId },
        update: {},
        select: { id: true },
      })
      // A messaging vendor also gets the secrets the workshop never types,
      // such as the one its inbound webhook URL is built from, and the
      // fingerprint that URL is later looked up by.
      const completed = completeMessagingCredentials(connectorId, { ...previous, ...clean })
      await storeCredentials(connection.id, completed.credentials)
      const patch = { ...settings, ...completed.settings }
      if (Object.keys(patch).length > 0) {
        await mergeSettings(connection.id, patch)
      }

      if (manifest.auth.type !== 'oauth2') {
        const { ctx, server } = await loadConnection(connection.id)
        const result = await server.test(ctx)
        if (!result.ok) await refuse(connection.id, result.message ?? 'Connection test failed')
        // Who the account is, when the vendor will say. Not being able to
        // ask is no reason to refuse keys that just passed their check.
        if (server.identify) {
          try {
            const who = await server.identify(ctx)
            await db.integrationConnection.update({
              where: { id: connection.id },
              data: { externalAccountId: who.id, externalAccountName: who.name },
            })
          } catch (err) {
            await writeLog(connection.id, 'warn', 'Could not identify the account', {
              error: err instanceof Error ? err.message : String(err),
            })
          }
        }
        // Remote setup, such as registering a webhook, happens before anything
        // else is stood down, so a failure here leaves the previous vendor in
        // charge rather than the workshop with no sender.
        if (server.onConnect) {
          try {
            const outcome = await server.onConnect(ctx)
            if (outcome?.settings) await mergeSettings(connection.id, outcome.settings)
          } catch (err) {
            await refuse(
              connection.id,
              err instanceof Error ? err.message : 'Connection setup failed'
            )
          }
        }
        await activateConnection(connection.id, organizationId, connectorId, userId)
      }
      revalidatePath(`/settings/integrations/${connectorId}`)
      return { id: connection.id }
    },
    {
      requiredPermissions: SETTINGS_PERMISSION,
      audit: ({ result }) => ({
        action: 'integration.connect',
        entity: 'IntegrationConnection',
        entityId: result.id,
        details: {
          key: 'integration_connect',
          params: { name: getManifest(connectorId)?.name ?? connectorId, connectorId },
        },
      }),
    }
  )
}

export async function updateIntegrationSettings(connectorId: string, raw: unknown) {
  return withAuth(
    async ({ organizationId }) => {
      await requireConnectorPlan(organizationId, connectorId)
      demoGuard()
      const manifest = getManifest(connectorId)
      if (!manifest) throw new Error('Unknown integration')
      // Only what this workshop is offered is taken: a setting or a choice
      // that belongs to a feature it has not switched on is left as stored.
      const offered = await manifestForWorkshop(manifest, organizationId)
      const clean = withoutGatedChoices(manifest, offered, cleanSettings(offered, raw))
      const row = await db.integrationConnection.findUnique({
        where: { organizationId_connectorId: { organizationId, connectorId } },
        select: { id: true, settings: true, status: true },
      })
      if (!row) throw new Error('Connect the integration first')
      const settings = { ...((row.settings as Record<string, unknown>) ?? {}), ...clean }
      await db.integrationConnection.update({
        where: { id: row.id },
        data: { settings: settings as object },
      })
      // One line per setting that really changed; a save that changed nothing logs nothing.
      const before = effectiveSettings(connectorId, (row.settings as Record<string, unknown>) ?? {})
      for (const change of describeSettingChanges(manifest, before, clean)) {
        await writeLog(row.id, 'info', `Setting changed: ${change}`)
      }
      revalidatePath(`/settings/integrations/${connectorId}`)
      return { settings }
    },
    { requiredPermissions: SETTINGS_PERMISSION }
  )
}

export async function getIntegrationRemoteOptions(connectorId: string, source: string) {
  return withAuth(
    async ({ organizationId }): Promise<SettingOption[]> => {
      await requireConnectorPlan(organizationId, connectorId)
      const row = await db.integrationConnection.findUnique({
        where: { organizationId_connectorId: { organizationId, connectorId } },
        select: { id: true, status: true, credentials: true },
      })
      if (!row || row.status === 'pending' || row.status === 'disconnected') return []
      // An OAuth sign-in that never finished, such as one the vendor refused,
      // leaves no tokens. Asking the vendor would only fail; the list stays
      // empty until the workshop connects, and the page says why.
      const manifest = getManifest(connectorId)
      if (manifest && oauthSpec(manifest)) {
        const tokens = openCredentials(row.credentials)
        if (!tokens.accessToken && !tokens.refreshToken) return []
      }
      const { ctx, server } = await loadConnection(row.id)
      const provider = server.remoteOptions?.[source]
      if (!provider) return []
      return provider(ctx)
    },
    { requiredPermissions: READ_PERMISSION }
  )
}

/**
 * A remote-select's list from keys and settings typed on the connect page,
 * before anything is saved: the buckets a storage key can see, for instance.
 * The typed values go to the vendor and nowhere else; a key that cannot list
 * gives an empty list, and the form takes a typed name instead.
 */
export async function previewIntegrationRemoteOptions(
  connectorId: string,
  source: string,
  rawCredentials: unknown,
  rawSettings: unknown
) {
  return withAuth(
    async ({ organizationId }): Promise<SettingOption[]> => {
      await requireConnectorPlan(organizationId, connectorId)
      const manifest = getManifest(connectorId)
      if (!manifest) throw new Error('Unknown integration')
      const field = manifest.settings.find(
        (f) => f.type === 'remote-select' && f.source === source && f.preview
      )
      if (!field?.preview) return []
      const credentials = credentialsSchema.parse(rawCredentials)
      const settings = cleanSettings(manifest, rawSettings)
      // Only what the field says it depends on goes to the vendor.
      const picked = {
        credentials: Object.fromEntries(
          field.preview.credentials.map((k) => [k, credentials[k] ?? ''])
        ),
        settings: Object.fromEntries(field.preview.settings.map((k) => [k, settings[k] ?? ''])),
      }
      const server = await getConnector(connectorId)
      const provider = server.previewOptions?.[source]
      if (!provider) return []
      return provider(picked)
    },
    { requiredPermissions: SETTINGS_PERMISSION }
  )
}

/**
 * A check of keys and settings typed on the connect page, before anything is
 * saved: can they reach the destination and write to it. The typed values go
 * to the vendor and nowhere else, and nothing of them is kept.
 */
export async function previewIntegrationTest(
  connectorId: string,
  rawCredentials: unknown,
  rawSettings: unknown
) {
  return withAuth(
    async ({ organizationId }): Promise<PreviewTestResult> => {
      demoGuard()
      await requireConnectorPlan(organizationId, connectorId)
      const manifest = getManifest(connectorId)
      if (!manifest?.testBeforeConnect) throw new Error('Unknown integration')
      const credentials = credentialsSchema.parse(rawCredentials)
      const settings = cleanSettings(manifest, rawSettings)
      const server = await getConnector(connectorId)
      if (!server.previewTest)
        throw new Error('This integration cannot be tested before connecting')
      return server.previewTest({ credentials, settings, organizationId })
    },
    { requiredPermissions: SETTINGS_PERMISSION }
  )
}

export async function testIntegration(connectorId: string) {
  return withAuth(
    async ({ organizationId, userId }) => {
      await requireConnectorPlan(organizationId, connectorId)
      demoGuard()
      const row = await db.integrationConnection.findUnique({
        where: { organizationId_connectorId: { organizationId, connectorId } },
        select: { id: true, status: true },
      })
      if (!row) throw new Error('Connect the integration first')
      // A vendor that was stood down or never finished connecting is not
      // brought back by a passing check; that takes a deliberate connect.
      if (row.status === 'pending' || row.status === 'disconnected') {
        throw new Error('Connect the integration first')
      }
      const { ctx, server } = await loadConnection(row.id)
      try {
        const result = await server.test(ctx)
        if (result.ok) await activateConnection(row.id, organizationId, connectorId, userId)
        else await setConnectionStatus(row.id, 'error', result.message ?? 'Test failed')
        await writeLog(
          row.id,
          result.ok ? 'info' : 'error',
          result.ok ? 'Connection test passed' : `Connection test failed: ${result.message ?? ''}`
        )
        revalidatePath(`/settings/integrations/${connectorId}`)
        return result
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Test failed'
        await setConnectionStatus(row.id, 'error', message)
        await writeLog(row.id, 'error', `Connection test failed: ${message}`)
        revalidatePath(`/settings/integrations/${connectorId}`)
        return { ok: false, message }
      }
    },
    { requiredPermissions: SETTINGS_PERMISSION }
  )
}

/** Queue one of the connector's jobs now, for example a full calendar pull. */
/**
 * Send a real message to the signed-in user through one connection. A key
 * check proves the key; a delivered email proves the from address and the
 * vendor's sending rules, which is what the old email page's test button did.
 */
export async function sendIntegrationTestMessage(connectorId: string) {
  return withAuth(
    async ({ organizationId, userId }) => {
      await requireConnectorPlan(organizationId, connectorId)
      demoGuard()
      const row = await db.integrationConnection.findUnique({
        where: { organizationId_connectorId: { organizationId, connectorId } },
        select: { id: true, status: true },
      })
      if (!row) throw new Error('Connect the integration first')
      if (row.status === 'pending' || row.status === 'disconnected') {
        throw new Error('Connect the integration first')
      }
      const user = await db.user.findUnique({ where: { id: userId }, select: { email: true } })
      if (!user?.email) throw new Error('Could not find your email address')

      const { ctx, server } = await loadConnection(row.id)
      if (!server.sendTest) throw new Error('This integration cannot send a test message')
      try {
        await server.sendTest(ctx, { email: user.email })
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Sending failed'
        await writeLog(row.id, 'error', `Test message failed: ${message}`)
        throw new Error(message)
      }
      await writeLog(row.id, 'info', `Test message sent to ${user.email}`)
      // A delivered message is the strongest check there is, so a vendor in
      // error comes back live through the same door as any other.
      await activateConnection(row.id, organizationId, connectorId, userId)
      revalidatePath(`/settings/integrations/${connectorId}`)
      return { sentTo: user.email }
    },
    { requiredPermissions: SETTINGS_PERMISSION }
  )
}

export async function runIntegrationJob(connectorId: string, kind: string) {
  return withAuth(
    async ({ organizationId }) => {
      await requireConnectorPlan(organizationId, connectorId)
      demoGuard()
      const manifest = getManifest(connectorId)
      if (!manifest) throw new Error('Unknown integration')
      const known = new Set([
        ...(manifest.schedules ?? []).map((s) => s.job),
        ...(manifest.subscriptions ?? []).map((s) => s.job),
      ])
      if (!known.has(kind)) throw new Error('Unknown job')
      const row = await db.integrationConnection.findUnique({
        where: { organizationId_connectorId: { organizationId, connectorId } },
        select: { id: true, status: true },
      })
      if (!row || row.status === 'pending' || row.status === 'disconnected')
        throw new Error('Connect the integration first')
      const id = await enqueueJob({
        connectionId: row.id,
        organizationId,
        kind,
        idempotencyKey: `manual:${kind}`,
      })
      return { jobId: id }
    },
    { requiredPermissions: SETTINGS_PERMISSION }
  )
}

/** Push every scheduled work order in the window, for a fresh connection. */
export async function backfillIntegrationCalendar(connectorId: string) {
  return withAuth(
    async ({ organizationId }) => {
      await requireConnectorPlan(organizationId, connectorId)
      demoGuard()
      const row = await db.integrationConnection.findUnique({
        where: { organizationId_connectorId: { organizationId, connectorId } },
        select: { id: true, status: true },
      })
      if (!row || row.status !== 'active') throw new Error('Connect the integration first')
      const from = new Date(Date.now() - 7 * 86_400_000)
      const records = await db.serviceRecord.findMany({
        where: { organizationId, startDateTime: { gte: from } },
        select: { id: true },
        take: 500,
      })
      // One batch id across the run, so the activity list shows it as one
      // row with counts instead of a page of identical jobs.
      const batchId = randomUUID()
      for (const r of records) {
        await enqueueJob({
          connectionId: row.id,
          organizationId,
          kind: 'calendar.push',
          payload: { entityId: r.id, event: 'backfill', batchId },
          idempotencyKey: `calendar.push:${r.id}`,
        })
      }
      await writeLog(row.id, 'info', `Queued ${records.length} work orders for push`)
      return { queued: records.length }
    },
    { requiredPermissions: SETTINGS_PERMISSION }
  )
}

/**
 * Push every issued invoice, for a fresh accounting connection. The
 * connector's start date setting, when set, bounds it; a day of slack keeps
 * the coarse query from dropping an invoice the connector's timezone-exact
 * check would keep. Jobs go in as one write: a workshop can have thousands.
 */
export async function backfillIntegrationAccounting(connectorId: string) {
  return withAuth(
    async ({ organizationId }) => {
      await requireConnectorPlan(organizationId, connectorId)
      demoGuard()
      const manifest = getManifest(connectorId)
      if (manifest?.category !== 'accounting') throw new Error('Unknown integration')
      const row = await db.integrationConnection.findUnique({
        where: { organizationId_connectorId: { organizationId, connectorId } },
        select: { id: true, status: true, settings: true },
      })
      if (!row || row.status !== 'active') throw new Error('Connect the integration first')
      const startDate = (row.settings as Record<string, unknown> | null)?.startDate
      const since =
        typeof startDate === 'string' && ISO_DAY.test(startDate)
          ? new Date(new Date(`${startDate}T00:00:00Z`).getTime() - 86_400_000)
          : null
      const ids = await invoicesForBackfill(organizationId, since)
      const batchId = randomUUID()
      if (ids.length > 0) {
        await db.integrationJob.createMany({
          data: ids.map((id) => ({
            connectionId: row.id,
            organizationId,
            kind: 'accounting.invoice',
            payload: { entityId: id, event: 'backfill', batchId },
            idempotencyKey: `accounting.invoice:${id}`,
          })),
          skipDuplicates: true,
        })
      }
      await writeLog(row.id, 'info', `Queued ${ids.length} issued invoices for push`)
      return { queued: ids.length }
    },
    { requiredPermissions: SETTINGS_PERMISSION }
  )
}

export async function disconnectIntegration(connectorId: string) {
  return withAuth(
    async ({ organizationId, userId }) => {
      demoGuard()
      const row = await db.integrationConnection.findUnique({
        where: { organizationId_connectorId: { organizationId, connectorId } },
        select: { id: true, status: true },
      })
      if (!row) throw new Error('Not connected')
      if (row.status === 'active' || row.status === 'error') {
        try {
          const { ctx, server } = await loadConnection(row.id)
          await server.onDisconnect?.(ctx)
        } catch (err) {
          console.warn('[integrations] onDisconnect failed:', err)
        }
      }
      // A messaging or payment vendor the workshop disconnects stays
      // disconnected: the rows it was set up from before the move must not
      // be adopted back on the next send or checkout.
      const provider = messagingProvider(connectorId)
      if (provider) await markChannelAdopted(organizationId, provider.channel, userId)
      if (isPaymentConnector(connectorId)) await markPaymentsAdopted(organizationId, userId)
      // A service that is on for every workshop stays off once turned off.
      await markAutoConnectOptOut(organizationId, connectorId, userId)
      // Tokens go; links and logs go with the row so nothing dangles.
      await db.integrationConnection.delete({ where: { id: row.id } })
      await clearPulledEvents(row.id)
      revalidatePath(`/settings/integrations/${connectorId}`)
      revalidatePath('/settings/integrations')
      revalidatePath('/calendar')
      return { id: row.id }
    },
    {
      requiredPermissions: SETTINGS_PERMISSION,
      audit: ({ result }) => ({
        action: 'integration.disconnect',
        entity: 'IntegrationConnection',
        entityId: result.id,
        details: {
          key: 'integration_disconnect',
          params: { name: getManifest(connectorId)?.name ?? connectorId, connectorId },
        },
      }),
    }
  )
}

const JOB_SELECT = {
  id: true,
  kind: true,
  status: true,
  attempts: true,
  error: true,
  runAfter: true,
  finishedAt: true,
  createdAt: true,
} as const

type JobRow = {
  id: string
  kind: string
  status: string
  attempts: number
  error: string | null
  runAfter: Date
  finishedAt: Date | null
  createdAt: Date
}

function toActivityJob(j: JobRow): ActivityJob {
  return {
    ...j,
    runAfter: j.runAfter.toISOString(),
    finishedAt: j.finishedAt?.toISOString() ?? null,
    createdAt: j.createdAt.toISOString(),
  }
}

/** A batch's jobs grouped as one line, single jobs as their own. */
interface JobGroup {
  groupKey: string
  batchId: string | null
  kind: string
  createdAt: Date
  queued: number
  running: number
  done: number
  failed: number
  dead: number
}

const ACTIVITY_PAGE_SIZE = 20

const activityCursorSchema = z
  .object({ at: z.string().datetime(), key: z.string().min(1).max(200) })
  .nullable()

/**
 * Twenty things that happened on a connection, newest first, where a backfill
 * counts as one thing however many jobs it queued. Each batch carries its
 * counts by status and the jobs that failed, since those are the ones with
 * a Retry button. Without a cursor it is the newest twenty and the latest log
 * lines; with one, the twenty before the line the cursor names, which is how
 * the card loads more as it is scrolled.
 */
export async function getIntegrationActivity(
  connectorId: string,
  rawBefore: ActivityCursor | null = null
) {
  return withAuth(
    async ({ organizationId }): Promise<ActivityPage> => {
      const before = activityCursorSchema.parse(rawBefore)
      const row = await db.integrationConnection.findUnique({
        where: { organizationId_connectorId: { organizationId, connectorId } },
        select: { id: true },
      })
      if (!row) return { items: [], logs: [], nextCursor: null }
      // createdAt is a timestamp without a zone that holds UTC. Casting the
      // cursor's ISO string drops its Z, so both compare as UTC wall clock.
      const older = before
        ? Prisma.sql`HAVING (min("createdAt"), coalesce(payload->>'batchId', id))
                       < (${before.at}::timestamp(3), ${before.key}::text)`
        : Prisma.empty
      const [rows, logs] = await Promise.all([
        db.$queryRaw<JobGroup[]>`
          SELECT coalesce(payload->>'batchId', id) AS "groupKey",
                 payload->>'batchId' AS "batchId",
                 kind,
                 min("createdAt") AS "createdAt",
                 count(*) FILTER (WHERE status = 'queued')::int AS queued,
                 count(*) FILTER (WHERE status = 'running')::int AS running,
                 count(*) FILTER (WHERE status = 'done')::int AS done,
                 count(*) FILTER (WHERE status = 'failed')::int AS failed,
                 count(*) FILTER (WHERE status = 'dead')::int AS dead
          FROM "public"."integration_jobs"
          WHERE "connectionId" = ${row.id}
          GROUP BY 1, 2, 3
          ${older}
          ORDER BY 4 DESC, 1 DESC
          LIMIT ${ACTIVITY_PAGE_SIZE + 1}`,
        before
          ? []
          : db.integrationLog.findMany({
              where: { connectionId: row.id },
              orderBy: { createdAt: 'desc' },
              take: 50,
              select: { id: true, level: true, message: true, details: true, createdAt: true },
            }),
      ])
      // One past the page says whether there is anything older.
      const groups = rows.slice(0, ACTIVITY_PAGE_SIZE)
      const last = groups.at(-1)
      const nextCursor =
        rows.length > ACTIVITY_PAGE_SIZE && last
          ? { at: last.createdAt.toISOString(), key: last.groupKey }
          : null
      const singleIds = groups.filter((g) => !g.batchId).map((g) => g.groupKey)
      const batchIds = groups.flatMap((g) => (g.batchId ? [g.batchId] : []))
      const [singles, failures] = await Promise.all([
        singleIds.length > 0
          ? db.integrationJob.findMany({ where: { id: { in: singleIds } }, select: JOB_SELECT })
          : [],
        batchIds.length > 0
          ? db.integrationJob.findMany({
              where: {
                connectionId: row.id,
                status: { in: ['failed', 'dead'] },
                OR: batchIds.map((batchId) => ({
                  payload: { path: ['batchId'], equals: batchId },
                })),
              },
              orderBy: { createdAt: 'desc' },
              take: 200,
              select: { ...JOB_SELECT, payload: true },
            })
          : [],
      ])
      const singleById = new Map(singles.map((j) => [j.id, j]))
      const failuresByBatch = new Map<string, ActivityJob[]>()
      for (const f of failures) {
        const batchId = (f.payload as { batchId?: unknown } | null)?.batchId
        if (typeof batchId !== 'string') continue
        const list = failuresByBatch.get(batchId) ?? []
        list.push(toActivityJob(f))
        failuresByBatch.set(batchId, list)
      }
      const items: ActivityItem[] = []
      for (const g of groups) {
        if (g.batchId) {
          const batch: ActivityBatch = {
            batchId: g.batchId,
            kind: g.kind,
            createdAt: g.createdAt.toISOString(),
            counts: {
              queued: g.queued,
              running: g.running,
              done: g.done,
              failed: g.failed,
              dead: g.dead,
            },
            failures: failuresByBatch.get(g.batchId) ?? [],
          }
          items.push({ type: 'batch', ...batch })
        } else {
          const job = singleById.get(g.groupKey)
          if (job) items.push({ type: 'job', ...toActivityJob(job) })
        }
      }
      return {
        items,
        logs: logs.map((l) => ({ ...l, createdAt: l.createdAt.toISOString() })),
        nextCursor,
      }
    },
    { requiredPermissions: READ_PERMISSION }
  )
}

export async function retryIntegrationJob(jobId: string) {
  return withAuth(
    async ({ organizationId }) => {
      const r = await db.integrationJob.updateMany({
        where: { id: jobId, organizationId, status: { in: ['dead', 'failed'] } },
        data: {
          status: 'queued',
          runAfter: new Date(),
          attempts: 0,
          error: null,
          finishedAt: null,
        },
      })
      return { retried: r.count }
    },
    { requiredPermissions: SETTINGS_PERMISSION }
  )
}

const batchIdSchema = z.string().uuid()

/** Queue every failed job of one backfill again, in a single write. */
export async function retryIntegrationBatch(connectorId: string, rawBatchId: string) {
  return withAuth(
    async ({ organizationId }) => {
      const batchId = batchIdSchema.parse(rawBatchId)
      const row = await db.integrationConnection.findUnique({
        where: { organizationId_connectorId: { organizationId, connectorId } },
        select: { id: true },
      })
      if (!row) throw new Error('Unknown integration')
      const r = await db.integrationJob.updateMany({
        where: {
          connectionId: row.id,
          organizationId,
          status: { in: ['dead', 'failed'] },
          payload: { path: ['batchId'], equals: batchId },
        },
        data: {
          status: 'queued',
          runAfter: new Date(),
          attempts: 0,
          error: null,
          finishedAt: null,
        },
      })
      return { retried: r.count }
    },
    { requiredPermissions: SETTINGS_PERMISSION }
  )
}

const SERVICE_PERMISSION = [
  { action: PermissionAction.UPDATE, subject: PermissionSubject.SERVICES },
]

/**
 * Seeing the meeting on a work order is part of seeing the work order. It
 * used to need the Settings permission, because connections are a setting,
 * while adding or removing the meeting needed only the work order's own: so a
 * member could put a video call on a job and never be shown it, and was
 * refused on every work order they opened. Nothing here is a secret: a link
 * already on the job, and the names of the services that could add one.
 */
const SERVICE_READ_PERMISSION = [
  { action: PermissionAction.READ, subject: PermissionSubject.SERVICES },
]

export interface ServiceVideoCall {
  /** The link on the work order, from whichever connection put it there. */
  link: {
    url: string
    /** Provider key for the label: zoom, google-meet, teams. */
    provider: string
    connectorId: string
    /** True when a person added it from the work order rather than a calendar rule. */
    manual: boolean
    /** True when it can be removed from the work order: the connector owns the meeting. */
    removable: boolean
  } | null
  /** Connected services a meeting can be added from, with the meeting product's label key. */
  providers: { connectorId: string; name: string; provider: string }[]
}

/**
 * Video call state for one work order: the link a connection attached, and
 * the connected services that could add one. Calendar connectors attach
 * the meeting to their event (Google Meet, Teams) and can do so on request;
 * a conferencing connector such as Zoom owns the meeting outright, which is
 * the only kind a person can remove again from the work order.
 */
export async function getServiceVideoCall(serviceRecordId: string) {
  return withAuth(
    async ({ organizationId }): Promise<ServiceVideoCall> => {
      const [links, connections] = await Promise.all([
        db.integrationLink.findMany({
          where: {
            entityType: 'ServiceRecord',
            entityId: serviceRecordId,
            connection: { organizationId, status: { in: ['active', 'error'] } },
          },
          select: { metadata: true, connection: { select: { connectorId: true } } },
        }),
        db.integrationConnection.findMany({
          where: { organizationId, status: 'active' },
          select: { connectorId: true },
        }),
      ])
      let link: ServiceVideoCall['link'] = null
      for (const l of links) {
        const meta = (l.metadata as Record<string, unknown> | null) ?? {}
        if (typeof meta.meetingUrl !== 'string') continue
        const manifest = getManifest(l.connection.connectorId)
        link = {
          url: meta.meetingUrl,
          provider: String(meta.meetingProvider ?? l.connection.connectorId),
          connectorId: l.connection.connectorId,
          manual: meta.manual === true,
          removable: manifest?.category === 'conferencing',
        }
        break
      }
      const ti = await getTranslations('integrations')
      const providers = connections
        .map((c) => getManifest(c.connectorId))
        .filter((m): m is ConnectorManifest & { meetingProvider: string } =>
          Boolean(m?.meetingProvider)
        )
        .map((m) => ({
          connectorId: m.id,
          name: connectorName(ti, m),
          provider: m.meetingProvider,
        }))
      return { link, providers }
    },
    { requiredPermissions: SERVICE_READ_PERMISSION }
  )
}

/**
 * Run a connector's sync for one work order right now, rather than within
 * the minute the cron would take, and report what it left behind. The job
 * still goes through the queue so it is logged, retried and visible on the
 * integration page like any other.
 */
async function syncServiceConference(
  organizationId: string,
  connectorId: string,
  serviceRecordId: string,
  action: 'create' | 'remove'
) {
  const manifest = getManifest(connectorId)
  if (!manifest?.meetingProvider) throw new Error('Unknown integration')
  if (action === 'remove' && manifest.category !== 'conferencing')
    throw new Error('This meeting is part of the calendar event and is removed with it')
  const job = manifest.subscriptions?.find((s) => s.event === 'service.update')?.job
  if (!job) throw new Error('This integration cannot add video calls')
  const row = await db.integrationConnection.findUnique({
    where: { organizationId_connectorId: { organizationId, connectorId } },
    select: { id: true, status: true },
  })
  if (!row || row.status !== 'active') throw new Error('Connect the integration first')
  const record = await db.serviceRecord.findFirst({
    where: { id: serviceRecordId, organizationId },
    select: { id: true, startDateTime: true },
  })
  if (!record) throw new Error('Work order not found')
  if (action === 'create' && !record.startDateTime)
    throw new Error('Set a start time on the work order first')

  const jobId = await enqueueJob({
    connectionId: row.id,
    organizationId,
    kind: job,
    payload: { entityId: serviceRecordId, event: 'manual', action },
    idempotencyKey: `${job}:${serviceRecordId}`,
  })
  if (jobId) await runJob(jobId)

  const link = await db.integrationLink.findUnique({
    where: {
      connectionId_entityType_entityId: {
        connectionId: row.id,
        entityType: 'ServiceRecord',
        entityId: serviceRecordId,
      },
    },
    select: { metadata: true },
  })
  const meta = (link?.metadata as Record<string, unknown> | null) ?? {}
  const url = typeof meta.meetingUrl === 'string' ? meta.meetingUrl : null
  if ((action === 'create') !== Boolean(url)) {
    const failed = jobId
      ? await db.integrationJob.findUnique({ where: { id: jobId }, select: { error: true } })
      : null
    throw new Error(failed?.error ?? 'The video call service did not respond')
  }
  revalidatePath(`/settings/integrations/${connectorId}`)
  return { url }
}

/** Add a video call to a work order from the work order page. */
export async function createServiceMeeting(serviceRecordId: string, connectorId: string) {
  return withAuth(
    async ({ organizationId }) => {
      demoGuard()
      return syncServiceConference(organizationId, connectorId, serviceRecordId, 'create')
    },
    { requiredPermissions: SERVICE_PERMISSION }
  )
}

/** Delete the work order's meeting at the provider and drop the link. */
export async function removeServiceMeeting(serviceRecordId: string, connectorId: string) {
  return withAuth(
    async ({ organizationId }) => {
      demoGuard()
      return syncServiceConference(organizationId, connectorId, serviceRecordId, 'remove')
    },
    { requiredPermissions: SERVICE_PERMISSION }
  )
}

/** Whether the sidebar should flag an integration problem. */
export async function hasIntegrationErrors() {
  return withAuth(async ({ organizationId }) => {
    const count = await db.integrationConnection.count({
      where: { organizationId, status: 'error' },
    })
    return count > 0
  })
}

export interface PaymentConnectionSummary {
  id: string
  name: string
  logo: string
  status: ConnectionStatus | null
  /** Connected and switched on for the invoice link. */
  offered: boolean
}

/**
 * The payment vendors as the payment settings page lists them: every one
 * the catalog offers, with whether this workshop has it connected. Online
 * payments used to be configured on that page, so it keeps showing where
 * they stand and points at the catalog for the rest. Adopts an old setup
 * first, so a workshop that had Vipps switched on sees it connected.
 */
export async function getPaymentConnections() {
  return withAuth(
    async ({ organizationId }): Promise<PaymentConnectionSummary[]> => {
      await adoptLegacyPayments(organizationId)
      const rows = await db.integrationConnection.findMany({
        where: { organizationId, connectorId: { in: [...PAYMENT_CONNECTOR_IDS] } },
        select: { connectorId: true, status: true, settings: true },
      })
      const byId = new Map(rows.map((r) => [r.connectorId, r]))
      return PAYMENT_CONNECTOR_IDS.flatMap((id) => {
        const manifest = getManifest(id)
        if (!manifest) return []
        const row = byId.get(id)
        const status = (row?.status as ConnectionStatus | undefined) ?? null
        return [
          {
            id,
            name: manifest.name,
            logo: manifest.logo,
            status,
            offered:
              status === 'active' &&
              isOffered({ settings: (row?.settings as Record<string, unknown>) ?? {} }),
          },
        ]
      })
    },
    { requiredPermissions: READ_PERMISSION }
  )
}
