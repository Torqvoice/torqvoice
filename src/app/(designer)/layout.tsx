import { SaveShortcutListener } from '@/components/save-shortcut-listener'
import { redirect } from 'next/navigation'
import { getLayoutData } from '@/lib/get-layout-data'
import { getCachedMembership } from '@/lib/cached-session'
import { mayUseDesigner } from '@/features/invoice-designer/Lib/designerAccess'
import { DesignerNeedsRoom } from '@/features/invoice-designer/Components/DesignerNeedsRoom'
import { ServiceTypeProvider } from '@/components/service-type-context'
import { TypeKeyProvider } from '@/components/type-key-context'
import { CustomerReferenceProvider } from '@/components/customer-reference-context'
import { FleetNumberProvider } from '@/components/fleet-number-context'
import { RecordCustomFieldsProvider } from '@/components/record-custom-fields-context'
import { ConfirmProvider } from '@/components/confirm-dialog'
import { CurrencySettingsProvider } from '@/components/currency-settings-context'
import { DateSettingsProvider } from '@/components/date-settings-context'
// The faces the PDFs embed, so the canvas measures what the paper prints.
import '@/features/invoice-designer/Render/documentFonts.css'

/**
 * The designer runs full-bleed: no sidebar, no banners, nothing but the tool.
 * It sits outside the dashboard layout for that reason alone, so it repeats the
 * dashboard's guards rather than inheriting them.
 *
 * Settings rights, because what this edits is the sheet every customer of the
 * workshop receives. It is reached from the templates page, which has always
 * been behind that permission, and a full-screen tool on its own URL must not
 * be the way around it.
 */
export default async function DesignerLayout({ children }: { children: React.ReactNode }) {
  const data = await getLayoutData()

  if (data.status === 'unauthenticated') redirect('/auth/sign-in')
  if (data.status === 'no-organization') redirect('/onboarding')

  const membership = await getCachedMembership(data.userId)
  if (!mayUseDesigner(data.role, membership)) redirect('/')

  const page = (
    <ServiceTypeProvider serviceType={data.serviceType ?? 'automotive'}>
      <TypeKeyProvider enabled={data.typeKeyEnabled}>
        {/* The workshop's money and dates, which the sample sheet is written in. */}
        <DateSettingsProvider
          dateFormat={data.dateFormat}
          timeFormat={data.timeFormat}
          timezone={data.timezone}
          weekStartDay={data.weekStartDay}
        >
          <CurrencySettingsProvider
            currencyCode={data.currencyCode}
            currencyFormat={data.currencyFormat}
          >
            <ConfirmProvider>
              <SaveShortcutListener />
              <div className="relative h-screen overflow-hidden bg-[#eceef1] text-[#1a1d21]">
                {/* Unseen rather than unmounted: turning the tablet brings it
                    back with the work still in it. */}
                <div className="h-full max-lg:invisible">{children}</div>
                <DesignerNeedsRoom />
              </div>
            </ConfirmProvider>
          </CurrencySettingsProvider>
        </DateSettingsProvider>
      </TypeKeyProvider>
    </ServiceTypeProvider>
  )

  // Around the whole page rather than nested in it: every screen under this
  // layout asks whether the workshop uses the Reference / PO field.
  return (
    <CustomerReferenceProvider enabled={data.customerReferenceEnabled}>
      <FleetNumberProvider enabled={data.fleetNumberEnabled}>
        <RecordCustomFieldsProvider value={data.recordCustomFields}>
          {page}
        </RecordCustomFieldsProvider>
      </FleetNumberProvider>
    </CustomerReferenceProvider>
  )
}
