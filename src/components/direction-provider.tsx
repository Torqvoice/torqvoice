'use client'

import { Direction } from 'radix-ui'

/**
 * Tells the Radix primitives (menus, selects, sliders, tabs) which way the
 * page reads, so an Arabic screen opens its menus and moves its arrow keys
 * from the right. The html element's dir attribute mirrors the layout; this
 * mirrors the behaviour, which Radix does not read from the attribute.
 */
export function DirectionProvider({
  dir,
  children,
}: {
  dir: 'ltr' | 'rtl'
  children: React.ReactNode
}) {
  return <Direction.DirectionProvider dir={dir}>{children}</Direction.DirectionProvider>
}
