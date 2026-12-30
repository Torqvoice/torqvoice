import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { titleFrom } from '@/lib/page-title'

export function generateMetadata(): Promise<Metadata> {
  return titleFrom('share.gone', 'pageTitle')
}

/** Any other address under /share: a link that lost its end on the way. */
export default function MissingSharePage() {
  notFound()
}
