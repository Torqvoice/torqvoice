import { redirect } from 'next/navigation'
import { notifyTexts } from '@/features/sms/Lib/notifyTexts.server'
import { listWorkOrderStatuses } from '@/features/work-order-statuses/Actions/workOrderStatusActions'
import { WorkOrderStatusSettings } from '@/features/work-order-statuses/Components/WorkOrderStatusSettings'
import { getLayoutData } from '@/lib/get-layout-data'
import { settingsPageTitle } from '@/lib/page-title'

export function generateMetadata() {
  return settingsPageTitle('workOrderStatuses')
}

export default async function WorkOrderStatusSettingsPage() {
  const data = await getLayoutData()

  if (data.status === 'unauthenticated') redirect('/auth/sign-in')
  if (data.status === 'no-organization') redirect('/onboarding')

  const [result, { customStatusMessage }] = await Promise.all([
    listWorkOrderStatuses(),
    notifyTexts(data.organizationId),
  ])
  return (
    <WorkOrderStatusSettings
      statuses={result.success && result.data ? result.data : []}
      defaultMessage={customStatusMessage}
    />
  )
}
