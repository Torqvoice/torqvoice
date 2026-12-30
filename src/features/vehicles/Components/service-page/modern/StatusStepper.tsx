'use client'

import Link from 'next/link'
import { useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Check, ChevronDown, Plus } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import {
  STAGES,
  type Stage,
  WAITING_PARTS,
  type WorkOrderStatusOption,
  stageOf,
  statusColorClasses,
} from '@/features/work-order-statuses/Lib/stages'
import { statusMessageKeys } from '../../service-detail/types'

/** What the stepper shows as chosen under a stage: the built-in hold, or one of the workshop's own. */
type Chosen = { id: string; name: string; color: string } | null

/**
 * The job's status as a line it travels along: a marker for each of the three
 * stages, joined by a track that fills behind the job as it moves. Stages that
 * are done carry a tick, the current one is the solid marker with its name in
 * full weight, and what is still ahead is an outline. No box around it: it is
 * a property of the page, not a card on it.
 *
 * A stage that has statuses filed under it carries a small arrow. The menu
 * behind it lists them: "Waiting for parts", which the app has always had,
 * under "in progress", and whatever the workshop defined in settings under
 * the stage it chose. Picking one moves the job to that stage and names the
 * status in one step; the name then sits beside the stage in its own colour.
 * A stage with nothing under it has no arrow, so a workshop that defines no
 * statuses sees three stages and one arrow, and nothing else changes for it.
 *
 * Each menu ends with the way to add a status, for somebody who may change
 * settings: the menu is where the missing status is noticed.
 *
 * It sits outside the form's lock: a locked invoice still moves along.
 */
export function StatusStepper({
  status,
  customStatus = null,
  options = [],
  canAddStatus = false,
  onChange,
}: {
  status: string
  /** The workshop's own status the job carries, archived or not. */
  customStatus?: { id: string; name: string; color: string } | null
  /** The workshop's statuses that can be chosen. */
  options?: WorkOrderStatusOption[]
  /** The viewer may change settings, so each menu ends with the way to add a status. */
  canAddStatus?: boolean
  /** A stage alone, or a stage with one of the workshop's statuses under it. */
  onChange: (status: string, custom: WorkOrderStatusOption | null) => void
}) {
  const t = useTranslations('service')
  const current = STAGES.indexOf(stageOf(status))
  const waitingLabel = t(`basicInfo.statusOptions.${statusMessageKeys[WAITING_PARTS]}`)

  const chosen: Chosen =
    status === WAITING_PARTS
      ? { id: WAITING_PARTS, name: waitingLabel, color: 'amber' }
      : customStatus

  // Which stage's menu is open. The arrow and, for the stage the job is in,
  // the stage itself open the same menu.
  const [openMenu, setOpenMenu] = useState<Stage | null>(null)
  const stageRef = useRef<HTMLButtonElement>(null)
  const openedFromStage = useRef(false)

  return (
    <nav
      aria-label={t('modern.statusLabel')}
      data-testid="status-stepper"
      // Its own container: whether the names stand beside the markers or under
      // them depends on the room the stepper has, not on the page around it.
      className="@container flex items-start px-1"
    >
      {STAGES.map((stage, i) => {
        const isCurrent = i === current
        const isDone = i < current
        const isLast = i === STAGES.length - 1
        const label = t(`basicInfo.statusOptions.${statusMessageKeys[stage]}`)
        const under = options.filter((option) => option.stage === stage)
        const hasMenu = under.length > 0 || stage === 'in-progress'
        const sub = isCurrent ? chosen : null
        const name = sub ? `${label}: ${sub.name}` : label
        // The stage the job is in opens its menu when it has one, the same
        // menu as the arrow beside it. One with a status shown under it but
        // no menu (an archived status alone under its stage) still lifts it,
        // as it always has. Otherwise there is nothing to do there, so it is
        // not a control at all: just the step the job is on.
        const opensMenu = isCurrent && hasMenu
        const inert = isCurrent && !hasMenu && !sub
        const inside = (
          <>
            <span
              className={cn(
                'flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[10px] font-semibold tabular-nums transition-colors',
                isCurrent &&
                  'border-primary bg-primary text-primary-foreground ring-4 ring-primary/15',
                isDone && 'border-primary/60 bg-primary/15 text-primary',
                !isCurrent &&
                  !isDone &&
                  'border-border text-muted-foreground group-hover/step:border-primary/60 group-hover/step:text-foreground group-disabled/step:group-hover/step:border-border group-disabled/step:group-hover/step:text-muted-foreground'
              )}
            >
              {isDone ? <Check className="h-3 w-3" aria-hidden="true" /> : i + 1}
            </span>
            {/* Every stage is named on every screen: a bare "2" says nothing
                about what pressing it does. */}
            <span
              className={cn(
                'max-w-full min-w-0 truncate py-px text-xs leading-none @2xl:text-[13px]',
                isCurrent
                  ? 'font-semibold text-foreground'
                  : 'text-muted-foreground group-hover/step:text-foreground group-disabled/step:group-hover/step:text-muted-foreground'
              )}
            >
              {label}
            </span>
            {sub && (
              <span
                data-testid="status-sub"
                className={cn(
                  'max-w-full min-w-0 truncate rounded-full border px-2 py-0.5 text-[12px] font-medium leading-none',
                  statusColorClasses(sub.color).chip
                )}
              >
                {sub.name}
              </span>
            )}
          </>
        )
        return (
          <div key={stage} className={cn('flex min-w-0 items-start', !isLast && 'flex-1')}>
            {inert ? (
              <div
                role="group"
                aria-current="step"
                aria-label={name}
                title={name}
                className="flex min-w-0 flex-col items-center gap-1.5 py-1 @2xl:flex-row @2xl:gap-2 @2xl:pr-1"
              >
                {inside}
              </div>
            ) : (
              <button
                ref={opensMenu ? stageRef : undefined}
                type="button"
                aria-current={isCurrent ? 'step' : undefined}
                aria-haspopup={opensMenu ? 'menu' : undefined}
                aria-expanded={opensMenu ? openMenu === stage : undefined}
                // Named even where only its number shows, for screen readers and
                // for the tooltip on a stage whose label is cut short.
                aria-label={name}
                title={name}
                onClick={() => {
                  if (opensMenu) {
                    openedFromStage.current = true
                    setOpenMenu(stage)
                    return
                  }
                  // Clicking the stage a status sits under goes back to the
                  // plain stage, which is how a hold is lifted.
                  if (!isCurrent || sub) onChange(stage, null)
                }}
                // Allowed to shrink, so a long label (or a longer language) is
                // cut with an ellipsis instead of running into the next stage.
                className="group/step flex min-w-0 cursor-pointer flex-col items-center gap-1.5 rounded-md py-1 outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default @2xl:flex-row @2xl:gap-2 @2xl:pr-1"
              >
                {inside}
              </button>
            )}

            {hasMenu && (
              <StageMenu
                stage={stage}
                stageLabel={label}
                waitingLabel={waitingLabel}
                moreLabel={t('modern.moreStatuses')}
                addLabel={canAddStatus ? t('modern.addStatus') : null}
                under={under}
                chosenId={sub?.id ?? null}
                isCurrent={isCurrent}
                onChange={onChange}
                open={openMenu === stage}
                onOpenChange={(open) => {
                  if (open) openedFromStage.current = false
                  setOpenMenu(open ? stage : null)
                }}
                onCloseAutoFocus={(event) => {
                  // Opened from the stage, focus goes back to the stage.
                  if (!openedFromStage.current) return
                  event.preventDefault()
                  stageRef.current?.focus()
                }}
              />
            )}

            {!isLast && (
              <span
                aria-hidden="true"
                className={cn(
                  // Level with the markers, whose names hang under them when narrow.
                  'mx-1 mt-[13px] h-0.5 min-w-2 flex-1 rounded-full transition-colors @2xl:mx-2 @2xl:min-w-4',
                  isDone ? 'bg-primary/60' : 'bg-border'
                )}
              />
            )}
          </div>
        )
      })}
    </nav>
  )
}

/**
 * The arrow beside a stage, and the statuses filed under it. Uncontrolled
 * unless `open` is passed, so it can be used on its own.
 */
export function StageMenu({
  stage,
  stageLabel,
  waitingLabel,
  moreLabel,
  addLabel,
  under,
  chosenId,
  isCurrent,
  onChange,
  open,
  onOpenChange,
  onCloseAutoFocus,
}: {
  stage: Stage
  stageLabel: string
  waitingLabel: string
  moreLabel: string
  /** The words for the way to add a status, or null for somebody who may not. */
  addLabel: string | null
  under: WorkOrderStatusOption[]
  chosenId: string | null
  isCurrent: boolean
  onChange: (status: string, custom: WorkOrderStatusOption | null) => void
  open?: boolean
  onOpenChange?: (open: boolean) => void
  onCloseAutoFocus?: (event: Event) => void
}) {
  const row = 'flex cursor-pointer items-center gap-2 text-[13px]'
  const tick = (on: boolean) => (
    <Check className={cn('ml-auto h-3.5 w-3.5', on ? 'opacity-100' : 'opacity-0')} />
  )
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          data-testid={`status-menu-${stage}`}
          // The same words on every arrow, on purpose: the stage's own button
          // is the one that carries its name.
          aria-label={moreLabel}
          title={moreLabel}
          className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default"
        >
          <ChevronDown className="h-4 w-4" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-52" onCloseAutoFocus={onCloseAutoFocus}>
        <DropdownMenuItem className={row} onSelect={() => onChange(stage, null)}>
          <span className="h-2 w-2 shrink-0 rounded-full bg-primary" />
          {stageLabel}
          {tick(isCurrent && chosenId === null)}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {stage === 'in-progress' && (
          <DropdownMenuItem className={row} onSelect={() => onChange(WAITING_PARTS, null)}>
            <span
              className={cn('h-2 w-2 shrink-0 rounded-full', statusColorClasses('amber').dot)}
            />
            {waitingLabel}
            {tick(chosenId === WAITING_PARTS)}
          </DropdownMenuItem>
        )}
        {under.map((option) => (
          <DropdownMenuItem
            key={option.id}
            className={row}
            onSelect={() => onChange(stage, option)}
          >
            <span
              className={cn('h-2 w-2 shrink-0 rounded-full', statusColorClasses(option.color).dot)}
            />
            <span className="min-w-0 truncate">{option.name}</span>
            {tick(chosenId === option.id)}
          </DropdownMenuItem>
        ))}
        {addLabel && (
          <>
            <DropdownMenuSeparator />
            {/* A new tab, like the page's other ways into settings: the job
                may hold changes nobody has saved yet. */}
            <DropdownMenuItem asChild className={cn(row, 'text-muted-foreground')}>
              <Link
                href="/settings/work-order-statuses"
                target="_blank"
                data-testid={`status-add-${stage}`}
              >
                <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {addLabel}
              </Link>
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
