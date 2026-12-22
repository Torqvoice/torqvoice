import { getTranslations } from 'next-intl/server'
import {
  getCustomer,
  getCustomerInvoices,
  getCustomerQuotes,
} from '@/features/customers/Actions/customerActions'
import { getDisplaySettings } from '@/features/settings/Actions/settingsActions'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'
import { getConversation } from '@/features/sms/Actions/smsActions'
import { getTelegramConversation } from '@/features/telegram/Actions/telegramActions'
import { resolveDocumentLocale } from '@/i18n/locale-from-request'
import { getLayoutData } from '@/lib/get-layout-data'
import { getFeatures } from '@/lib/features'
import { isAiConfigured } from '@/features/integrations/Lib/ai'
import { getOrgTelegramBotUsername } from '@/lib/telegram'
import { channelEnabled } from '@/features/integrations/Lib/messaging'
import { CustomerDetailClient } from './customer-detail-client'
import { splitRequestText } from '@/features/portal/Lib/requestText'
import { PageHeader } from '@/components/page-header'
import { pageTitle } from '@/lib/page-title'
import { vehicleName } from '@/lib/vehicle-name'

export function generateMetadata() {
  return pageTitle('customerDetails')
}

export default async function CustomerDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const [result, settingsResult, layoutData, invoicesResult, quotesResult] = await Promise.all([
    getCustomer(id),
    getDisplaySettings([SETTING_KEYS.UNIT_SYSTEM]),
    getLayoutData(),
    getCustomerInvoices(id),
    getCustomerQuotes(id),
  ])

  if (!result.success || !result.data) {
    const t = await getTranslations('customers.detail')
    return (
      <>
        <PageHeader />
        <div className="flex h-[50vh] items-center justify-center">
          <p className="text-muted-foreground">{result.error || t('notFound')}</p>
        </div>
      </>
    )
  }

  // Load SMS/Telegram features and conversation if enabled
  let smsEnabled = false
  let aiEnabled = false
  let telegramBotUsername: string | null = null
  let telegramEnabled = false
  let whatsappEnabled = false
  let smsMessages: {
    id: string
    direction: string
    body: string
    status: string
    createdAt: string | Date
    fromNumber: string
    toNumber: string
  }[] = []
  let smsNextCursor: string | null = null
  let platformSmsPerDay: number | null = null
  let telegramMessages: {
    id: string
    direction: string
    body: string
    status: string
    createdAt: string | Date
    chatId: string
  }[] = []
  let telegramNextCursor: string | null = null
  let requestText: ((vehicle: Parameters<typeof vehicleName>[0]) => string) | null = null

  if (layoutData.status === 'ok') {
    const features = await getFeatures(layoutData.organizationId)
    smsEnabled = features.sms
    if (smsEnabled) {
      // Opens a text to the customer, so in the workshop's language.
      const locale = await resolveDocumentLocale(layoutData.organizationId)
      const t = await getTranslations({ locale, namespace: 'customers.serviceRequests' })
      const name = result.data.name
      requestText = (vehicle) => t('smsDefault', { name, vehicle: vehicleName(vehicle) })
    }
    // Ask AI needs a vendor connected in the catalog; a failed lookup means
    // no button, nothing more.
    aiEnabled = features.ai && (await isAiConfigured(layoutData.organizationId).catch(() => false))

    // Both switches live on the channel's integration now. The conversation
    // itself loads client-side, so only the flag is needed here to decide
    // whether the tab exists at all.
    if (features.telegram) {
      telegramEnabled = await channelEnabled(layoutData.organizationId, 'telegram')
    }
    if (features.whatsapp) {
      whatsappEnabled = await channelEnabled(layoutData.organizationId, 'whatsapp')
    }

    if (smsEnabled && result.data.phone) {
      const convResult = await getConversation(id)
      if (convResult.success && convResult.data) {
        smsMessages = convResult.data.messages
        smsNextCursor = convResult.data.nextCursor
        platformSmsPerDay = convResult.data.platformSmsPerDay
      }
    }

    if (telegramEnabled) {
      telegramBotUsername = await getOrgTelegramBotUsername(layoutData.organizationId)
      const tgResult = await getTelegramConversation(id)
      if (tgResult.success && tgResult.data) {
        telegramMessages = tgResult.data.messages
        telegramNextCursor = tgResult.data.nextCursor
      }
    }
  }

  return (
    <>
      <PageHeader />
      <div className="flex flex-1 flex-col gap-4 p-4 pt-0">
        <CustomerDetailClient
          customer={{
            ...result.data,
            // Taken apart here: the client card cannot know every language's quick choices.
            serviceRequests: result.data.serviceRequests?.map((request) => ({
              ...request,
              words: splitRequestText(request.description),
              smsText: requestText?.(request.vehicle),
            })),
          }}
          unitSystem={
            ((settingsResult.success && settingsResult.data?.[SETTING_KEYS.UNIT_SYSTEM]) ||
              'imperial') as 'metric' | 'imperial'
          }
          smsEnabled={smsEnabled}
          smsMessages={smsMessages}
          smsNextCursor={smsNextCursor}
          platformSmsPerDay={platformSmsPerDay}
          telegramEnabled={telegramEnabled}
          whatsappEnabled={whatsappEnabled}
          telegramBotUsername={telegramBotUsername}
          telegramMessages={telegramMessages}
          telegramNextCursor={telegramNextCursor}
          telegramChatId={result.data.telegramChatId ?? null}
          invoices={invoicesResult.success && invoicesResult.data ? invoicesResult.data : []}
          quotes={quotesResult.success && quotesResult.data ? quotesResult.data : []}
          canReadInvoices={invoicesResult.success}
          canReadQuotes={quotesResult.success}
          aiEnabled={aiEnabled}
        />
      </div>
    </>
  )
}
