'use client'

import { Plus } from 'lucide-react'

/** The last line of a picker's list: add who or what the search did not find. */
export function AddFromSearch({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <div className="border-t p-1">
      <button
        type="button"
        className="flex w-full cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent"
        onClick={onClick}
      >
        <Plus className="h-4 w-4 shrink-0" />
        <span className="min-w-0 wrap-break-word">{label}</span>
      </button>
    </div>
  )
}
