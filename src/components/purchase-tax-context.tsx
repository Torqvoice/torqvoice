'use client'

import { createContext, useContext } from 'react'

/**
 * The purchase tax the workshop pays its suppliers and cannot reclaim
 * (Settings → Workshop), as a percentage; null when it has none. The part form
 * opens from several places, and a new part starts with the same rate in each.
 */
const PurchaseTaxContext = createContext<number | null>(null)

export function PurchaseTaxProvider({
  rate,
  children,
}: {
  rate: number | null
  children: React.ReactNode
}) {
  return <PurchaseTaxContext.Provider value={rate}>{children}</PurchaseTaxContext.Provider>
}

export function usePurchaseTaxRate(): number | null {
  return useContext(PurchaseTaxContext)
}
