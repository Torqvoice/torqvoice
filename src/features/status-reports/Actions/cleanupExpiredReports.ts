import 'server-only'

// Not a server action: it is called by the two cleanup routes, which check
// who is asking. As a 'use server' export anyone could call it, unsigned.

import { db } from '@/lib/db'
import { releaseFiles } from '@/lib/files/manager'

/**
 * Deletes the videos of status reports whose link has run out, to save space.
 *
 * Only the video: the report and what the customer answered stay on the job or
 * the inspection, marked as expired. The link itself is closed by its date,
 * whether this has run or not. Called by the cleanup cron API route.
 */
export async function cleanupExpiredReports() {
  const expiredReports = await db.statusReport.findMany({
    where: { expiresAt: { lt: new Date() }, videoUrl: { not: null } },
    select: { id: true, videoUrl: true, organizationId: true },
  })

  if (expiredReports.length === 0) return { videosDeleted: 0 }

  // Exactly the reports read above, so the videos let go below are theirs.
  // The file name stays, which is how the list knows there was a video.
  const result = await db.statusReport.updateMany({
    where: { id: { in: expiredReports.map((report) => report.id) } },
    data: { videoUrl: null },
  })

  // The files, per workshop, once no report points at them.
  const byOrganization = new Map<string, (string | null)[]>()
  for (const report of expiredReports) {
    const urls = byOrganization.get(report.organizationId) ?? []
    urls.push(report.videoUrl)
    byOrganization.set(report.organizationId, urls)
  }
  for (const [organizationId, urls] of byOrganization) {
    await releaseFiles(urls, { organizationId, reason: 'status report expired' })
  }

  return { videosDeleted: result.count }
}
