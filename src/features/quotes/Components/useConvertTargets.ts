'use client'

import { useEffect, useState } from 'react'
import {
  getQuoteConversionConflicts,
  getWorkOrdersForQuoteConversion,
} from '@/features/quotes/Actions/quoteActions'
import type {
  ConversionConflict,
  ConversionResolutions,
} from '@/features/quotes/Lib/conversionConflicts'

/** An open work order the quote could be added to. */
export interface ConvertTarget {
  id: string
  title: string
  invoiceNumber: string | null
}

/**
 * The choice a conversion makes about its work order: a new one, or one the
 * vehicle already has open, and what that one keeps where the two disagree.
 * The same wherever a quote is converted from.
 */
export function useConvertTargets({
  quoteId,
  open,
  vehicleId,
}: {
  quoteId: string
  open: boolean
  /** The saved vehicle picked, empty while there is none. */
  vehicleId: string
}) {
  // A new job is the default; adding to one the vehicle already has open is
  // the second choice, offered only when there is such a job.
  const [convertMode, setConvertMode] = useState<'new' | 'existing'>('new')
  const [convertTargets, setConvertTargets] = useState<ConvertTarget[]>([])
  const [convertTargetId, setConvertTargetId] = useState('')
  const [loadingConvertTargets, setLoadingConvertTargets] = useState(false)
  // Where the quote and the chosen job disagree, and what the user said the
  // job keeps. Adding waits until every conflict has an answer.
  const [convertConflicts, setConvertConflicts] = useState<ConversionConflict[]>([])
  const [convertResolutions, setConvertResolutions] = useState<ConversionResolutions>({})
  const [loadingConvertConflicts, setLoadingConvertConflicts] = useState(false)

  // The open jobs follow the vehicle picked in the dialog, read each time it
  // opens so a job finished in the meantime is not offered.
  useEffect(() => {
    if (!open || !vehicleId) {
      setConvertTargets([])
      setConvertTargetId('')
      setConvertMode('new')
      return
    }
    let cancelled = false
    setLoadingConvertTargets(true)
    getWorkOrdersForQuoteConversion(vehicleId).then((result) => {
      if (cancelled) return
      const targets = result.success && result.data ? result.data : []
      setConvertTargets(targets)
      setConvertTargetId(targets[0]?.id ?? '')
      if (targets.length === 0) setConvertMode('new')
      setLoadingConvertTargets(false)
    })
    return () => {
      cancelled = true
    }
  }, [open, vehicleId])

  // The conflicts follow the job picked, read afresh each time so a job
  // edited in the meantime is asked about as it now stands. Earlier answers
  // are dropped with them: they were about another job.
  useEffect(() => {
    setConvertConflicts([])
    setConvertResolutions({})
    if (!open || convertMode !== 'existing' || !convertTargetId) return
    let cancelled = false
    setLoadingConvertConflicts(true)
    getQuoteConversionConflicts(quoteId, convertTargetId).then((result) => {
      if (cancelled) return
      setConvertConflicts(result.success && result.data ? result.data : [])
      setLoadingConvertConflicts(false)
    })
    return () => {
      cancelled = true
    }
  }, [open, convertMode, convertTargetId, quoteId])

  const setConvertResolution = <K extends keyof ConversionResolutions>(
    kind: K,
    choice: NonNullable<ConversionResolutions[K]>
  ) => setConvertResolutions((prev) => ({ ...prev, [kind]: choice }))

  const convertConflictsUnresolved = convertConflicts.some((c) => !convertResolutions[c.kind])

  return {
    convertMode,
    setConvertMode,
    convertTargets,
    convertTargetId,
    setConvertTargetId,
    loadingConvertTargets,
    convertConflicts,
    convertResolutions,
    setConvertResolution,
    convertConflictsUnresolved,
    loadingConvertConflicts,
  }
}

export type ConvertTargetsState = ReturnType<typeof useConvertTargets>
