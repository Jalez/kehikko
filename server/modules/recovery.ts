/**
 * A module a kehikko shows comes back by itself: when a process of the host's is hung, how long to wait
 * before each try at one that failed, and what is said of it. Pure, like `lifecycle.ts`: the supervisor
 * (`server/supervisor/recoverer.ts`) gathers the facts and acts. Never given up on, only calmer, and no
 * timer at all while nothing is down.
 */

/**
 * How long a process this host started may be alive and silent, after it had answered, before it is
 * called hung and started again (`toRecover`).
 *
 * Measured (12-14, 12-15, 12-16): after a host restart a module was started, moved port, and hung —
 * the connection accepted in 0.2 ms, nothing answered in 1.5 s — and stayed so until a person pressed
 * Start, which brought it back in 6 s. A module that is busy (a long synchronous step) is silent too,
 * so one silent look is not enough: it must still be silent this long after the first. Thirty seconds
 * is well past the few seconds of a busy step a module's server takes on this machine (`answersNow`),
 * and under a minute of a dead container. One that never answered since it was run is hung as soon as its start is over
 * (`lifecycleOf`): its start was the bound.
 */
export const HUNG_AFTER_MS = 30_000

/** Whether a process this host started is hung, from what is known of it now. */
export function hungNow(facts: {
  ours: boolean
  answering: boolean
  starting: boolean
  /** Run and never answered since, and its start is over. */
  neverAnswered: boolean
  /** When it was first seen silent, alive and not starting; null when it is not. */
  silentSince: number | null
  now: number
}): boolean {
  if (!facts.ours || facts.answering || facts.starting) return false
  if (facts.neverAnswered) return true
  return facts.silentSince !== null && facts.now - facts.silentSince >= HUNG_AFTER_MS
}

/**
 * Which modules to stop and start again because the process this host started for them is hung.
 *
 * Only one a kehikko or an open project has (needed or warm): a hung process nobody looks at is the
 * reaper's, which leaves a silent one be. Never one a person stopped or whose next try is not due
 * (`failed`), and never one its owner keeps (`keep`): nothing the host does by itself gets past that.
 * Stopped FIRST, then started (`Supervisor.recover`): a second copy beside a hung one races it for the port.
 */
/** What `toRecover` reads of a module's `Standing` (`lifecycle.ts`), spelled here so the two files do not import each other. */
type Standing = { id: string; needed: boolean; warm?: number | null; ours: boolean; hung?: boolean; starting: boolean; failed?: boolean; keep: boolean; startable: boolean }

export function toRecover(standings: readonly Standing[]): string[] {
  return standings
    .filter((s) => (s.needed || (s.warm ?? null) !== null) && s.ours && s.hung === true && !s.starting && !s.failed && !s.keep && s.startable)
    .map((s) => s.id)
}

/**
 * The wait before each try at a module that failed to start, or that hung: never given up on, only
 * calmer. Then every five minutes, for as long as it is needed. No timer runs while nothing is down
 * (`Supervisor.#arm`): the cost at rest is nothing.
 */
export const RECOVER_BACKOFF_MS: readonly number[] = [1_000, 5_000, 30_000, 5 * 60_000]

/** From this many failed tries in a row a module is said in the Inbox, once (`recoveryInbox.ts`). */
export const RECOVERY_INBOX_AFTER = 3

/**
 * How many times in a row a module failed to come back by itself, and how long to wait before the
 * next try. Forgotten when it answers, or when a person presses Start or Restart.
 */
export class Recovery {
  #streak = new Map<string, number>()

  constructor(private readonly backoff: readonly number[] = RECOVER_BACKOFF_MS) {}

  /** It failed once more: the wait before the next try. Never null — never given up on. */
  next(id: string): number {
    const times = (this.#streak.get(id) ?? 0) + 1
    this.#streak.set(id, times)
    return this.backoff[Math.min(times - 1, this.backoff.length - 1)] ?? 0
  }

  times(id: string): number {
    return this.#streak.get(id) ?? 0
  }

  forget(id: string): void {
    this.#streak.delete(id)
  }

  forgetAllBut(here: ReadonlySet<string>): void {
    for (const id of [...this.#streak.keys()]) if (!here.has(id)) this.#streak.delete(id)
  }
}

/** A clock time as the person reads it, for "tries again at 11:40". */
export function clockSaid(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

/** Said after what failed: that the host does not give up, and when it tries next. */
export function againLine(at: number): string {
  return `Kehikot starts it again by itself at ${clockSaid(at)}, and keeps trying, less often, until it answers.`
}

/** Said on a container whose process this host started was alive and not answering, and was stopped to be started again. */
export function hungLine(name: string, at: string, log: string, never: boolean): string {
  return (
    `${name} was running but ${never ? 'never answered' : 'stopped answering'} at ${at}, so Kehikot stopped it to start it again. `
    + `The last of what it printed is below; all of it is in ${log}.`
  )
}

/**
 * A module that keeps failing to come back: said ONCE in the Inbox (`recoveryInbox.ts`), from its
 * `RECOVERY_INBOX_AFTER`th failure in a row until it answers, its registration goes or a person stops
 * it. Not cleared by each try, so the item does not come and go with them.
 */
export interface Trouble {
  line: string
  detail: string[]
  times: number
  retryAt: number
}

/**
 * How many times in a row the host starts a module again at once-ish after its process ENDED, before
 * it says so (the container, and the Inbox) and goes on trying every `EXIT_BACKOFF_MS`'s last wait.
 *
 * The one thing the host restarts a module for is its process ending (`ended` in `server.ts`):
 * never a page that is slow to greet, never a quiet frame. A process that lived past `MIN_RUN_MS`
 * and ended was started again at once, every time — so a module that runs for a quarter of a
 * minute and dies would be started forever, on a new port each time with any-port starts, and
 * every page framing it would be handed a new address it could not keep up with. Now each start
 * after an end waits longer (`EXIT_BACKOFF_MS`), and after `EXIT_RESTARTS_MAX` in the window the
 * container says what happened and when the next try is. It never stops trying: it gets calmer, at
 * most one start every five minutes. A run longer than the window ends the streak, and a person's press
 * starts the count again.
 */
export const EXIT_RESTARTS_MAX = 3
export const EXIT_RESTARTS_WINDOW_MS = 10 * 60_000
/** The wait before each start after an end: the first at once, then longer. */
export const EXIT_BACKOFF_MS: readonly number[] = [0, 5_000, 30_000, 5 * 60_000]

/** Said on a container whose module keeps ending: how often, what it printed, and when the next try is. */
export function endedTooOftenLine(name: string, times: number, log: string, next: number): string {
  return (
    `${name} stopped ${times} times in a row, so Kehikot starts it again less often. `
    + `The last of what it printed is below; all of it is in ${log}. ${againLine(next)}`
  )
}

export class ExitRestarts {
  #ends = new Map<string, number[]>()

  constructor(
    private readonly now: () => number = Date.now,
    private readonly max = EXIT_RESTARTS_MAX,
    private readonly window = EXIT_RESTARTS_WINDOW_MS,
    private readonly backoff: readonly number[] = EXIT_BACKOFF_MS,
  ) {}

  /**
   * Its process ended after running: how long to wait before starting it again — never "not again",
   * only longer. `times` is how many ends in a row, this one included: an end more than the window
   * after the one before begins a new streak. `often` is whether that is past `max`, to be said.
   */
  ended(id: string): { wait: number; times: number; often: boolean } {
    const now = this.now()
    const before = this.#ends.get(id) ?? []
    const last = before.at(-1)
    const ends = last !== undefined && now - last < this.window ? [...before, now] : [now]
    this.#ends.set(id, ends)
    return { wait: this.backoff[Math.min(ends.length - 1, this.backoff.length - 1)] ?? 0, times: ends.length, often: ends.length > this.max }
  }

  /** How many times in a row its process ended, without counting one: for saying, never for deciding. */
  recent(id: string): number {
    const ends = this.#ends.get(id) ?? []
    const last = ends.at(-1)
    return last !== undefined && this.now() - last < this.window ? ends.length : 0
  }

  /** A person pressed Start or Restart: their press, and the count begins again. */
  forget(id: string): void {
    this.#ends.delete(id)
  }
}
