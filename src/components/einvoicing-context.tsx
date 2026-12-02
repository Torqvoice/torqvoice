'use client'

import { createContext, useContext } from 'react'

/**
 * Whether this workshop sends e-invoices. Settings, E-invoicing switches it
 * on; until then no customer form asks for a country and no customer page
 * says whether they receive e-invoices.
 */
const EInvoicingContext = createContext(false)

export function EInvoicingProvider({
  enabled,
  children,
}: {
  enabled: boolean
  children: React.ReactNode
}) {
  return <EInvoicingContext.Provider value={enabled}>{children}</EInvoicingContext.Provider>
}

export function useEInvoicingEnabled(): boolean {
  return useContext(EInvoicingContext)
}
