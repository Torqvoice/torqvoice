'use client'

/**
 * The tick that keeps a line on the quote but out of its total. While the
 * line is stacked its words stand beside it; as a table row there is only room
 * for the box, which carries them as its name and tooltip.
 */
export function ExcludeLineToggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean
  onChange: (excluded: boolean) => void
  label: string
}) {
  return (
    <label
      title={label}
      className="flex min-h-9 min-w-0 flex-1 cursor-pointer items-center gap-2 text-xs text-muted-foreground @3xl:min-w-4 @3xl:flex-none"
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        aria-label={label}
        className="h-4 w-4 shrink-0 rounded border-gray-300 accent-primary dark:scheme-dark"
      />
      <span className="leading-tight @3xl:hidden">{label}</span>
    </label>
  )
}
