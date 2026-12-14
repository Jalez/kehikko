import type { Database } from 'bun:sqlite'
import { randomBytes } from 'node:crypto'

import {
  LIMITS,
  RESTART_REASON_ENV,
  RESTART_VERSION_ENV,
  WORK_QUEUE,
  serviceDescriptor,
  workHoldResult,
  type RestartReason,
  type RestartReleaseParams,
  type RestartReleaseResult,
} from 'kehikot-module-protocol'

/**
 * An app restart that waits for queued work, and why a module was started again (protocol 2.110.0).
 *
 * ## Why, for the modules this host starts
 *
 * An agent module wakes the conversations a restart cut off with one sentence that says why
 * (`resumeLine(restartOf())`). The host is what knows why, so it passes `KEHIKOT_RESTART_REASON` (and
 * `KEHIKOT_RESTART_VERSION` for an update) to the modules it starts:
 *
 * - **after an app restart it asked for**: the reason is saved in `frame.sqlite` just before
 *   (`writeRestartReason`), read once by the next host (`takeRestartReason`, only when fresh), and
 *   given to every module started in its first minutes (`BOOT_WINDOW_MS`);
 * - **after it updated or restarted one module**: `module-update` or `module-restart` for that
 *   module's next start only (`RestartEnv.note`).
 *
 * Anything else (a crash, the computer restarting, an older host) passes nothing, and a module says
 * a plain restart.
 *
 * ## Holding the restart behind queued work
 *
 * "Restart to update" asks the `work.queue` provider that says `hold` to hold it behind the runs
 * ahead of it (`RestartHold.ask`); the host names no provider of its own accord. Held, it waits for
 * `restart.release` with its token: `go: true` restarts, `go: false` (the person cancelled it in the
 * queue) does not. No provider, none that holds, or one that does not answer: the restart goes now.
 * "Restart now" goes past a hold (`drop`); a release for a token no longer held is `unknown`.
 *
 * Several modules may hold restarts. One is asked, the first by module id, whatever order they are
 * read in. The others are never asked about this restart, also not when that one stops: what the
 * person asked for is the restart, and a second queue's runs are not what it waited behind.
 *
 * ## A hold whose holder is gone
 *
 * Only the holder lets a hold go, so one that is no longer there would have the app wait for good.
 * `check` (every `HOLD_CHECK_MS`) lets the hold go, and the restart goes:
 *
 * - **at once** when the holder is not coming back by itself: it was uninstalled; or the person stopped
 *   it, or its process ended and the host does not start it again, and nothing answers as it; or it
 *   answers and no longer says it holds restarts.
 * - **after `HOLD_GRACE_MS`** in which it never once answered: crashed, hung, or another program at its
 *   address. One answer in between starts the count again. So does a gap between two checks (the
 *   computer slept), and so does anything this host has in hand for it (its start, restart, update or
 *   install). In the host's own first minutes (`BOOT_WINDOW_MS`) not answering counts for nothing.
 *
 * There is no longest time. A holder that answers may have an hour of builds ahead, and the host is
 * told nothing of how far it has got, so no age tells a long queue from a stuck one; "Restart now" is
 * the person's. The host does not stop the holder for being idle while it holds (`holder`): a long
 * queue that nobody looks at would end its own hold.
 *
 * `check` judges the hold it began with and no other, so what a person cancelled, or went past, while
 * the holder was looked at stays so. After it let one go a late `restart.release` is `unknown`.
 */

const SETTING = 'restart-reason'
/** How old a saved reason may be for the next host to believe it: a restart takes seconds, not this. */
export const REASON_FRESH_MS = 10 * 60_000
/** How long after its start a host gives the saved reason to the modules it starts. */
export const BOOT_WINDOW_MS = 10 * 60_000
/** How long a work queue gets to answer a hold. */
export const HOLD_ANSWER_MS = 3_000
/** How often a hold is looked over, while there is one. */
export const HOLD_CHECK_MS = 10_000
/** The slow net under the news that a hold moved: a hold whose news was missed is looked over this late, at most. */
export const HOLD_SAFETY_MS = 5 * 60_000
/** How long the holder gets to answer one look: more than a manifest takes on a computer full of builds. */
export const HOLD_LOOK_MS = 8_000
/** How long the holder may go without one answer before it is taken to be gone: past any restart of it by hand. */
export const HOLD_GRACE_MS = 60_000
/** Two checks further apart than this are not one run of no answers: the computer slept, or the host was stuck. */
export const HOLD_GAP_MS = 3 * HOLD_CHECK_MS

/**
 * One tick of the hold's clock: the hold is looked over only while there is one. With none held the
 * tick does nothing, and gives no reason: a reason (`because`) wakes the stall watch (`loopStalls.ts`),
 * which then listens every 50 ms for five seconds, so a look every ten seconds kept it listening half of
 * every idle minute, about 600 wake-ups a minute of a host nobody uses.
 */
export function holdTick(hold: { holder(): string | null }, look: () => void): void {
  if (hold.holder() !== null) look()
}

export interface RestartWhy {
  reason: RestartReason
  version: string | null
}

const VERSION = /^\d{1,6}\.\d{1,6}\.\d{1,6}(?:[-+][0-9A-Za-z.-]{1,40})?$/
const versionOrNull = (version: unknown): string | null => (typeof version === 'string' && VERSION.test(version) ? version : null)

function settings(db: Database): void {
  db.exec('create table if not exists settings (key text primary key, value text not null)')
}

/** Saved just before this host asks for an app restart, for the next host to read once. */
export function writeRestartReason(db: Database, why: RestartWhy, now = Date.now()): void {
  settings(db)
  db.query('insert into settings (key, value) values (?, ?) on conflict (key) do update set value = excluded.value').run(SETTING, JSON.stringify({ ...why, at: now }))
}

/** The reason the last host saved, taken (so it is read once), when it is fresh; null otherwise. */
export function takeRestartReason(db: Database, now = Date.now()): RestartWhy | null {
  try {
    settings(db)
    const row = db.query<{ value: string }, [string]>('select value from settings where key = ?').get(SETTING)
    if (!row) return null
    db.query('delete from settings where key = ?').run(SETTING)
    const said = JSON.parse(row.value) as { reason?: unknown; version?: unknown; at?: unknown }
    if (said.reason !== 'app-update' && said.reason !== 'app-restart') return null
    if (typeof said.at !== 'number' || now - said.at > REASON_FRESH_MS || now < said.at) return null
    return { reason: said.reason, version: versionOrNull(said.version) }
  } catch {
    return null
  }
}

/** The environment for the reason a module is being started, per module. */
export class RestartEnv {
  readonly #noted = new Map<string, RestartWhy>()
  constructor(
    readonly boot: RestartWhy | null,
    readonly bootAt: number,
    readonly clock: () => number = Date.now,
  ) {}

  /** This host is about to update or restart `id`: its next start says so. */
  note(id: string, reason: 'module-update' | 'module-restart', version: string | null = null): void {
    this.#noted.set(id, { reason, version: versionOrNull(version) })
  }

  /** The variables for `id`'s start now: what was noted for it (taken), else the app's in the first minutes. */
  envFor(id: string | undefined): Record<string, string> {
    const noted = id ? this.#noted.get(id) : undefined
    if (id && noted) this.#noted.delete(id)
    const why = noted ?? (this.boot && this.clock() - this.bootAt <= BOOT_WINDOW_MS ? this.boot : null)
    if (!why) return {}
    return { [RESTART_REASON_ENV]: why.reason, ...(why.version ? { [RESTART_VERSION_ENV]: why.version } : {}) }
  }
}

/** A provider of `work.queue` as the host's services answer it. */
export interface QueueProvider {
  module: string
  name: string
  descriptor: unknown
}

export interface HoldDeps {
  /** The providers of `work.queue` in use here. */
  providers(): QueueProvider[]
  /** POST to a module's service path as this host, vouched (`callModule`). Throws with words. */
  call(module: string, path: string, body: unknown, ms: number): Promise<unknown>
  /** What is seen of the holder now, for `check` (`restartHolder.ts`). Absent: a hold waits for its holder. */
  look?(module: string): Promise<HolderSeen>
  /** When this host started: for `BOOT_WINDOW_MS` from it, not answering counts for nothing. */
  bootAt?: number
  clock?: () => number
  token?: () => string
}

/**
 * The module holding a restart, as this host sees it. `in-hand`: the host is starting, restarting,
 * updating or installing it. `answers`: it answered as itself and says it holds restarts. `silent`:
 * nothing answered as it. The rest are settled: it is not coming back to let the hold go.
 */
export type HolderSeen = 'in-hand' | 'answers' | 'silent' | 'stopped' | 'uninstalled' | 'withdrawn'
type HolderGone = Exclude<HolderSeen, 'in-hand' | 'answers'>

/** A hold let go because its holder is gone: what to restart for, and why, as a sentence begins. */
export interface HoldOver {
  restart: RestartWhy
  why: string
}

const GONE_SAID: Record<HolderGone, string> = {
  silent: 'does not answer',
  stopped: 'stopped',
  uninstalled: 'was uninstalled',
  withdrawn: 'no longer holds restarts',
}

/** Said in the Inbox when a hold was let go: that the restart goes, or why it did not. */
export const overSaid = (over: HoldOver, failed: string | null = null): string =>
  failed === null ? `${over.why}, so the restart goes now.` : `${over.why}, so the restart it held was let go, but Kehikot did not restart. ${failed}`

/** What a held restart is, as the page reads it. */
export interface HeldRestart {
  reason: 'app-update' | 'app-restart'
  version: string | null
  /** The provider's own name, as its descriptor says it. */
  by: string
  ahead: number
  at: number
}

export type HoldAsked = { held: true; restart: HeldRestart } | { held: false; why: string | null }

export class RestartHold {
  #held: (HeldRestart & { token: string; module: string }) | null = null
  /** The run of checks the holder has not answered: the first, and the latest. */
  #silent: { since: number; last: number } | null = null
  #checking = false
  readonly #clock: () => number
  constructor(readonly deps: HoldDeps) {
    this.#clock = deps.clock ?? Date.now
  }

  /** The module holding a restart now: needed while it does. */
  holder(): string | null {
    return this.#held?.module ?? null
  }

  /** The restart held now, without its token; null when none is. */
  state(): HeldRestart | null {
    if (!this.#held) return null
    const { token: _token, module: _module, ...rest } = this.#held
    return rest
  }

  /** The one work queue that is asked: of those that hold restarts, the first by module id. */
  #provider(): { module: string; name: string; hold: string } | null {
    const holding = this.deps.providers().flatMap(({ module, name, descriptor }) => {
      const hold = serviceDescriptor(WORK_QUEUE, descriptor)?.hold
      return hold ? [{ module, name, hold }] : []
    })
    return holding.sort((a, b) => (a.module < b.module ? -1 : 1))[0] ?? null
  }

  /**
   * Ask the work queue to hold this restart behind the runs ahead of it. Not held (go now) when no
   * provider holds, nothing is ahead, or the provider could not be asked; `why` says which.
   */
  async ask(why: { reason: 'app-update' | 'app-restart'; version: string | null; label: string }): Promise<HoldAsked> {
    const provider = this.#provider()
    if (!provider) return { held: false, why: null }
    const token = (this.deps.token ?? (() => randomBytes(18).toString('base64url')))()
    try {
      const got = workHoldResult.safeParse(
        await this.deps.call(provider.module, provider.hold, { token, reason: why.reason, label: why.label.slice(0, LIMITS.TITLE) }, HOLD_ANSWER_MS),
      )
      if (!got.success) return { held: false, why: `${provider.name} answered in a shape Kehikot does not read.` }
      if (!got.data.held) return { held: false, why: got.data.why || null }
      this.#held = { token, module: provider.module, reason: why.reason, version: versionOrNull(why.version), by: provider.name, ahead: got.data.ahead, at: this.#clock() }
      this.#silent = null
      return { held: true, restart: this.state()! }
    } catch (error) {
      return { held: false, why: `${provider.name} could not be asked to hold it (${error instanceof Error ? error.message : String(error)}).` }
    }
  }

  /**
   * `restart.release` from a module's server: only the provider that holds it, with its token. `go`
   * hands back what to restart for; `cancelled` lets it go.
   */
  release(module: string, params: RestartReleaseParams): RestartReleaseResult & { restart?: RestartWhy } {
    const held = this.#held
    if (!held || held.module !== module || held.token !== params.token) return { outcome: 'unknown', why: 'Kehikot holds no restart under that token.' }
    this.#held = null
    if (!params.go) return { outcome: 'cancelled', why: '' }
    return { outcome: 'restarting', why: '', restart: { reason: held.reason, version: held.version } }
  }

  /** "Restart now", or the restart went another way: whatever was held is let go. */
  drop(): HeldRestart | null {
    const was = this.state()
    this.#held = null
    return was
  }

  /**
   * Whether the holder is gone (see "A hold whose holder is gone"): then the hold is let go, and what
   * to restart for is handed back, once. Null when nothing is held, or the hold stands.
   */
  async check(): Promise<HoldOver | null> {
    const held = this.#held
    if (!held || !this.deps.look || this.#checking) return null
    this.#checking = true
    try {
      const seen = await this.deps.look(held.module)
      /* Let go, cancelled, gone past or asked again while the holder was looked at: not this hold's to end. */
      if (this.#held !== held) return null
      const gone = this.#gone(seen)
      if (!gone) return null
      this.#held = null
      return { restart: { reason: held.reason, version: held.version }, why: `${held.by} ${GONE_SAID[gone]}` }
    } finally {
      this.#checking = false
    }
  }

  /** How the holder is gone, by what was just seen and by how long it has not answered; null when it is not. */
  #gone(seen: HolderSeen): HolderGone | null {
    const now = this.#clock()
    const booting = this.deps.bootAt !== undefined && now - this.deps.bootAt <= BOOT_WINDOW_MS
    if (seen === 'silent' && !booting) {
      const since = this.#silent && now - this.#silent.last <= HOLD_GAP_MS ? this.#silent.since : now
      this.#silent = { since, last: now }
      return now - since >= HOLD_GRACE_MS ? 'silent' : null
    }
    this.#silent = null
    return seen === 'in-hand' || seen === 'answers' || seen === 'silent' ? null : seen
  }
}
