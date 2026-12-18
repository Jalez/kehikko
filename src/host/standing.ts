import type { RestartState } from './restartModule.ts'
import { buildIsStale, type Build, type ModuleCondition } from 'kehikot-module-protocol'

/**
 * What a container shows, decided in one place.
 *
 * Two things know something about a module: the host's server, which asked its
 * address (`Presence`), and the conversation with its framed page (`Found`).
 * The container body and the frames layer both have to act on the same answer —
 * a page drawn while the cover is also up, or neither, is the white rectangle
 * this exists to prevent — so both call `showing` and neither decides alone.
 *
 * Three answers:
 *
 *  - `page`: the module's page is ready and is what the container shows.
 *  - `cover`: it is not ready YET, and that ends on its own. One calm panel for
 *    every such moment (`ModuleCover`), with a sentence saying which.
 *  - `notice`: it is not ready and nothing is on its way. `ConditionPanel`, with
 *    the sentence and, for a module that is not running, the button.
 */

/** Every not-ready moment that ends on its own. */
export type Waiting = 'starting' | 'installing' | 'updating' | 'restarting' | 'loading'

export type Showing =
  | { kind: 'page' }
  /** `label` (protocol 2.84.0): the module's own words for a `loading` cover, "Loading the plan…". */
  /**
   * `connecting`: a `loading` cover whose module's server answers while its page has not said
   * `ready` yet. Said "Connecting…" (`coverSentence`); the module's own words still win.
   */
  | { kind: 'cover'; state: Waiting; label?: string; connecting?: true }
  | {
    kind: 'notice'
    condition: ModuleCondition
    asleep: boolean
    line: string
    restartFailed?: string[]
    /** The page's own stack, when it said why it failed (`Found.more`): under "Show details". */
    more?: string
    /** The module's server answers and its page does not: what the frame found, not the sweep. */
    page?: true
  }

/** What the host's server said about the module. */
export interface Said {
  condition: ModuleCondition
  lifecycle?: 'starting' | 'installing' | 'updating' | 'restarting' | 'asleep'
  line: string
}

/** What the conversation with the framed page found, or undefined while it has not answered. */
export interface Found {
  condition: ModuleCondition
  line: string | null
  /**
   * The first lines of the stack of the error the page said it failed with
   * (protocol 2.59.0, `kehikot.page.error`), when it said one. Text.
   */
  more?: string | null
  /**
   * The page that answered was served by a process that is no longer the one
   * answering at the module's address (`isStale`), and the host is replacing
   * it. Covered as `restarting` until the new document answers.
   */
  stale?: boolean
  /**
   * The page answered with `hold: true` (protocol 2.70.0) and has not said it
   * is drawn: covered as `loading` until `kehikot.drawn`, or until the host
   * stops waiting (`HOLD_COVER_MS`, in `Conversation`).
   */
  held?: boolean
  /**
   * What the held cover says, in the module's own words (protocol 2.84.0,
   * `ready.label` or `kehikot.loading`). Text, never markup.
   */
  label?: string | null
}

/**
 * `asked` is whether the server has been asked what is running SINCE it was
 * told which kehikko this page has open. It starts a module because a kehikko
 * that has it is open, so before that an answer of "not running" may only mean
 * "not asked for yet" — and drawing it was a notice with a Start button, for a
 * tenth of a second, on every load of a kehikko whose module was not running.
 * Until then such a module is covered as loading, and the next answer says
 * `starting`, or says the notice was right.
 */
export function showing(said: Said, found: Found | undefined, asked = true, restart?: RestartState): Showing {
  /* A restart a person asked for, in hand: the same cover the host's own restart draws. */
  if (restart?.kind === 'restarting') return { kind: 'cover', state: 'restarting' }
  /* The host is doing something to the program that ends on its own. This
     wins over a page that is still answering: it is about to be replaced. */
  if (said.lifecycle && said.lifecycle !== 'asleep') return { kind: 'cover', state: said.lifecycle }
  /* One that did not bring the module back, while it still does not answer: the reason, and Retry. */
  if (restart?.kind === 'failed' && said.condition !== 'ready') {
    return { kind: 'notice', condition: said.condition, asleep: false, line: restart.why, restartFailed: restart.detail }
  }
  if (!asked && said.condition === 'silent') return { kind: 'cover', state: 'loading' }
  /* Nothing serves the module, so there is no page whatever a conversation
     last heard. Believing the conversation here left a container green over a
     page whose server had gone. */
  if (said.condition !== 'ready') {
    return { kind: 'notice', condition: said.condition, asleep: said.lifecycle === 'asleep', line: said.line }
  }
  if (!found) return { kind: 'cover', state: 'loading', connecting: true }
  if (found.condition === 'ready') {
    if (found.stale) return { kind: 'cover', state: 'restarting' }
    if (!found.held) return { kind: 'page' }
    return found.label ? { kind: 'cover', state: 'loading', label: found.label } : { kind: 'cover', state: 'loading' }
  }
  return { kind: 'notice', condition: found.condition, asleep: false, line: found.line ?? said.line, page: true, ...(found.more ? { more: found.more } : {}) }
}

/**
 * What a notice says, shows under it, and offers to press.
 *
 * `start` for a module that is not running. Not for one whose manifest this
 * host refused (`Presence.refused`): it IS running, starting it again serves
 * the same manifest, and the press led back to the same notice. What changes
 * it is updating the module, so the sentence ends the way its row in the
 * modules list does (`attention` in `moduleMenu.ts`) and the press is the
 * updates panel. Nothing the program printed goes under a refusal: the log
 * says it started, which is not in question — the sentence has the detail.
 *
 * Nothing for a module that is running and busy (`Presence.busy`): its sentence
 * says "busy, not stopped", it comes back by itself, and Start would start what
 * is already running. A person who wants it restarted has the Container menu's
 * Restart, which asks for a second press.
 */
export function noticeOf(
  notice: Extract<Showing, { kind: 'notice' }>,
  presence: { refused?: true; remedy?: true; busy?: true; detail?: string[]; fit?: NoticeFit; again?: number },
): {
  line: string
  /** Above the line, for a module that does not fit: "Monitor needs a newer Kehikot". */
  title?: string
  detail?: string[]
  offer: 'start' | 'update' | 'retry-restart' | 'restart' | null
  /** "Reload page" beside the offer: the frame gets a new document from the server that answers. */
  reload?: true
  /** The fit's button: "Update Kehikot", or "Update <Module>" with `module` set to open its row. */
  fix?: { label: string; module?: true }
  /** The page's own stack, behind "Show details", for a page that said why it failed. */
  more?: string
  /** When the host starts it again by itself: Start is then "start now", for who will not wait. */
  again?: number
} {
  /* A restart that did not bring it back: what it printed last, and the same press again. */
  if (notice.restartFailed) return { line: notice.line, detail: notice.restartFailed, offer: 'retry-restart' }
  /* The module and this Kehikot do not fit, and the protocol says which side
     is behind (`fitOf`): its title, its one line, and the update that changes
     it. No start: the program is running, and starting it again changes nothing. */
  if (notice.condition === 'incompatible' && presence.fit) {
    const fit = presence.fit
    return {
      title: fit.title,
      line: fit.line,
      offer: null,
      fix: fit.kind === 'host-too-old' ? { label: fit.action } : { label: fit.action, module: true },
    }
  }
  if (notice.condition !== 'silent') return { line: notice.line, detail: presence.detail, offer: null }
  /* The page said why it did not answer: its stack goes behind "Show details". */
  const more = notice.more ? { more: notice.more } : {}
  if (presence.refused) return { line: `${notice.line} Update the module to use it.`, offer: 'update', ...more }
  if (presence.remedy) return { line: notice.line, offer: null, ...more }
  if (presence.busy) return { line: notice.line, offer: null, ...more }
  /* The server answers and its page went silent or failed: a new document, or the module restarted
     by the host that started it. Not Start: something is running, and it is not a start it needs. */
  if (notice.page) return { line: notice.line, offer: 'restart', reload: true, ...more }
  /* The host is bringing it back by itself (`Recovery`): said, and Start is only "now". */
  const again = presence.again !== undefined ? { again: presence.again } : {}
  return { line: notice.line, detail: presence.detail, offer: 'start', ...more, ...again }
}

/** What `noticeOf` reads of a presence's fit (`Presence.fit`). */
export interface NoticeFit {
  kind: 'host-too-old' | 'module-too-old'
  title: string
  line: string
  action: string
}

/**
 * Which modules are now served by a process the host started since the page
 * last saw them ready.
 *
 * A restart can be over in half a second, with no answer in between that said
 * the module was not running — so the frame is never unmounted, and what is
 * still in it is the document the OLD server sent. Showing that again when the
 * cover comes off is the stale page for a moment and then an uncovered reload.
 * Each id `seen` returns gets a new document instead (`Framing.generation`),
 * which is covered as loading until it answers.
 *
 * `run` is when the host started the process that is there (`Presence.run`),
 * absent for one it did not start. Only a module that is ready with nothing in
 * hand is looked at, so the new document is asked of a server that answers.
 * A run that goes away — the host itself restarted and holds nothing — is not
 * a restart of the module, and reloads nothing.
 *
 * And a module that comes back after a reading said it was not answering —
 * the app starting, a frame loaded before its module listened — gets a new
 * document when its page is not answering, as does one registered at another
 * address. Debounced (`RELOAD_CALM_MS`).
 */
export class Runs {
  #settled = new Map<string, { run: number | undefined; at: string | undefined; down: boolean }>()
  /* When each module's frame was last given a new document, and the ones owed one after the calm. */
  #reloaded = new Map<string, number>()
  #owed = new Set<string>()

  constructor(
    private readonly now: () => number = Date.now,
    private readonly calm: number = RELOAD_CALM_MS,
  ) {}

  /**
   * `answering`: whether the module's page is answering now. A module that
   * comes back on the same process is reloaded only when its page is not — it
   * was very likely loaded while nothing listened, and given the proxy's
   * refusal; a page that answers lost nothing.
   */
  seen(
    presences: readonly { id: string; condition: ModuleCondition; lifecycle?: Said['lifecycle']; run?: number; at?: string }[],
    answering: (id: string) => boolean = () => false,
  ): string[] {
    const again = new Set<string>()
    const now = this.now()
    for (const one of presences) {
      const was = this.#settled.get(one.id)
      if (one.condition !== 'ready') {
        if (was) was.down = true
        else this.#settled.set(one.id, { run: one.run, at: one.at, down: true })
        continue
      }
      if (one.lifecycle) continue
      if (was) {
        /* Another process of the host's, or the same module at another address: the old document is the old server's. */
        const moved = (one.run !== undefined && was.run !== one.run) || (one.at !== undefined && was.at !== undefined && was.at !== one.at)
        /* Back from not answering, and its page never heard from it. */
        const back = was.down && !answering(one.id)
        if (moved || back) again.add(one.id)
      }
      this.#settled.set(one.id, { run: one.run, at: one.at, down: false })
    }
    for (const id of this.#owed) again.add(id)
    const out: string[] = []
    for (const id of again) {
      const last = this.#reloaded.get(id)
      /* Not in a loop: one new document per calm, and one owed after it. */
      if (last !== undefined && now - last < this.calm) {
        this.#owed.add(id)
        continue
      }
      this.#owed.delete(id)
      this.#reloaded.set(id, now)
      out.push(id)
    }
    return out
  }
}

/**
 * How long after giving a module's frame a new document another is held back
 * (`Runs`): a module that is starting answers, drops and answers again, and its
 * page must not be reloaded on every reading.
 */
export const RELOAD_CALM_MS = 5_000

/** The sentence under the mark, one per state, in plain words. */
export const COVER_WORDS: Record<Waiting, string> = {
  starting: 'Starting…',
  installing: 'Installing what it needs — the first time takes a minute',
  updating: 'Updating — restarting on the new code…',
  restarting: 'Restarting…',
  loading: 'Loading…',
}

/** A `loading` cover whose module's server answers and whose page has not said `ready` yet. */
export const CONNECTING = 'Connecting…'

/**
 * The sentence a cover says. `loading` is the module's own words when it gave
 * some (protocol 2.84.0), else "Connecting…" while the page has not answered its server's
 * greeting, else "Loading <module>…" — a cover names whose page
 * is coming, beside that module's icon. The rest are the host's own doing, and
 * say what it is doing.
 */
export function coverSentence(state: Waiting, name: string, label?: string | null, connecting?: boolean): string {
  if (state !== 'loading') return COVER_WORDS[state]
  return label?.trim() || (connecting ? CONNECTING : `Loading ${name}…`)
}

/**
 * Whether a framed page is older than the server now answering for its module.
 *
 * THE SEAM, page side (the server's is `Staleness` in `server/modules/stale.ts`).
 * `page` is the build the page announced in `kehikot.ready` — the process that
 * served it — and `server` is the build the module's server states now, as the
 * last sweep read it. The protocol's `buildIsStale` says whether they are two
 * processes; a module that states no build on either side is `unknown` there
 * and never stale here.
 *
 * One thing is added to that comparison: the server's process must be the
 * LATER one. A page that reloaded itself onto a restarted server announces the
 * new build before this host has swept again, and for that moment the "server"
 * in hand is the old process — the page is ahead of the registry, not behind
 * its server (`registryBehind`), and replacing it would reload a page that had
 * just recovered.
 */
export function isStale(page: Build | null | undefined, server: Build | null | undefined): boolean {
  if (!page || !server || !buildIsStale(page, server)) return false
  return later(server, page)
}

/** The page was served by a process newer than the one the registry last read: look again. */
export function registryBehind(page: Build | null | undefined, server: Build | null | undefined): boolean {
  if (!page || !server || !buildIsStale(page, server)) return false
  return !later(server, page)
}

/** Whether `a`'s process started after `b`'s. Unreadable times fall back to the strings, which are ISO. */
function later(a: Build, b: Build): boolean {
  const [at, bt] = [Date.parse(a.started), Date.parse(b.started)]
  return Number.isNaN(at) || Number.isNaN(bt) ? a.started > b.started : at > bt
}

/**
 * Which stale pages the host replaces, and when it stops trying.
 *
 * A stale page gets a new document (`Framing.generation`), once per server
 * process: `take` says yes the first time a page is found stale against that
 * process and no after. A page built on the protocol's plumbing reloads itself
 * when it notices, and Vite's client reloads it sooner still; this is for the
 * page that does neither, and whichever comes first, the cover is the same.
 *
 * `stale` is what the container draws from, and it gives up where `take`
 * already has: a NEW document that still announces another process than the
 * one answering — a cached page, a proxy — is shown as it is rather than
 * covered for good, since there is nothing more this host would do about it.
 */
export class Replacing {
  #taken = new Map<string, { server: string; page: string }>()

  stale(id: string, page: Build | null | undefined, server: Build | null | undefined): boolean {
    if (!isStale(page, server)) return false
    const taken = this.#taken.get(id)
    return !(taken && taken.server === server!.started && taken.page !== page!.started)
  }

  /** Whether to give this module's frame a new document now. True once per server process. */
  take(id: string, page: Build | null | undefined, server: Build | null | undefined): boolean {
    if (!isStale(page, server)) return false
    if (this.#taken.get(id)?.server === server!.started) return false
    this.#taken.set(id, { server: server!.started, page: page!.started })
    return true
  }
}

/**
 * How long a page that reloads in place has to answer before the cover goes
 * back up.
 *
 * A Vite full reload of a running module is answered in well under this (the
 * `ready` follows the frame's `load` by a few milliseconds, because a module's
 * script has run by the time `load` fires), so it shows no cover at all. A
 * reload onto a server that is slow or still coming back passes it, and the
 * cover says "Loading…" instead of an empty frame.
 */
export const RELOAD_GRACE_MS = 250

/**
 * When the cover is armed, and when it is let go.
 *
 * `drop` forgets what the conversation had found for a module, which is what
 * puts the cover up (`showing` with nothing found). Told three things by the
 * frame and the conversation:
 *
 *  - `mounted`: a new document is being loaded from nothing — the first load,
 *    or the module came back after its server went away. Armed at once.
 *  - `loaded`: the frame's `load` fired; the host has greeted. Armed after the
 *    grace, unless `answered` comes first.
 *  - `answered`: the page said `ready`. Whatever was pending is let go.
 *  - `unmounted`: the frame went away. Forgotten at once, with nothing pending.
 *
 * The timer is injected so the arming is tested without waiting.
 */
export class Covers {
  #pending = new Map<string, unknown>()

  constructor(
    private readonly drop: (id: string) => void,
    private readonly grace: number = RELOAD_GRACE_MS,
    private readonly after: (ms: number, run: () => void) => unknown = (ms, run) => setTimeout(run, ms),
    private readonly cancel: (timer: unknown) => void = (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
  ) {}

  mounted(id: string): void {
    this.#let(id)
    this.drop(id)
  }

  loaded(id: string): void {
    this.#let(id)
    this.#pending.set(
      id,
      this.after(this.grace, () => {
        this.#pending.delete(id)
        this.drop(id)
      }),
    )
  }

  answered(id: string): void {
    this.#let(id)
  }

  /**
   * The frame is gone, and what its page had said goes with it. Otherwise the
   * module coming back is drawn for one render as the page it used to be —
   * over a document that has not loaded — before `mounted` covers it.
   */
  unmounted(id: string): void {
    this.#let(id)
    this.drop(id)
  }

  #let(id: string): void {
    if (!this.#pending.has(id)) return
    this.cancel(this.#pending.get(id))
    this.#pending.delete(id)
  }
}
