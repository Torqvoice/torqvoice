'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Loader2, CheckCircle, User, Calendar, Wrench, CarFront } from 'lucide-react'
import { submitStatusReportFeedback } from '@/features/status-reports/Actions/submitFeedback'
import { vehicleName } from '@/lib/vehicle-name'

interface StatusReportViewProps {
  report: {
    id: string
    title: string | null
    message: string | null
    videoUrl: string | null
    videoFileName: string | null
    status: string
    /** The day it was made, already written on the workshop's clock by the server. */
    createdDay: string
    customerFeedback: string | null
    feedbackAt: string | null
  }
  vehicle: { make: string; model: string; year: number; licensePlate: string | null } | null
  serviceTitle: string
  /** What the report is about: a job, or an inspection. */
  subject: 'service' | 'inspection'
  technicianName: string | null
  workshopName: string
  workshopPhone: string
  primaryColor: string
  token: string
  showBranding: boolean
  /** The line saying when this link closes. Page chrome, never part of the sheet. */
  expiryNote?: React.ReactNode
}

export function StatusReportView({
  report,
  vehicle,
  serviceTitle,
  subject,
  technicianName,
  workshopName,
  workshopPhone,
  primaryColor,
  token,
  showBranding,
  expiryNote,
}: StatusReportViewProps) {
  const t = useTranslations('statusReport.view')
  const [feedback, setFeedback] = useState('')
  const [submitting, setSubmitting] = useState(false)
  // What the customer wrote, now or on an earlier visit.
  const [sentText, setSentText] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const router = useRouter()
  const answered = sentText ?? report.customerFeedback

  const vehicleLabel = vehicle ? `${vehicleName(vehicle)}` : null

  async function handleSubmitFeedback() {
    if (!feedback.trim() || submitting) return
    setSubmitting(true)
    setFailed(false)
    try {
      await submitStatusReportFeedback({ token, feedback: feedback.trim() })
      setSentText(feedback.trim())
    } catch {
      // What they wrote stays in the box. The page is read again as well: if
      // they answered from another tab, or the link closed, it shows that.
      setFailed(true)
      router.refresh()
    }
    setSubmitting(false)
  }

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Header */}
      <div style={{ backgroundColor: primaryColor }} className="text-white">
        <div className="mx-auto max-w-2xl px-4 py-6">
          <h1 className="text-xl font-bold">{workshopName}</h1>
          {workshopPhone && (
            <a
              href={`tel:${workshopPhone.replace(/\s+/g, '')}`}
              className="mt-1 inline-block text-sm text-white/80 underline-offset-2 hover:underline"
            >
              {workshopPhone}
            </a>
          )}
        </div>
      </div>

      <div className="mx-auto max-w-2xl px-4 py-6 space-y-6">
        {/* Vehicle & Service Info */}
        <Card>
          <CardContent className="space-y-3 pt-6">
            <div className="flex items-start gap-3">
              <Wrench className="mt-0.5 h-5 w-5 text-gray-400 shrink-0" />
              <div>
                <p className="text-sm text-gray-500">
                  {subject === 'inspection' ? t('inspectionTitle') : t('serviceTitle')}
                </p>
                <p className="font-medium">{serviceTitle}</p>
              </div>
            </div>
            {vehicle && (
              <div className="flex items-start gap-3">
                <CarFront className="mt-0.5 h-5 w-5 text-gray-400 shrink-0" />
                <div>
                  <p className="text-sm text-gray-500">{t('vehicleLabel')}</p>
                  <p className="font-medium">{vehicleLabel}</p>
                  {vehicle.licensePlate && (
                    <p className="text-sm text-gray-500">
                      {t('plate', { plate: vehicle.licensePlate })}
                    </p>
                  )}
                </div>
              </div>
            )}
            {report.title && (
              <div className="pt-2 border-t">
                <p className="font-semibold text-lg">{report.title}</p>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Video */}
        {report.videoUrl && (
          <Card>
            <CardContent className="pt-6">
              <div className="aspect-video w-full overflow-hidden rounded-lg bg-black">
                <video className="h-full w-full" controls preload="metadata" playsInline>
                  <source src={report.videoUrl} />
                  {t('videoUnsupported')}
                </video>
              </div>
              {report.videoFileName && (
                <p className="mt-2 text-xs text-gray-400">{report.videoFileName}</p>
              )}
            </CardContent>
          </Card>
        )}

        {/* Message */}
        {report.message && (
          <Card>
            <CardContent className="pt-6">
              <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-2">
                {t('messageFromTechnician')}
              </h2>
              <p className="text-gray-700 whitespace-pre-wrap leading-relaxed">{report.message}</p>
            </CardContent>
          </Card>
        )}

        {/* Technician & date info */}
        <div className="flex items-center gap-4 text-sm text-gray-500">
          {technicianName && (
            <span className="flex items-center gap-1.5">
              <User className="h-4 w-4" /> {technicianName}
            </span>
          )}
          <span className="flex items-center gap-1.5">
            <Calendar className="h-4 w-4" /> {report.createdDay}
          </span>
        </div>

        {/* Feedback */}
        <Card>
          <CardContent className="pt-6">
            <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">
              {t('feedback')}
            </h2>
            {answered ? (
              <div className="flex items-start gap-3 rounded-lg bg-green-50 p-4">
                <CheckCircle className="h-5 w-5 text-green-600 mt-0.5 shrink-0" />
                <div className="min-w-0">
                  <p className="font-medium text-green-800">{t('feedbackSubmitted')}</p>
                  <p className="mt-1 text-sm break-words whitespace-pre-wrap text-green-900">
                    {answered}
                  </p>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <Textarea
                  aria-label={t('feedback')}
                  maxLength={2000}
                  placeholder={t('feedbackPlaceholder')}
                  value={feedback}
                  onChange={(e) => setFeedback(e.target.value)}
                  rows={4}
                />
                {failed && (
                  <p role="alert" className="text-sm font-medium text-red-700">
                    {t('feedbackError')}
                  </p>
                )}
                <Button
                  onClick={handleSubmitFeedback}
                  disabled={submitting || !feedback.trim()}
                  style={{ backgroundColor: primaryColor }}
                  className="text-white hover:opacity-90"
                >
                  {submitting && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
                  {submitting ? t('submitting') : t('submitFeedback')}
                </Button>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Footer */}
        {showBranding && (
          <p className="text-center text-xs text-gray-400 py-4">{t('poweredBy')} Torqvoice</p>
        )}
        {expiryNote}
      </div>
    </div>
  )
}
