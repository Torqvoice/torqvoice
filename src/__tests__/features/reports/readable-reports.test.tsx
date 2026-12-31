import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { DateSettingsProvider } from '@/components/date-settings-context'
import { useReadableReports } from '@/features/reports/Lib/useReadableReports'
import type { JobAnalyticsReport, ServiceReport } from '@/features/reports/Schema/reportTypes'
import enService from '../../../../messages/en/service.json'
import nbService from '../../../../messages/nb/service.json'

// The shared setup answers in English whatever the language; this is about the language.
vi.unmock('next-intl')

const service: ServiceReport = {
  totalServices: 3,
  byStatus: [
    { status: 'in-progress', count: 2 },
    { status: 'completed', count: 1 },
  ],
  byType: [{ type: 'maintenance', count: 3 }],
}

const jobAnalytics: JobAnalyticsReport = {
  avgJobValue: 0,
  totalJobs: 3,
  topServiceTypes: [],
  dayOfWeek: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map(
    (day, count) => ({ day, count })
  ),
  monthlyTrend: [{ month: '2026-12', count: 3, revenue: 0 }],
}

function Report() {
  const { serviceData, jobAnalyticsData } = useReadableReports({
    revenue: null,
    tax: null,
    service,
    jobAnalytics,
    vehicle: null,
  })
  return (
    <>
      <p>{serviceData?.byStatus.map((row) => row.status).join(', ')}</p>
      <p>{serviceData?.byType.map((row) => row.type).join(', ')}</p>
      <p>{jobAnalyticsData?.dayOfWeek.map((row) => `${row.day} ${row.count}`).join(', ')}</p>
      <p>{jobAnalyticsData?.monthlyTrend.map((row) => row.monthName).join(', ')}</p>
    </>
  )
}

const show = (locale: string, messages: object, weekStartDay: number) =>
  render(
    <NextIntlClientProvider locale={locale} messages={{ service: messages }}>
      <DateSettingsProvider
        dateFormat="DD.MM.YYYY"
        timeFormat="24h"
        timezone="Asia/Tokyo"
        weekStartDay={weekStartDay}
      >
        <Report />
      </DateSettingsProvider>
    </NextIntlClientProvider>
  )

describe('the words on the reports', () => {
  it('names statuses and job types as the work order does', () => {
    show('en', enService, 1)
    expect(screen.getByText('In Progress, Completed')).toBeInTheDocument()
    expect(screen.getByText('Maintenance')).toBeInTheDocument()
  })

  it('starts the week on the day the workshop has set, counts still on their day', () => {
    show('en', enService, 1)
    expect(
      screen.getByText(
        'Monday 1, Tuesday 2, Wednesday 3, Thursday 4, Friday 5, Saturday 6, Sunday 0'
      )
    ).toBeInTheDocument()
  })

  it("says them in the reader's language", () => {
    show('nb', nbService, 0)
    expect(screen.getByText(/^søndag 0, mandag 1/)).toBeInTheDocument()
    expect(screen.queryByText(/in-progress|maintenance/)).not.toBeInTheDocument()
  })

  it('names the month in the language of the reader', () => {
    show('en', enService, 1)
    expect(screen.getByText('Dec 2026')).toBeInTheDocument()
    show('nb', nbService, 1)
    expect(screen.getByText('des. 2026')).toBeInTheDocument()
  })
})
