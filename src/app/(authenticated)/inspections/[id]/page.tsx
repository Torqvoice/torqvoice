import {
  getCommonDefectNotes,
  getInspection,
  getInspectionTechnicians,
} from '@/features/inspections/Actions/inspectionActions'
import { getDisplaySettings } from '@/features/settings/Actions/settingsActions'
import { getStatusReportsForInspection } from '@/features/status-reports/Actions/getStatusReportsForService'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'
import {
  InspectionPageClient,
  type InspectionData,
} from '@/features/inspections/Components/InspectionPageClient'
import { parseVehicleCategories } from '@/features/inspections/Lib/vehicleCategories'
import { PageHeader } from '@/components/page-header'
import { getAuthContext } from '@/lib/get-auth-context'
import {
  loadVehicleConditionMarks,
  markTypeCatalogue,
} from '@/features/condition-map/Lib/loadMarks.server'
import { getLocale } from 'next-intl/server'
import { canEmailCustomers } from '@/features/email/Lib/emailAllowance'
import { getFeatures } from '@/lib/features'
import { redirect } from 'next/navigation'
import { pageTitle } from '@/lib/page-title'

export function generateMetadata() {
  return pageTitle('inspectionDetails')
}

export default async function InspectionDetailPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params

  const [result, authContext] = await Promise.all([getInspection(id), getAuthContext()])

  if (!result.success || !result.data) {
    redirect('/inspections')
  }

  const hasConditionMap = result.data.items.some((item) => item.inputType === 'condition_map')
  const [features, defectHistory, technicians, settings, statusReports, conditionMarks, markTypes] =
    await Promise.all([
      authContext?.organizationId ? getFeatures(authContext.organizationId) : null,
      getCommonDefectNotes(id),
      getInspectionTechnicians(),
      getDisplaySettings([
        SETTING_KEYS.WORKSHOP_ADDRESS,
        SETTING_KEYS.INSPECTION_VEHICLE_CATEGORIES,
      ]),
      getStatusReportsForInspection(id),
      hasConditionMap && authContext?.organizationId
        ? loadVehicleConditionMarks(authContext.organizationId, result.data.vehicleId)
        : [],
      hasConditionMap && authContext?.organizationId
        ? markTypeCatalogue(authContext.organizationId, await getLocale())
        : [],
    ])
  const emailEnabled = authContext?.organizationId
    ? await canEmailCustomers(authContext.organizationId)
    : false

  return (
    <>
      <PageHeader />
      <div className="flex flex-1 flex-col gap-4 p-4 pt-0">
        <InspectionPageClient
          inspection={result.data as InspectionData}
          organizationId={authContext?.organizationId ?? ''}
          smsEnabled={features?.sms ?? false}
          emailEnabled={emailEnabled}
          telegramEnabled={features?.telegram ?? false}
          statusReports={
            statusReports.success && statusReports.data
              ? statusReports.data.map((report) => ({
                  ...report,
                  createdAt: report.createdAt.toISOString(),
                  expiresAt: report.expiresAt?.toISOString() ?? null,
                  feedbackAt: report.feedbackAt?.toISOString() ?? null,
                  sentAt: report.sentAt?.toISOString() ?? null,
                }))
              : []
          }
          defectHistory={defectHistory.success ? defectHistory.data : {}}
          technicians={technicians.success ? technicians.data : []}
          conditionMarks={conditionMarks}
          markTypes={markTypes}
          vehicleCategories={parseVehicleCategories(
            settings.success
              ? settings.data?.[SETTING_KEYS.INSPECTION_VEHICLE_CATEGORIES]
              : undefined
          )}
          workshopAddress={
            (settings.success && settings.data?.[SETTING_KEYS.WORKSHOP_ADDRESS]) || ''
          }
        />
      </div>
    </>
  )
}
