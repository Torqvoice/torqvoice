/**
 * What Save writes, for a designer opened with a real document.
 *
 * - `default`: the workshop default, as it always has.
 * - `replace`: a design or template picked from the gallery that is not the
 *   default yet; Save makes it the default, as it always has.
 * - `own`: the document's own design, which is not the default. Save writes
 *   that design alone and leaves the default as it is.
 */
export type SaveTarget = 'default' | 'replace' | 'own'

export function saveTargetOf({
  ownDesignId,
  active,
  defaultActive,
}: {
  /** The saved design the open document resolves to; null for the default or no document. */
  ownDesignId: string | null
  /** What the canvas is based on: "design:<id>", "preset:<id>" or empty. */
  active: string
  /** What the workshop default is based on, as it stands now. */
  defaultActive: string
}): SaveTarget {
  if (active === defaultActive) return 'default'
  return ownDesignId && active === `design:${ownDesignId}` ? 'own' : 'replace'
}
