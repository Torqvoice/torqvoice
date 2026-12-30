import { getTranslations } from 'next-intl/server'
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { getBookingPage } from '@/features/inspection-reminders/Actions/bookingActions'
import { EXAMPLE_TOKEN } from '@/features/inspection-reminders/Lib/links'
import { BookingClient } from './booking-client'
import { PlainScreen } from './plain-screen'

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('portal.booking')
  return { title: t('title'), robots: { index: false, follow: false } }
}
export const dynamic = 'force-dynamic'

export default async function BookingPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  // The link in a test message, tapped by whoever at the workshop sent it.
  if (token === EXAMPLE_TOKEN) {
    const t = await getTranslations('portal.booking')
    return <PlainScreen title={t('exampleTitle')} body={t('exampleBody')} />
  }
  const page = await getBookingPage(token).catch(() => null)
  if (!page) notFound()
  return <BookingClient token={token} initial={page} />
}
