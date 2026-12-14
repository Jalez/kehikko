import { WATCH_PUSHED_EVERY_MS } from '../modules/lifecycle.ts'

/**
 * What one round of the watch (`Supervisor.watch`) asks, and whom it leaves be.
 *
 * ## What it asks
 *
 * The module's health door (its manifest's `health`, `/healthz` on the
 * protocol's doors), not its manifest: `probe` in `manifests.ts`. The two
 * cases that matter are the same — a connection REFUSED is nothing running, a
 * connection accepted and then silent is something running badly — and the
 * health door's `x-module-build` header says which process answered, which is
 * all the manifest was asked for here. A module that names no health door is
 * asked for its manifest, through `manifests`, so the answer is kept. A module
 * whose manifest was read within the last half tick is not asked at all on the
 * timer's round: that read is the answer. A tether's drop (`only`) always asks.
 *
 * ## Whom it leaves be
 *
 * On most of the timer's rounds, a module that answers and whose going is
 * pushed to this host anyway: a child the host holds (its exit is `ended`), or
 * one with a live tether (its close is `#dropped`, `tether.ts`). Every
 * `WATCH_PUSHED_EVERY_MS` a round asks those too, for what no push hears — a
 * process alive and hung, another process on the port (the build stamp) — and a
 * page that sees its module go quiet asks at once. A module believed busy or
 * gone is asked every round; so is every module on a drop's round.
 */
export class WatchRounds {
  /** When a timer's round last asked the pushed modules too; never yet. */
  #askedPushed = Number.NEGATIVE_INFINITY

  constructor(
    private readonly now: () => number,
    /** Whether a module's going reaches the host without asking. */
    private readonly pushed: (id: string) => boolean,
  ) {}

  /** Start a round: which modules it leaves be. `only` is a drop's round; `believed` is who answers now. */
  begin(only: ReadonlySet<string> | undefined, believed: ReadonlyMap<string, boolean>): (id: string) => boolean {
    if (only) return () => false
    const now = this.now()
    if (now - this.#askedPushed >= WATCH_PUSHED_EVERY_MS) {
      this.#askedPushed = now
      return () => false
    }
    return (id) => believed.get(id) === true && this.pushed(id)
  }
}
