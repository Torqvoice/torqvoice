import type { Metadata } from 'next'
import { getTranslations } from 'next-intl/server'
import { ShareAddressNotFound } from '@/components/share-link-expired'

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('share.gone')
  return { title: t('pageTitle') }
}

export default function ShareNotFound() {
  return <ShareAddressNotFound />
}
