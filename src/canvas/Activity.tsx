import type { ActivityState } from 'kehikot-module-protocol'

import { cn } from '@/lib/utils'
import { markWords } from '@/shared/activity.ts'
import { IconButton } from './IconButton.tsx'
import { Hint } from './Hint.tsx'

/**
 * What the modules are doing, drawn as small dots on what already exists —
 * the container's header, an epic's row, a part's row, a kehikko's row — and
 * as ONE control in the bar that opens the Inbox (`Inbox.tsx`). No standing
 * row anywhere; see `shared/activity.ts` and `shared/inbox.ts`.
 *
 * Yellow is "needs you", green is "finished and not yet seen", grey is
 * "working". A working dot pulses only where the person has not asked for
 * less motion (`motion-safe:`); otherwise it is a still ring. Colour is never
 * the only sign: each dot says its state in words, to assistive technology
 * and in its tooltip.
 */
const LOOK: Record<ActivityState, string> = {
  attention: 'bg-amber-500 dark:bg-amber-400',
  done: 'bg-emerald-500 dark:bg-emerald-400',
  /* A filled grey that breathes where motion is welcome, and a hollow ring
     where it is not. */
  working:
    'bg-neutral-500 dark:bg-neutral-400 motion-safe:animate-pulse motion-reduce:bg-transparent dark:motion-reduce:bg-transparent motion-reduce:ring-[1.5px] motion-reduce:ring-inset motion-reduce:ring-neutral-500 dark:motion-reduce:ring-neutral-400',
}

export function ActivityDot({
  state,
  what,
  className,
}: {
  state: ActivityState
  /** What it is about, put before the state's words in the tooltip. */
  what?: string
  className?: string
}) {
  const words = markWords(state, what)
  return (
    <Hint label={words}>
      <span
        role="img"
        aria-label={words}
        data-activity={state}
        className={cn(
          "relative inline-block size-1.5 shrink-0 rounded-full after:absolute after:-inset-1 after:content-['']",
          LOOK[state],
          className,
        )}
      />
    </Hint>
  )
}

/** The existing attention dot can offer an exact conversation without interrupting the module's view. */
export function ContainerActivity({ activity, onWaitingQuestion, onSeen }: {
  activity: ActivityState | null
  onWaitingQuestion?: () => void
  onSeen?: () => void
}) {
  const state = onWaitingQuestion ? 'attention' : activity
  if (!state) return null
  const press = onWaitingQuestion ?? (state === 'done' ? onSeen : undefined)
  const label = onWaitingQuestion ? 'Open waiting conversation' : 'finished — mark as seen'
  const dot = <ActivityDot state={state} className="ring-border size-2 ring-1" />
  return (
    <span className="border-border mr-0.5 flex shrink-0 items-center border-r pr-1.5">
      {press ? (
        <IconButton
          look="bare"
          label={label}
          className="flex shrink-0 cursor-default items-center"
          onMouseDown={(event) => event.stopPropagation()}
          onClick={press}
        >
          {dot}
        </IconButton>
      ) : dot}
    </span>
  )
}
