import { getTranslations } from 'next-intl/server'
import { PlainScreen } from './plain-screen'

/**
 * A booking link that was cut off or mistyped. The app's own page offered the
 * customer a way "back to the dashboard" of a workshop they do not work in.
 */
export default async function BookingNotFound() {
  const t = await getTranslations('portal.booking')
  return <PlainScreen title={t('invalidTitle')} body={t('invalidBody')} />
}
