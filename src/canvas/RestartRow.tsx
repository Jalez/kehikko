import { LoaderCircle, RotateCcw, TriangleAlert } from 'lucide-react'

import { DropdownMenuItem } from '@/components/ui/dropdown-menu.tsx'
import { RESTART_ARMED, RESTART_LABEL, type Restartable, type RestartState } from '@/host/restartModule.ts'
import { useArm } from './HeaderControls.tsx'

const ROW = 'cursor-default text-xs'

/**
 * "Restart module": stop the process this host started for the module and start it again. Two
 * presses: the first only arms the row, which says what the second does, because a restart ends
 * whatever the module was busy with — and a busy module's cover offers nothing (`noticeOf`), so
 * this row is where a person goes when they decide not to wait. A spinner while a press is in hand,
 * a mark after one that did not bring it back, and disabled with the reason as text for a module
 * this host did not start. Every string here is the host's.
 */
export function RestartRow({ name, restart }: { name: string; restart: { can: Restartable; state?: RestartState; onRestart(): void } }) {
  const { can, state, onRestart } = restart
  const [armed, setArmed] = useArm(name)
  const busy = state?.kind === 'restarting'
  const failed = state?.kind === 'failed'
  const why = can.ok ? null : can.why
  return (
    <DropdownMenuItem
      className={`${ROW} data-[disabled]:pointer-events-auto${armed ? ' text-destructive focus:text-destructive' : ''}`}
      title={why ?? (failed ? state.why : `stop ${name} and start it again; its page reloads once it answers`)}
      data-frame="restart"
      data-armed={armed ? 'true' : undefined}
      data-state-run={busy ? 'busy' : failed ? 'failed' : 'idle'}
      disabled={why !== null || busy}
      onSelect={(event) => {
        if (!armed) {
          /* Kept open: the second press answers what the row just became. */
          event.preventDefault()
          setArmed(true)
          return
        }
        setArmed(false)
        onRestart()
      }}
    >
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-2">
          {busy ? (
            <LoaderCircle className="size-3.5 motion-safe:animate-spin" aria-label="running" />
          ) : failed ? (
            <TriangleAlert className="text-destructive size-3.5" aria-label="failed" />
          ) : (
            <RotateCcw className="text-muted-foreground size-3.5" aria-hidden />
          )}
          <span className="flex-1">{armed ? RESTART_ARMED : RESTART_LABEL}</span>
          {failed ? <span className="text-destructive shrink-0 text-[10px]">did not come back</span> : null}
        </span>
        {why ? (
          <span className="text-[10px] leading-tight whitespace-normal" data-reason>
            {why}
          </span>
        ) : null}
      </span>
    </DropdownMenuItem>
  )
}
