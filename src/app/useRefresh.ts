import { useCallback, useEffect, useRef } from 'react'
import { REFRESH_EVERY_MAX, REFRESH_EVERY_MIN, own } from 'kehikot-module-protocol'
import { type Placement } from '../shared/canvases.ts'
import type { Live } from './live.ts'
import type { Dispatch, SetStateAction } from 'react'
import type { Presses } from '../host/presses.ts'
/** What the container actions read of the page: the open kehikko, the write to it, and each conversation's standing. */
export interface ContainerActionsDeps {
  open: { placements: Placement[] } | null
  /** Change the open canvas, on screen now and in the database shortly (`change` in `App.tsx`). */
  change: (edit: { placements?: Placement[] }) => void
  live: Record<string, Live>
  setLive: Dispatch<SetStateAction<Record<string, Live>>>
  presses: Presses
}

/** How often one container reads again. */
export function useRefreshEvery({ open, change }: ContainerActionsDeps) {
  /**
   * Somebody set — or cleared — how often one container reads again.
   *
   * Written to the placement, which is where it has to live: it must survive
   * quitting the app, it is about ONE container rather than about the module,
   * and the module cannot hold it because it is not always running. The same
   * three reasons as the filter choice, and the essay is on `refreshEvery` in
   * `shared/canvases.ts`.
   *
   * `null` clears it. Bounded here as well as at the server's door, because the
   * thing on the other end of this number spends a subprocess or somebody's
   * rate limit every time it fires, and a control that could be typed into is a
   * control somebody can type `0` into.
   */
  const onRefreshEvery = useCallback(
    (id: string, every: number | null) => {
      const placements = open?.placements ?? []
      const container = placements.find((p) => p.i === id)
      if (!container) return
      const kept =
        every === null ? null : Math.min(REFRESH_EVERY_MAX, Math.max(REFRESH_EVERY_MIN, Math.round(every)))
      if (kept === container.refreshEvery) return
      change({ placements: placements.map((p) => (p.i === id ? { ...p, refreshEvery: kept } : p)) })
    },
    [change, open?.placements],
  )

  return { onRefreshEvery }
}

/** The refresh clock (below): nothing to hand back. */
export function useRefreshClock({ open, live, presses }: ContainerActionsDeps): Record<never, never> {
  /**
   * The clock, which is the host's half of the refresh contract.
   *
   * ## One ticker, not one timer per container
   *
   * The obvious build is a `setInterval` per container inside an effect that
   * depends on the placements. It is wrong in a way that only shows up in use:
   * `placements` gets a new identity on every drag, every fold, every selection
   * and every context, so the effect tears down and sets up constantly — and
   * each teardown restarts the interval from zero. A container on a five-minute
   * clock, on a canvas somebody is arranging, would never reach five minutes.
   *
   * So there is one thirty-second ticker for the whole page, and the deciding
   * is done against a clock this component keeps. The ticker never restarts,
   * because its effect depends on nothing.
   *
   * ## It counts from when the host last ASKED, not from the module's own `at`
   *
   * Those look interchangeable and are not. `at` is when the module last read
   * something successfully, so a module whose reads keep failing would sit with
   * an `at` from an hour ago and be asked again on every single tick — thirty
   * seconds apart, forever, which is the opposite of what the interval means. A
   * host asking every five minutes is a promise about how often it ASKS.
   *
   * The first tick after a setting is made is therefore one interval away, not
   * immediate, because `asked` is stamped when the container is first seen.
   *
   * ## Four containers are skipped, and each is a rate limit not spent
   *
   * - not on the kehikko that is open — a module is one page shown wherever it
   *   is asked for, and a clock on a canvas nobody has open is a subprocess
   *   spent for a screen that does not exist;
   * - folded — a container drawn as a bare header is a list nobody can see;
   * - not offering, or offering `can: false` — there is nothing to read, and a
   *   host that asked anyway would be asking a module that has said it cannot;
   * - already reading — the module said `busy`, and two reads racing is two
   *   subprocesses and one answer that wins for no reason anybody could
   *   predict.
   *
   * A PINNED container is deliberately not on that list. A pin freezes what a
   * container is told about the canvas; it says nothing about whether its own
   * material should stay current, and a pinned reference list going stale on
   * purpose would be a surprise nobody asked for.
   */
  const asked = useRef(new Map<string, number>())
  const clockRef = useRef<RefreshClock>({ placements: [], live: {} })
  clockRef.current = { placements: open?.placements ?? [], live }

  useEffect(() => {
    // kehikot-polling: allow the page’s clock for each container’s own refresh-every minutes; asks only modules that offer it
    const tick = setInterval(() => {
      refreshDue(clockRef.current, asked.current, presses)
    }, 30_000)
    return () => clearInterval(tick)
  }, [presses])

  return {}
}

type RefreshClock = { placements: Placement[]; live: Record<string, Live> }

function refreshDue(clock: RefreshClock, asked: Map<string, number>, presses: Presses) {
  const now = Date.now()
  const { placements, live: standing } = clock
  const on = new Set<string>()
  for (const container of placements) {
    const every = container.refreshEvery
    if (every === null) continue
    on.add(container.i)
    const state = own(standing, container.i)
    if (!state?.refresh?.can) continue
    const last = asked.get(container.i)
    if (last === undefined) {
      /* First seen. Stamped rather than fired, so that opening a canvas
         does not refresh every container on it at once — which is both a
         burst of subprocesses and a page that flickers on arrival. */
      asked.set(container.i, now)
      continue
    }
    if (container.collapsed || container.tiled || state.refresh.busy) continue
    if (now - last < every * 60_000) continue
    asked.set(container.i, now)
    presses.refresh(container.i)
  }
  /* Forgotten when the clock is taken off, so that turning it on again a
     week later starts from now rather than firing immediately on a stamp
     from the last time anybody looked. */
  for (const id of [...asked.keys()]) if (!on.has(id)) asked.delete(id)
}
