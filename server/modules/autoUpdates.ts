import type { Database } from 'bun:sqlite'

import {
  AUTO_UPDATES_DEFAULT,
  decide,
  isMajor,
  LIVE_LOOK_EVERY_MS,
  RETRY_AFTER_MS,
  type AutoDone,
  type AutoTold,
  type AutoWait,
  type Candidate,
  type Decision,
  type Live,
  type Paused,
  waitSaid,
} from '../../src/shared/autoUpdates.ts'
import { compareReleases, isRelease, releaseVersion } from '../../src/shared/moduleReleases.ts'
import type { PageSays } from '../../src/shared/pageSpare.ts'
import type { Checkout, Reading } from './updatePlaces.ts'

/**
 * "Keep modules up to date automatically": the switch, and the one thing that
 * acts on it. The rule (`decide`) and the words are `src/shared/autoUpdates.ts`.
 *
 * ## No check of its own
 *
 * It never asks the network. It is handed what the checks that already run
 * read — the page's quiet check (`fetch=1&quiet=1`, compare-only), Check now,
 * and the check beside a start (`releaseWait.ts`) — and the copies' own tags
 * at host start (`boot`), which those checks fetched. Putting an update in
 * place is `update()` through the caller (`apply`), the same path as a press:
 * checkout, `bun install --frozen-lockfile`, build.
 *
 * ## When
 *
 * One at a time, in the order found. A module that may not be updated now —
 * on screen, holding sessions — is remembered and decided again whenever the
 * host decides what runs (`moved`): it goes when it is off screen or stopped.
 * A failure is not tried again before the next check (`RETRY_AFTER_MS`).
 *
 * A try that changed nothing — the release's ready-built bundle is not up yet, or its module could
 * not be stopped — is a wait (`Applied`'s `waits`), never an update made: `updated` holds only what
 * happened. With no timer of its own, a release waiting for its bundle is tried again by whatever
 * comes next once it is due (`BUNDLE_ASK_EVERY_MS`): a check, or the host deciding again (`moved`).
 *
 * ## Live sessions
 *
 * A module that can hold live sessions is asked what it holds now (`live`): when its update is found,
 * every `LIVE_LOOK_EVERY_MS` while that waits, and once more right before it would be restarted. With
 * none busy its update goes in. A module on screen without sessions is asked for likewise, of the
 * windows showing it (`page`, `pageSpare.ts`). No module waiting for either, no timer.
 *
 * ## At restart
 *
 * When the host starts, every installed copy whose own tags hold a newer
 * release it can run is put on it before the module is first started (`boot`),
 * so the app's own "Restart to update" brings the waiting modules along.
 */

const KEY = 'module-updates'

export function readAutoUpdates(db: Database): boolean {
  try {
    const row = db.query<{ value: string }, [string]>('select value from settings where key = ?').get(KEY)
    if (!row) return AUTO_UPDATES_DEFAULT
    const stored = JSON.parse(row.value) as unknown
    return typeof stored === 'object' && stored !== null && typeof (stored as { auto?: unknown }).auto === 'boolean'
      ? (stored as { auto: boolean }).auto
      : AUTO_UPDATES_DEFAULT
  } catch {
    return AUTO_UPDATES_DEFAULT
  }
}

export function writeAutoUpdates(db: Database, auto: boolean): void {
  db.exec('create table if not exists settings (key text primary key, value text not null)')
  db.query('insert into settings (key, value) values (?, ?) on conflict (key) do update set value = excluded.value').run(KEY, JSON.stringify({ auto }))
}

/** A change the route takes: `{ auto: boolean }`, or null for anything else. */
export function autoUpdatesChange(body: unknown): boolean | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null
  const auto = (body as { auto?: unknown }).auto
  return typeof auto === 'boolean' ? auto : null
}

/** What the server knows about one module now, beside its reading. Null when it is not registered any more. */
export type Facts = Omit<Candidate, 'on' | 'reading' | 'live' | 'page' | 'failed' | 'paused' | 'checking' | 'now'> & { name: string }

/**
 * What putting one update in place came to. `skipped`: there was nothing to do by then (another update
 * took it). `waits`: nothing changed, and it is not a failure — its bundle is not up yet, to be asked for
 * again at `again`, or its module could not be stopped and the release goes in when it next stops.
 */
export type Applied =
  | { ok: true; checkout: Reading | null }
  | { ok: false; why: string }
  | { ok: 'skipped' }
  | { ok: 'waits'; until: 'bundle'; again: number }
  | { ok: 'waits'; until: 'stopped' }
  /** Somebody came to use it while its new version was being fetched (`mayRestart`). */
  | { ok: 'waits'; until: 'use' }

export interface AutoUpdatesDeps {
  /** The switch, as it is now. */
  on(): boolean
  facts(id: string): Facts | null
  /** Put the update in place: `update()` with the restart rules of a press. */
  apply(id: string): Promise<Applied>
  /** What a restart of it would end now (`liveSessions.ts`); null when that cannot be told. Not given: never told. */
  live?(id: string): Promise<Live | null>
  /** Whether its page may be loaded again now, asked of the windows showing it. Not given: an update waits until it is off screen. */
  page?(id: string): Promise<PageSays | null>
  /** Something a page shows changed: an update began or ended, or a wait. */
  changed(): void
  /** It was moved back to an older release on its own (`back` in `moduleReleases.ts`): said in the Inbox. */
  steppedBack?(id: string, name: string, to: string): void
  log(line: string): void
  now?(): number
  /**
   * How many updates go at once: different copies, different folders, so nothing of one waits for
   * another — a build waits its turn in `moduleBuilds.ts` either way. One unless said.
   */
  atOnce?: number
}

/** How many finished updates are said in the Updates menu. */
const UPDATED_KEPT = 20

/** Whether a move is to an older release. */
function isBack(from: string | null, to: string): boolean {
  return from !== null && isRelease(from) && isRelease(to) && compareReleases(to, from) < 0
}

export class AutoUpdates {
  readonly #deps: AutoUpdatesDeps
  readonly #now: () => number
  /** The last reading of each installed copy a check handed in. */
  #readings = new Map<string, Checkout>()
  #waiting = new Map<string, AutoWait>()
  #failed = new Map<string, { target: string; at: number; why: string }>()
  #paused = new Map<string, Paused>()
  /** What each module last said a restart would end. Kept while its update waits for that, for the words. */
  #live = new Map<string, Live>()
  /** What the windows showing each module last said of its page, kept like `#live`. */
  #page = new Map<string, PageSays>()
  #lookAgain: ReturnType<typeof setTimeout> | null = null
  #updated: AutoDone[] = []
  #queue: string[] = []
  #running = new Set<string>()
  #draining: Promise<void> | null = null
  /** How many updates ended here, and which of them each copy's last one was (`mark`). */
  #ends = 0
  #endOf = new Map<string, number>()

  constructor(deps: AutoUpdatesDeps) {
    this.#deps = deps
    this.#now = deps.now ?? Date.now
  }

  /** Where this is before a check reads the copies: what `found` is given with what it read. */
  mark(): number {
    return this.#ends
  }

  /**
   * A check read these copies: decide each, and take what may be taken now. A copy its update had in hand
   * while it was read, or that was updated since the check began (`mark`), is left as that update left it:
   * half of an update read as a whole one, the copy moved and its module not up yet, took away what was
   * said of the failure that followed.
   */
  found(readings: readonly Reading[], since = this.mark()): Promise<void> {
    for (const reading of readings) {
      if ('error' in reading) continue
      if (this.#running.has(reading.id) || (this.#endOf.get(reading.id) ?? 0) > since) continue
      this.#readings.set(reading.id, reading)
      this.#decide(reading.id, true)
    }
    return this.#drainAndLook()
  }

  /** Ask every module whose update waits for its sessions or its page how that stands now, and take those that may go. */
  async look(): Promise<void> {
    const waits = this.#waitsForLook()
    await Promise.all(waits.map((id) => this.#ask(id)))
    for (const id of waits) if (this.#waiting.has(id)) this.#decide(id, false)
    await this.#drain()
    this.#lookLater()
  }

  /** What its update would wait for and can be asked: its sessions, or its page on screen. */
  #asks(id: string): 'live' | 'page' | null {
    const facts = this.#deps.facts(id)
    if (!facts || !facts.running || facts.kept) return null
    if (facts.holdsShells) return this.#deps.live ? 'live' : null
    return facts.onScreen && this.#deps.page ? 'page' : null
  }

  async #ask(id: string): Promise<void> {
    const which = this.#asks(id)
    const live = which === 'live' ? ((await this.#deps.live!(id).catch(() => null)) ?? null) : null
    const page = which === 'page' ? ((await this.#deps.page!(id).catch(() => null)) ?? null) : null
    if (live) this.#live.set(id, live)
    else this.#live.delete(id)
    if (page) this.#page.set(id, page)
    else this.#page.delete(id)
  }

  /**
   * Whether an update being put in place may still restart its module: asked once its new version is
   * ready, which can be a minute after it was decided. A module off screen or not running may.
   */
  async mayRestart(id: string): Promise<boolean> {
    const facts = this.#deps.facts(id)
    if (!facts || !facts.running) return true
    await this.#ask(id)
    if (facts.holdsShells) return !this.#deps.live || this.#live.get(id)?.busy === 0
    return !this.#deps.page || !this.#deps.facts(id)?.onScreen || this.#page.get(id) === 'spare'
  }

  #waitsForLook(): string[] {
    const asked = (id: string, wait: AutoWait) => (wait.until === 'off-screen' || (wait.until === 'stopped' && wait.shells === true)) && this.#asks(id) !== null
    return [...this.#waiting].filter(([id, wait]) => !this.pending(id) && asked(id, wait)).map(([id]) => id)
  }

  async #drainAndLook(): Promise<void> {
    await Promise.all([this.#drain(), this.look()])
  }

  #lookLater(): void {
    if (this.#lookAgain !== null || !this.#waitsForLook().length) return
    // kehikot-polling: allow looks again for a live module that waits for an update, only while one waits
    this.#lookAgain = setTimeout(() => {
      this.#lookAgain = null
      void this.look()
    }, LIVE_LOOK_EVERY_MS)
    this.#lookAgain.unref?.()
  }

  /**
   * The host decided again what runs (a sweep, a kehikko opened or left, a
   * module stopped): what was waiting to be off screen or stopped may go now.
   * Local and synchronous up to the start of an update.
   */
  moved(): Promise<void> {
    if (!this.#waiting.size) return this.#draining ?? Promise.resolve()
    for (const id of [...this.#waiting.keys()]) this.#decide(id, false)
    return this.#drain()
  }

  /** The switch was turned: on, what the last checks found is decided again; off, nothing waits. */
  turned(on: boolean): Promise<void> {
    if (!on) {
      this.#waiting.clear()
      this.#queue = []
      this.#deps.changed()
      return this.#draining ?? Promise.resolve()
    }
    for (const id of this.#readings.keys()) this.#decide(id, true)
    this.#deps.changed()
    return this.#drainAndLook()
  }

  /** Queued or being put in place: the module is not to be started meanwhile. */
  pending(id: string): boolean {
    return this.#running.has(id) || this.#queue.includes(id)
  }

  /** Why one module's update waits, if it does. */
  waiting(id: string): AutoWait | null {
    return this.#waiting.get(id) ?? null
  }

  said(): AutoTold {
    return { on: this.#deps.on(), waiting: Object.fromEntries(this.#waiting), updated: [...this.#updated] }
  }

  /** A person's own update finished on it: what was read before it, and any wait, is out of date. */
  settled(id: string): void {
    this.#forget(id)
    if (this.#waiting.delete(id)) this.#deps.changed()
  }

  /**
   * A release went in outside this queue, while its module was stopped (`level` in
   * `supervisor/moduleUpdate.ts`): said beside the updates this made — with the switch off, only
   * a step back, which the Inbox is told too.
   */
  landed(id: string, name: string, from: string | null, to: string): void {
    this.#forget(id)
    this.#waiting.delete(id)
    if (this.#deps.on() || isBack(from, to)) this.#done(id, name, from, to)
    this.#deps.changed()
  }

  /** What was read and tried before a copy moved is out of date. */
  #forget(id: string): void {
    this.#readings.delete(id)
    this.#failed.delete(id)
    this.#paused.delete(id)
    this.#live.delete(id)
    this.#page.delete(id)
  }

  #done(id: string, name: string, from: string | null, to: string): void {
    const back = isBack(from, to)
    const version = releaseVersion(to)
    /* One row per module and version, whichever way it landed. */
    this.#updated = this.#updated.filter((one) => one.id !== id || one.to !== version)
    this.#updated.unshift({
      id,
      name,
      from: from ? releaseVersion(from) : null,
      to: version,
      at: new Date(this.#now()).toISOString(),
      major: isMajor(from, to),
      ...(back ? { back: true } : {}),
    })
    this.#updated.length = Math.min(this.#updated.length, UPDATED_KEPT)
    if (back) this.#deps.steppedBack?.(id, name, to)
  }

  /** Modules no longer registered are forgotten. */
  forgetAllBut(ids: Iterable<string>): void {
    const keep = new Set(ids)
    for (const map of [this.#readings, this.#waiting, this.#failed, this.#paused, this.#live, this.#page] as Map<string, unknown>[]) {
      for (const id of [...map.keys()]) if (!keep.has(id)) map.delete(id)
    }
  }

  #candidate(id: string, checking: boolean): { decision: Decision; name: string } | null {
    const facts = this.#deps.facts(id)
    const reading = this.#readings.get(id) ?? null
    if (!facts) return null
    const { name, ...rest } = facts
    const decision = decide({
      ...rest,
      on: this.#deps.on(),
      reading,
      failed: this.#failed.get(id) ?? null,
      paused: this.#paused.get(id) ?? null,
      live: this.#live.get(id) ?? null,
      page: this.#page.get(id) ?? null,
      checking,
      now: this.#now(),
    })
    return { decision, name }
  }

  #decide(id: string, checking: boolean): void {
    if (this.pending(id)) return
    const was = this.#waiting.get(id)
    const got = this.#candidate(id, checking)
    const decision = got?.decision ?? { do: 'nothing' as const }
    if (decision.do === 'now') {
      this.#waiting.delete(id)
      this.#queue.push(id)
    } else if (decision.do === 'wait') {
      const { do: _do, ...wait } = decision
      this.#waiting.set(id, wait)
      if (!was || was.until !== wait.until || was.target !== wait.target || !was.live !== !wait.live || was.page !== wait.page) {
        if (got) this.#deps.log(`kehikko: ${id} has ${wait.target ?? 'a newer release'} — not updated automatically yet: ${waitSaid(got.name, wait)}`)
      }
    } else this.#waiting.delete(id)
    if (JSON.stringify(was ?? null) !== JSON.stringify(this.#waiting.get(id) ?? null)) this.#deps.changed()
  }

  #drain(): Promise<void> {
    if (this.#draining) return this.#draining
    if (!this.#queue.length) return Promise.resolve()
    /* In the order queued: at host start the modules on screen are read, and so queued, first. */
    const worker = async () => {
      while (this.#queue.length) {
        const id = this.#queue.shift()!
        this.#running.add(id)
        try {
          await this.#one(id)
        } finally {
          this.#running.delete(id)
          this.#endOf.set(id, (this.#ends += 1))
        }
      }
    }
    const workers = Math.max(1, Math.floor(this.#deps.atOnce ?? 1))
    this.#draining = (async () => {
      try {
        await Promise.all(Array.from({ length: workers }, worker))
      } finally {
        this.#draining = null
        /* One found busy right before its restart waits again. */
        this.#lookLater()
      }
    })()
    return this.#draining
  }

  async #one(id: string): Promise<void> {
    /* Decided again from what is true now: it may have come on screen, or a person may be updating it.
       Still as the check that queued it, which already judged a failure due again. A turn may have
       begun since its sessions were looked at: asked once more, as late as can be. */
    if (this.#asks(id)) await this.#ask(id)
    const got = this.#candidate(id, true)
    if (!got) return
    if (got.decision.do !== 'now') {
      if (got.decision.do === 'wait') {
        const { do: _do, ...wait } = got.decision
        this.#waiting.set(id, wait)
        this.#deps.changed()
      }
      return
    }
    const reading = this.#readings.get(id)!
    this.#live.delete(id)
    this.#page.delete(id)
    const from = reading.release?.installed ?? null
    const target = got.decision.target
    this.#deps.log(`kehikko: updating ${id} to ${target} automatically`)
    this.#deps.changed()
    const applied = await this.#deps.apply(id).catch((error: unknown): Applied => ({ ok: false, why: String(error) }))
    if (applied.ok === 'skipped') {
      this.#readings.delete(id)
    } else if (applied.ok === 'waits' && applied.until === 'use') {
      /* Decided again from what was just asked; asked again in a minute (`#lookLater`). */
      const again = this.#candidate(id, false)?.decision
      if (again?.do === 'wait') {
        const { do: _do, ...wait } = again
        this.#waiting.set(id, wait)
      } else this.#waiting.set(id, { until: 'off-screen', target, detail: null, page: 'in-use', major: isMajor(from, target) })
      this.#deps.log(`kehikko: ${id} came into use while ${target} was being fetched — not updated automatically yet`)
    } else if (applied.ok === 'waits') {
      this.#failed.delete(id)
      this.#paused.set(id, { target, until: applied.until, again: applied.until === 'bundle' ? applied.again : this.#now() + RETRY_AFTER_MS })
      this.#waiting.set(id, { until: applied.until, target, detail: null, major: isMajor(from, target) })
    } else if (applied.ok) {
      this.#failed.delete(id)
      this.#paused.delete(id)
      if (applied.checkout && !('error' in applied.checkout)) this.#readings.set(id, applied.checkout)
      else this.#readings.delete(id)
      this.#done(id, got.name, from, target)
    } else {
      this.#failed.set(id, { target, at: this.#now(), why: applied.why })
      this.#waiting.set(id, { until: 'retry', target, detail: applied.why, major: isMajor(from, target) })
      this.#deps.log(`kehikko: could not update ${id} to ${target} automatically: ${applied.why} — tried again at the next check`)
    }
    this.#deps.changed()
  }
}
