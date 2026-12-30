'use client'

import { createContext, useCallback, useContext } from 'react'
import { type GrantedRights, mayWith } from '@/lib/permissions'

/**
 * What the signed-in person may do, so a button that would be refused is not
 * offered in the first place. Filling in a whole form only to be told no at
 * the end is the worst way to learn what a role allows.
 *
 * This decides what to show, never what is allowed: `withAuth` guards every
 * action as before. Outside the provider nothing is held back.
 */
const ViewerRightsContext = createContext<GrantedRights>(undefined)

/** Resolved once in the layout. `granted` is undefined for full access. */
export function ViewerRightsProvider({
  granted,
  children,
}: {
  granted: GrantedRights
  children: React.ReactNode
}) {
  return <ViewerRightsContext.Provider value={granted}>{children}</ViewerRightsContext.Provider>
}

export function useViewerRights() {
  const granted = useContext(ViewerRightsContext)
  const may = useCallback(
    (action: string, subject: string) => mayWith(granted, action, subject),
    [granted]
  )
  /** The owner, an admin, or a role ticked "Full access". */
  return { may, fullAccess: granted === undefined }
}
