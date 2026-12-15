import {
  NOTICE_LIMITS,
  PLACE_FACTS_PARAM,
  noticesMet,
  overlapKey,
  overlapsOf,
  recordedPlaceResult,
  type InboxOverlap,
  type Notice,
  type NoticeMet,
  type NoticeReader,
  type Overlap,
  type SessionAt,
  type SessionFacts,
} from 'kehikot-module-protocol'

import { sessionIdOf } from '../messages/agentMessages.ts'
import { FactsPushes } from './factsPushes.ts'
import { PLACE_PARAM, RECORDED_PLACE_PATH, spaceOfRecord } from '../messages/doorPlaces.ts'

/**
 * What the modules say of the sessions they run (protocol 2.114.0, `facts` beside the recorded place): what
 * a notice is met by, what two sessions share, whether a notice's session works now, and whether it is
 * closed for good. Facts of the moment, in memory only: nothing here is stored, and nothing is guessed. A
 * restarted host knows nothing until it has asked again.
 *
 * ## Who is asked, and how often
 *
 * Only a module that says the board to its sessions (`asksOf`): an older one is asked nothing more than
 * before. Each session at most once in `NOTICE_LIMITS.FACTS_EVERY_MS`, and with `facts=1` (they cost the
 * module a look at git) only while a notice on the board names paths, a branch or refs; otherwise only the
 * sessions that posted are asked, and only whether they are still there. A session that is not running, or
 * whose module says no facts, is asked again after `RESTING_MS`, or once the host hears from it.
 *
 * The answer is the word of the module the token was issued by, asked at its registered address: it says
 * only of its own sessions, and nothing it says here names a notice, a person or another session.
 */

/** How long an answer about a running session counts: two asks missed. */
export const FRESH_MS = 150_000
/** How long a session that does not run, or says no facts, is left alone; and how long that answer counts. */
export const RESTING_MS = 10 * 60_000
/** How long a module gets to answer, its looks at git among it. */
const ASK_MS = 8_000
const ANSWER_MAX = 8 * 1024 * 1024
const AT_ONCE = 8
/** How long one session's work is matched against the board at a time: agents write the patterns and report the files. The rest is matched at the next look. */
export const MATCH_MS = 100

/** A session as its module last said it. */
export interface Known {
  project: number
  token: string
  module: string
  at: number
  /** The module answered at all, and whether it was asked for facts. */
  answered: boolean
  factsAsked: boolean
  /** It has a record of the session. */
  placed: boolean
  session: string | null
  place: NoticeReader['place'] | null
  facts: SessionFacts | null
  /** The host heard from it since. */
  heard?: boolean
}

export interface SessionsDeps {
  /** Whether a module is asked at all: registered here, and it says the board to its sessions. */
  asksOf(module: string): boolean
  originOf(module: string): Promise<string | null>
  nameOf(module: string): string | null
  baseBranch(project: number): string | null
  /** One spelling for a ref of the project, however a module or a notice spells it. */
  spelled(project: number, ref: string): string
  now(): number
  /** Injected by tests: the time spent matching, in ms. */
  spent?: () => number
  fetch?: typeof fetch
  /** Protocol 2.179.0: what the modules pushed of their sessions' moves, shared by every `Sessions` of the host. */
  pushes?: FactsPushes
  /**
   * The board's: a session that works now is asked each `FACTS_EVERY_MS` while a notice names paths, a branch or refs,
   * pushed or not. Its module tells a turn's start and end, not each file it changes on the way, and a notice its work
   * meets is told to it while it works (`tellMet`).
   */
  askWorking?: boolean
}

/** What one ask came to. */
type Said = { answered: false } | { answered: true; closed: boolean; place: NonNullable<ReturnType<typeof recordedPlaceResult.parse>['place']> | null }

export class Sessions {
  readonly #known = new Map<string, Known>()
  readonly #closed = new Set<string>()
  readonly #asked = new Map<string, number>()
  /** Where the next look at a session's work goes on, when the last was cut short. */
  readonly #from = new Map<string, number>()
  /**
   * Protocol 2.179.0: where the pushes stood when each session was last asked (`FactsPushes.seq`). A session whose
   * module pushes is asked when it moved since, and otherwise only after `RESTING_MS`, the safety net; a module that
   * has not pushed is asked as before.
   */
  readonly #askedAt = new Map<string, number>()
  readonly pushes: FactsPushes

  constructor(private readonly deps: SessionsDeps) {
    this.pushes = deps.pushes ?? new FactsPushes()
  }

  /** The host heard from this session just now: it is there, so a resting one is asked at the next look. What its work was stays known. */
  heard(token: string): void {
    this.#closed.delete(token)
    const known = this.#known.get(token)
    if (known) known.heard = true
  }

  /** Protocol 2.179.0: a session's module said its place or facts moved. It is asked at the next look, once. */
  told(module: string, token: string): void {
    this.pushes.told(module, token)
    this.heard(token)
  }

  /** Whether a session's module pushes its moves, and none came since it was last asked: what it said then holds. */
  #holds(known: Known): boolean {
    return this.pushes.pushes(known.module) && !this.pushes.movedSince(known.token, this.#askedAt.get(known.token) ?? -1)
  }

  /** Whether its module said it is closed for good. */
  closed(token: string | null): boolean {
    return token !== null && this.#closed.has(token)
  }

  /** Its module answered that it is not there, not running, or said no facts when asked: not asked again at once. */
  #resting(known: Known): boolean {
    return known.answered && (!known.placed || (known.factsAsked && known.facts?.running !== true))
  }

  /** What is known of a session now: nothing, once what was said is too old. */
  #now(token: string | null): Known | null {
    const known = token === null ? undefined : this.#known.get(token)
    if (!known) return null
    /* A session whose module pushes is told of when it moves: what it last said holds until then, or the safety net. */
    const holds = this.#resting(known) || this.#holds(known)
    return this.deps.now() - known.at <= (holds ? RESTING_MS + FRESH_MS : FRESH_MS) ? known : null
  }

  /** Whether a notice's session is known NOT to work now: idle, not running, not answering. Not known: no. */
  stale(token: string | null): boolean {
    const known = this.#now(token)
    if (!known || known.heard) return false
    return !known.placed || known.facts?.running === false || known.facts?.working === false
  }

  async #ask(module: string, token: string, project: string, facts: boolean): Promise<Said> {
    try {
      const origin = await this.deps.originOf(module)
      if (!origin) return { answered: false }
      const url = `${origin}${RECORDED_PLACE_PATH}?${PLACE_PARAM}=${encodeURIComponent(token)}&project=${encodeURIComponent(project)}${facts ? `&${PLACE_FACTS_PARAM}=1` : ''}`
      const response = await (this.deps.fetch ?? fetch)(url, { signal: AbortSignal.timeout(ASK_MS) })
      const text = response.ok ? await response.text() : ''
      const read = text && text.length <= ANSWER_MAX ? recordedPlaceResult.safeParse(JSON.parse(text)) : null
      if (!read?.success) return { answered: false }
      return { answered: true, closed: read.data.place === null && read.data.closed === true, place: read.data.place }
    } catch {
      return { answered: false }
    }
  }

  /** Whether the session a token names is closed for good, asked of its module now. Not known: no. */
  async closedNow(module: string, token: string, project: string): Promise<boolean> {
    const said = await this.#ask(module, token, project, false)
    if (said.answered && said.closed) this.#closed.add(token)
    return said.answered && said.closed
  }

  /**
   * Ask what is due of these sessions, with their facts or only whether they are there. `at` is told each
   * one's own id, as its module says it now.
   */
  async look(project: { id: number; path: string }, tokens: readonly { token: string; module: string }[], facts: boolean, at: (module: string, token: string, session: string) => void): Promise<void> {
    const now = this.deps.now()
    /* The asks that only the safety net made: what they find moved, no push told. */
    const safety = new Set<string>()
    const due = tokens.filter(({ token, module }) => {
      if (this.#closed.has(token) || !this.deps.asksOf(module)) return false
      const last = this.#asked.get(token)
      /* (a) Never asked: what the host knows of it is nothing, after its own start too. */
      if (last === undefined) return true
      const known = this.#known.get(token)
      const clock = now - last >= (known && this.#resting(known) && !known.heard ? RESTING_MS : NOTICE_LIMITS.FACTS_EVERY_MS)
      /* (b) A module that has not pushed (before protocol 2.179.0, or not yet since this host started): its clock. */
      if (!this.pushes.pushes(module)) return clock
      if (this.pushes.movedSince(token, this.#askedAt.get(token) ?? -1)) return true
      /* Facts are wanted now and were not asked last time: once. */
      if (facts && known && !known.factsAsked) return true
      if (this.deps.askWorking && facts && known?.facts?.working === true) return clock
      /* (c) Nothing moved: only the safety net asks. */
      if (now - last < RESTING_MS) return false
      safety.add(token)
      return true
    })
    for (let i = 0; i < due.length; i += AT_ONCE) {
      await Promise.all(
        due.slice(i, i + AT_ONCE).map(async ({ token, module }) => {
          this.#asked.set(token, now)
          this.#askedAt.set(token, this.pushes.seq())
          const said = await this.#ask(module, token, project.path, facts)
          if (said.answered && said.closed) {
            this.#closed.add(token)
            this.#known.delete(token)
            return
          }
          const place = said.answered ? said.place : null
          const session = place ? sessionIdOf(place.conversation, token) : null
          const was = this.#known.get(token)
          const is: Known = {
            project: project.id,
            token,
            module,
            at: this.deps.now(),
            answered: said.answered,
            factsAsked: facts,
            placed: place !== null,
            session,
            place: place ? { epic: place.epic, parts: place.parts, kehikko: place.kehikko, space: spaceOfRecord(place as Parameters<typeof spaceOfRecord>[0]) } : null,
            facts: place?.facts ?? null,
          }
          this.#known.set(token, is)
          if (safety.has(token) && was && !this.pushes.movedSince(token, this.#askedAt.get(token)!)) {
            const moved = movedUntold(was, is)
            if (moved) this.pushes.caught(module, moved)
          }
          if (session) at(module, token, session)
        }),
      )
    }
    this.#forget(now)
  }

  /** What nobody will ask about again goes. */
  #forget(now: number): void {
    for (const [token, at] of this.#asked) {
      if (now - at <= 2 * RESTING_MS) continue
      this.#asked.delete(token)
      this.#known.delete(token)
      this.#from.delete(token)
      this.#askedAt.delete(token)
      this.pushes.forget(token)
    }
  }

  /* ---- overlaps ---- */

  #at(known: Known): SessionAt {
    return {
      module: known.module,
      session: known.session!,
      name: this.deps.nameOf(known.module) ?? known.module,
      place: known.place,
      facts: known.facts ? this.#spelledFacts(known.project, known.facts) : null,
    }
  }

  #spelledFacts(project: number, facts: SessionFacts): SessionFacts {
    return facts.refs?.length ? { ...facts, refs: facts.refs.map((ref) => this.deps.spelled(project, ref)) } : facts
  }

  /** The sessions of a project whose modules say they run now, one each. */
  running(project: number): SessionAt[] {
    const out = new Map<string, Known>()
    for (const token of this.#known.keys()) {
      const known = this.#now(token)
      if (!known || known.project !== project || known.session === null || known.facts?.running !== true || !this.deps.asksOf(known.module)) continue
      const key = `${known.module}\n${known.session}`
      if ((out.get(key)?.at ?? -1) < known.at) out.set(key, known)
    }
    return [...out.values()].map((known) => this.#at(known))
  }

  /** What one session shares with others that run in its project (`overlapsOf`). */
  overlaps(project: number, you: { module: string; session: string; token: string | null; place: NoticeReader['place'] }): Overlap[] {
    const facts = this.#now(you.token)?.facts ?? null
    const at: SessionAt = { module: you.module, session: you.session, place: you.place, facts: facts ? this.#spelledFacts(project, facts) : null }
    return overlapsOf(at, this.running(project), { baseBranch: this.deps.baseBranch(project) })
  }

  /** Every pair of sessions that share something in a project, once each, seen from outside. */
  pairs(project: number): InboxOverlap[] {
    const running = this.running(project)
    const base = running.length > 1 ? this.deps.baseBranch(project) : null
    const out: InboxOverlap[] = []
    for (const [i, one] of running.entries()) {
      for (const overlap of overlapsOf(one, running.slice(i + 1), { baseBranch: base })) {
        out.push({ ...overlap, one: { module: one.module, session: one.session, name: one.name ?? '' } })
      }
    }
    return out
  }

  /* ---- meeting a notice ---- */

  /** The folders a notice's author works in: what is changed there may be the author's own. */
  #folders(token: string | null): string[] {
    return (this.#now(token)?.facts?.work ?? []).map((one) => one.folder)
  }

  /**
   * The notices a session's work meets now (`noticesMet`), by what its module last said of it. `open`: the
   * notices not said to it yet, each with the token of the session that posted it. At most `MATCH_MS` of
   * matching; the ones not got to are first the next time.
   */
  met(token: string | null, open: readonly { notice: Notice; token: string | null }[]): NoticeMet[] {
    const known = this.#now(token)
    if (!known?.facts || !known.place || known.session === null || !open.length) return []
    const own = new Map(open.map((one) => [one.notice.id, one]))
    const reader: NoticeReader = { module: known.module, session: known.session, place: known.place }
    const facts = this.#spelledFacts(known.project, known.facts)
    const spent = this.deps.spent ?? (() => performance.now())
    const began = spent()
    const out: NoticeMet[] = []
    const first = (this.#from.get(known.token) ?? 0) % open.length
    let looked = 0
    while (looked < open.length) {
      const { notice, token: author } = open[(first + looked) % open.length]!
      const refs = notice.about.refs
      const spelled = refs?.length ? { ...notice, about: { ...notice.about, refs: refs.map((ref) => this.deps.spelled(known.project, ref)) } } : notice
      out.push(...noticesMet([spelled], reader, facts, () => this.#folders(author)))
      looked += 1
      if (spent() - began > MATCH_MS) break
    }
    this.#from.set(known.token, looked < open.length ? first + looked : 0)
    return out.map((one) =>
      one.by === 'ref' ? { ...one, at: own.get(one.id)!.notice.about.refs!.find((ref) => this.deps.spelled(known.project, ref) === one.at) ?? one.at } : one,
    )
  }

  /** Whether a turn of it runs now, by its module's word. */
  working(token: string | null): boolean {
    const facts = this.#now(token)?.facts
    return facts?.running !== false && facts?.working === true
  }

  /** The sessions of a project that work now, for the messages. */
  workers(project: number): { token: string; module: string; session: string }[] {
    return [...this.#known.keys()].flatMap((token) => {
      const known = this.#now(token)
      return known && known.project === project && known.session !== null && this.working(token) ? [{ token, module: known.module, session: known.session }] : []
    })
  }

  /** What a page shows of a project's sessions, as one word: what it is compared by. */
  shown(project: number): string {
    return JSON.stringify(this.pairs(project).map((one) => [one.one.module, one.one.session, overlapKey(one)]))
  }
}

/**
 * What moved between two answers about a session that no push told of, in a few words; null when nothing did. Only what
 * a module tells on a move is compared: its place, whether it runs and works, its folders and branches, its refs. The
 * paths it changed are told at a turn's end, so a file changed by hand between turns is not a module's miss, and what
 * it was warned of is the host's own doing. Two answers that were not both asked with facts compare their place only.
 */
export function movedUntold(was: Pick<Known, 'answered' | 'factsAsked' | 'placed' | 'place' | 'facts'>, is: Pick<Known, 'answered' | 'factsAsked' | 'placed' | 'place' | 'facts'>): string | null {
  if (!was.answered || !is.answered) return null
  if (was.placed !== is.placed) return is.placed ? 'it was placed' : 'its place went'
  if (JSON.stringify(was.place) !== JSON.stringify(is.place)) return 'its place'
  if (!was.factsAsked || !is.factsAsked) return null
  const told = (facts: SessionFacts | null) => ({
    running: facts?.running ?? null,
    working: facts?.working ?? null,
    waits: facts?.waits ?? null,
    work: (facts?.work ?? []).map((one) => [one.folder, (one as { branch?: unknown }).branch ?? null]),
    refs: facts?.refs ?? [],
  })
  const [a, b] = [told(was.facts), told(is.facts)]
  const WORDS = { running: 'whether it runs', working: 'whether it works', waits: 'what it waits for', work: 'its folder or branch', refs: 'its refs' } as const
  for (const key of Object.keys(WORDS) as (keyof typeof WORDS)[]) if (JSON.stringify(a[key]) !== JSON.stringify(b[key])) return WORDS[key]
  return null
}
