import type { Database } from 'bun:sqlite'
import {
  AGENT_TASKS,
  CONVERSATION_MATCHES,
  epicPartsOf,
  CONVERSATIONS_FINDER,
  LIMITS,
  candidatesIn,
  confidentMatch,
  conversationsBringResult,
  serviceDescriptor,
  type AdoptionConversation,
  type ConversationPlace,
  type InboxAdoptResult,
  type InboxAdoptionResult,
  type ServiceProvider,
} from 'kehikot-module-protocol'

import { callModule } from './agentSession.ts'
import {
  adoptedSaid,
  elsewhere,
  placeSaid,
  suggestEpic,
  taskAgentFor,
  toBring,
  untrackedSaid,
  type BroughtOne,
  type EpicForAdoption,
  type RowForAdoption,
  type Suggestion,
  type Unadopted,
} from '../../src/shared/adoption.ts'
import { spaceTree } from '../projects/spaces.ts'
import { isHostQuestion } from '../../src/shared/hostIds.ts'
import { TRACKER_NOTICES_MODULE, type Seen } from '../../src/shared/trackerNotices.ts'
import { kehikkoOfSpace, NO_SPACES, type SpaceKehikot } from '../../src/shared/spaceKehikot.ts'

/**
 * Adopting a tracker item no space names, and the conversations that worked on it (protocol 2.88.0).
 * The rules are `src/shared/adoption.ts`; this reads and writes.
 *
 * ## Adopting is an agent with a skill
 *
 * The host starts nothing to adopt and draws no dialog for it. Any agent conversation, in any of the
 * agent modules, adopts with the host's `/kehikko-adopt` skill (`skills/kehikko-adopt/SKILL.md`): it reads
 * the items no space holds (`unadopted`, the door's `read_unadopted`), places each with `adopt` (the
 * door's `adopt_item`) and asks the person where it is unsure. The Inbox lists the items and says to use
 * the skill (`ADOPT_BY_SKILL`); `inbox.adoptWith` answers with that sentence instead of opening anything.
 *
 * ## Every act is undone with one press
 *
 * What an adopt or an untrack did is kept (`inbox_adoptions`), so the item's line in the Inbox says it,
 * and its Undo (`inbox.undo`, the person's only, from the page) takes it back.
 *
 * ## One writer for each thing it touches
 *
 * The ref goes into the space through `editEpicRef` (the one writer of a space's adopted refs); what
 * is not tracked goes through `TrackerNotices.track`; a conversation's place is written by the agent
 * module that runs it, asked through `conversations.finder`'s `bring` — a compare-and-set, so nothing
 * filed under another place is moved, and an Undo takes back only what is still as it was left.
 *
 * ## Kept
 *
 * In `frame.sqlite`, per project: the last adopt or untrack of each item (`inbox_adoptions`), what it
 * said and what it brought along, so the item can say it and Undo can take it back.
 */

export interface AdoptionDeps {
  db: Database
  /** The tracker notices' record: the item, and "Don't track this". */
  notices: {
    seen(project: number, id: string): Seen | null
    track(project: number, id: string, track: boolean): { rev: number } | null
  }
  /** The Inbox's entry for an item, whoever wrote it: what is acted on is only one the host wrote (`isHostQuestion`). */
  entry(project: number, module: string, id: string): { module: string; id: string; origin: string } | null
  /** The Inbox's open entries of a project: where the items no space holds are read from (`unadopted`). */
  open?(project: number): readonly { module: string; id: string; origin: string; place?: { epic?: string } | null }[]
  /** The folder of a project. */
  pathOf(project: number): string | null
  /** The project's epics, with their parts, refs and the repository their file names. */
  epics(root: string): (EpicForAdoption & { parts: { id: string; name: string }[] })[]
  /** The tracker reading's rows for the project now. */
  rows(root: string): readonly RowForAdoption[]
  /** Write or take back a ref (`editEpicRef`). */
  editRef(root: string, epic: string, ref: string, parts: readonly string[], add: boolean): { outcome: 'changed' | 'unchanged' | 'declined'; why: string }
  /** The modules providing a service now. */
  providers(service: string, root: string): ServiceProvider[]
  /** A module's registered origin. */
  originOf(module: string): Promise<string | null>
  /**
   * The agent modules placed on a kehikko of the project, in order, and its chosen primary (Kehikko
   * settings; null when none). Which of them does a task is `taskAgentFor`.
   */
  agentsOn(project: number, kehikko: string): { agents: string[]; primary: string | null; names?: Readonly<Record<string, string>> }
  /** The modules known to provide `agent.tasks` that are not answering now: they can, once brought up. */
  resting?(): readonly { module: string; name: string }[]
  /**
   * The kehikko a key names; with none, the kehikko of `space` (by its path of ids; none: the root space, the project),
   * else the project's own first one (`kehikkoOf`).
   */
  kehikkoAt?(project: number, key: string | null, space?: readonly string[]): { id: number; key: string; name: string } | null
  /** An epic named one of the project's refs, or stopped: notices again, pages told. */
  changed(project: number): void
  fetch?: typeof fetch
  clock?: () => number
  /** For tests: the time limits (`ADOPTION_LIMITS`). */
  limits?: Partial<typeof ADOPTION_LIMITS>
}

/**
 * How long the finders may take when an item is adopted and the conversations that worked on it are
 * brought along (`adopt`).
 *
 *  - `findMs`: each finder is asked in parallel with the others, and one that has not answered by then
 *    finds nothing.
 *  - `freshMs`: how long a scan's answer is used as it is.
 */
export const ADOPTION_LIMITS = { findMs: 6000, freshMs: 20_000 }

type Candidate = AdoptionConversation & { place: ConversationPlace | null }

/** One scan of the finders for an item: what has come in so far, and whether every finder has answered. */
interface Scan {
  at: number
  done: boolean
  out: Candidate[]
  ended: Promise<void>
}

/** An agent module, as far as choosing one goes. */
interface Agent {
  module: string
  name: string
}

/** One conversation brought along, kept for Undo: who runs it and where it was. */
interface Brought {
  module: string
  program: string
  session: string
  title: string
  outcome: BroughtOne['outcome']
  to: ConversationPlace
}

interface Record_ {
  kind: 'adopt' | 'untrack'
  ref: string
  epic: string | null
  parts: string[]
  brought: Brought[]
  said: string
  undone: boolean
}

const CALL_MS = 8000

export const ADOPTION_SAYS = {
  noItem: 'That names no tracker item Kehikot holds in this project.',
  noProject: 'That names no project of yours.',
  inEpic: 'A space names it already.',
  nothingToUndo: 'There is nothing to undo for that item.',
} as const

export class Adoption {
  readonly #scans = new Map<string, Scan>()
  constructor(private readonly deps: AdoptionDeps) {
    deps.db.exec(`
      create table if not exists inbox_adoptions (
        project integer not null references projects(id) on delete cascade,
        id      text    not null,
        data    text    not null,
        at      integer not null,
        primary key (project, id)
      );
    `)
  }

  #now(): number {
    return (this.deps.clock ?? Date.now)()
  }

  /** The tracker item an act names, when the Inbox's entry for it is one the host wrote; null for any other. */
  #item(project: number, module: string, id: string): Seen | null {
    const entry = this.deps.entry(project, module, id)
    return entry && isHostQuestion(entry, 'adopt') ? this.deps.notices.seen(project, id) : null
  }

  /** Whether an act on an item may be undone: its entry is one the host wrote, or is forgotten and the record is the host's alone. */
  #undoable(project: number, module: string, id: string): boolean {
    if (module !== TRACKER_NOTICES_MODULE) return false
    const entry = this.deps.entry(project, module, id)
    return entry === null || isHostQuestion(entry, 'adopt')
  }

  #record(project: number, id: string): Record_ | null {
    const row = this.deps.db.query<{ data: string }, [number, string]>('select data from inbox_adoptions where project = ? and id = ?').get(project, id)
    if (!row) return null
    try {
      return JSON.parse(row.data) as Record_
    } catch {
      return null
    }
  }

  #keep(project: number, id: string, record: Record_): void {
    this.deps.db
      .query('insert into inbox_adoptions (project, id, data, at) values (?, ?, ?, ?) on conflict (project, id) do update set data = excluded.data, at = excluded.at')
      .run(project, id, JSON.stringify(record), this.#now())
  }

  /** Each item's line: what the last act on it said, and whether it can be undone. */
  afters(project: number): { module: string; id: string; said: string; undo: boolean }[] {
    const out: { module: string; id: string; said: string; undo: boolean }[] = []
    const rows = this.deps.db.query<{ id: string; data: string }, [number]>('select id, data from inbox_adoptions where project = ? order by at desc limit 500').all(project)
    for (const row of rows) {
      try {
        const record = JSON.parse(row.data) as Record_
        out.push({ module: TRACKER_NOTICES_MODULE, id: row.id, said: record.said, undo: !record.undone })
      } catch {
        /* A row that does not read says nothing. */
      }
    }
    return out
  }

  /**
   * The tracker items of a project that no space holds, newest first, with the space the host would
   * suggest for each: the list the `/kehikko-adopt` skill goes through (`read_unadopted`). Only items
   * the host wrote (`isHostQuestion`), whose ref no space names.
   */
  unadopted(project: number): Unadopted[] {
    const root = this.deps.pathOf(project)
    if (!root) return []
    const epics = this.deps.epics(root)
    const open = (this.deps.open?.(project) ?? []).filter((entry) => entry.module === TRACKER_NOTICES_MODULE && isHostQuestion(entry, 'adopt') && !entry.place?.epic)
    return open.flatMap((entry) => {
      const seen = this.deps.notices.seen(project, entry.id)
      if (!seen || seen.epic) return []
      return [
        {
          id: seen.id,
          ref: seen.ref,
          title: seen.title.slice(0, LIMITS.TITLE),
          url: seen.link?.url ?? '',
          repo: seen.link?.repo ?? '',
          host: seen.link?.host ?? '',
          ...(seen.link?.branch ? { branch: seen.link.branch } : {}),
          ...(seen.author ? { author: seen.author.slice(0, LIMITS.TITLE) } : {}),
          suggested: this.#suggest(root, seen, epics),
          at: seen.since ?? seen.at,
        },
      ]
    })
      .sort((a, b) => b.at - a.at)
      .map(({ at: _, ...one }) => one)
  }

  /* ---- finding ---- */

  #limit(name: keyof typeof ADOPTION_LIMITS): number {
    return this.deps.limits?.[name] ?? ADOPTION_LIMITS[name]
  }

  #post(module: string, path: string, body: unknown, ms = CALL_MS): Promise<unknown> {
    return callModule(this.deps, module, path, body, ms)
  }

  /**
   * Every finder's candidates for an item, each with who runs it; a provider that fails or is slower
   * than `findMs` says nothing. The finders are asked IN PARALLEL, once per item for `freshMs`, and
   * this waits at most `wait` ms: `finding` says the scan has not ended, and what came in so far is
   * answered (or the last scan's answer, while a new one runs).
   */
  async #candidates(root: string, seen: Seen, wait: number): Promise<{ found: Candidate[]; finding: boolean }> {
    const key = `${root}\u0000${seen.ref}\u0000${seen.link?.url ?? ''}\u0000${seen.link?.branch ?? ''}`
    const had = this.#scans.get(key)
    const now = this.#now()
    let scan = had
    if (!had || (had.done && now - had.at > this.#limit('freshMs'))) {
      scan = this.#scan(root, seen)
      this.#scans.set(key, scan)
      if (this.#scans.size > 200) this.#scans.delete(this.#scans.keys().next().value!)
    }
    const current = scan!
    if (!current.done && wait > 0) {
      let timer: ReturnType<typeof setTimeout> | undefined
      await Promise.race([current.ended, new Promise<void>((done) => (timer = setTimeout(done, wait)))])
      clearTimeout(timer)
    }
    if (current.done) return { found: current.out, finding: false }
    /* Still finding: the last whole answer when there was one, else what came in so far. */
    return { found: had && had !== current && had.done ? had.out : ranked(current.out), finding: true }
  }

  /** What the last whole scan for an item found, when one is fresh: never asks a finder. */
  #cached(root: string, seen: Seen): Candidate[] {
    const scan = this.#scans.get(`${root}\u0000${seen.ref}\u0000${seen.link?.url ?? ''}\u0000${seen.link?.branch ?? ''}`)
    return scan?.done && this.#now() - scan.at <= this.#limit('freshMs') ? scan.out : []
  }

  #scan(root: string, seen: Seen): Scan {
    const link = seen.link
    const refs = [...new Set([seen.ref, ...(link ? [`${link.host}/${link.repo}${seen.ref.replace(/^[^#!]*/, '')}`] : [])])].slice(0, 8)
    const scan: Scan = { at: this.#now(), done: false, out: [], ended: Promise.resolve() }
    const asks = this.deps.providers(CONVERSATIONS_FINDER, root).map(async (provider) => {
      const finder = serviceDescriptor(CONVERSATIONS_FINDER, provider.descriptor)
      if (!finder) return
      try {
        const body = await this.#post(
          provider.module,
          finder.find,
          {
            project: root,
            refs,
            ...(link?.url ? { url: link.url } : {}),
            ...(link?.branch ? { branch: link.branch } : {}),
            ...(link?.repo ? { repo: link.repo } : {}),
          },
          this.#limit('findMs'),
        )
        for (const one of candidatesIn(body)) {
          scan.out.push({
            module: provider.module,
            program: finder.program,
            session: one.session,
            title: one.title,
            folder: one.folder,
            lastActive: one.lastActive,
            match: one.match,
            reason: one.reason,
            placed: null,
            comes: false,
            place: one.place,
          })
        }
      } catch {
        /* A finder that does not answer, or not in time, finds nothing. */
      }
    })
    scan.ended = Promise.allSettled(asks).then(() => {
      scan.out = ranked(scan.out)
      scan.done = true
    })
    return scan
  }

  /** The kehikko an item is adopted on: the one named, else the space's (none: the root space's), else the project's first. */
  #at(project: number, kehikko: string | null, space?: readonly string[]): { id: number; key: string; name: string } | null {
    return this.deps.kehikkoAt?.(project, kehikko, space) ?? null
  }

  /**
   * Which agent does the task on that kehikko (`taskAgentFor`): its primary, its only agent module, or
   * the one that can; `choose` when two or more can and none is primary. One not running now can too
   * (`resting`): it is brought up when it is started. With NO agent module on the kehikko, the installed
   * ones that can (`placed: false`): never a dead end for want of a container. Nothing at no kehikko.
   */
  taskAgent(project: number, root: string, kehikko: string | null): { agent: Agent | null; choose: Agent[]; update: Agent[]; placed: boolean } | null {
    if (!kehikko) return null
    const named = new Map<string, Agent>()
    for (const one of this.deps.resting?.() ?? []) named.set(one.module, { module: one.module, name: one.name })
    for (const one of this.deps.providers(AGENT_TASKS, root)) named.set(one.module, { module: one.module, name: one.name })
    const able = [...named.keys()]
    const on = this.deps.agentsOn(project, kehikko)
    const placed = on.agents.length > 0
    const pick = placed ? taskAgentFor(on.agents, able, on.primary) : taskAgentFor(able, able, null)
    /* No agent there can: the ones that might after an update (an older version, before `agent.tasks`). */
    const update = !pick.agent && !pick.choose.length ? on.agents.map((module) => ({ module, name: on.names?.[module] ?? module })) : []
    return { agent: pick.agent ? (named.get(pick.agent) ?? null) : null, choose: pick.choose.flatMap((one) => named.get(one) ?? []), update, placed }
  }

  /**
   * `inbox.adoption`: what an older Inbox page reads to offer adopting one item. Asks no finder and no
   * module, and names no agent: adopting is the `/kehikko-adopt` skill's, in any agent conversation.
   */
  async adoption(project: number, module: string, id: string): Promise<InboxAdoptionResult> {
    const empty = (outcome: 'no-such-item' | 'declined', why: string): InboxAdoptionResult => ({
      outcome,
      why,
      item: null,
      epics: [],
      suggested: null,
      conversations: [],
      agent: null,
      proposal: null,
    })
    const root = this.deps.pathOf(project)
    if (!root) return empty('declined', ADOPTION_SAYS.noProject)
    const seen = this.#item(project, module, id)
    if (!seen) return empty('no-such-item', ADOPTION_SAYS.noItem)
    const epics = this.deps.epics(root)
    const titleOf = (slug: string) => epics.find((one) => one.epic === slug)?.title ?? null
    const found = this.#cached(root, seen)
    const comes = new Set(toBring(found).map((one) => `${one.module}|${one.session}`))
    return {
      outcome: 'ok',
      why: '',
      item: {
        ref: seen.ref,
        title: seen.title.slice(0, LIMITS.TITLE),
        url: seen.link?.url ?? '',
        repo: seen.link?.repo ?? '',
        host: seen.link?.host ?? '',
        ...(seen.author ? { author: seen.author.slice(0, LIMITS.TITLE) } : {}),
        ...(seen.link?.branch ? { branch: seen.link.branch } : {}),
      },
      epics: epics.slice(0, 200).map((one) => ({ epic: one.epic, title: one.title.slice(0, LIMITS.TITLE), parts: one.parts.slice(0, LIMITS.PARTS), refs: one.refs.slice(0, 200) })),
      /* The whole tree, so a page can adopt into a space at any depth (protocol 2.89.0). */
      spaces: spaceTree(root),
      suggested: this.#suggest(root, seen, epics),
      conversations: found.map(({ place, ...one }) => ({ ...one, placed: placeSaid(place, titleOf), comes: comes.has(`${one.module}|${one.session}`) })),
      agent: null,
      proposal: null,
    }
  }

  #suggest(root: string, seen: Seen, epics: readonly EpicForAdoption[]): Suggestion | null {
    if (!seen.link) return null
    return suggestEpic({ ref: seen.ref, host: seen.link.host, repo: seen.link.repo, ...(seen.link.branch ? { branch: seen.link.branch } : {}) }, epics, this.deps.rows(root))
  }

  /* ---- the person's acts ---- */

  /**
   * `inbox.adopt`: the ref into the epic and parts, then every conversation that confidently worked on
   * it and is filed under no place brought there by the module that runs it. Reached from the page's
   * `inbox.adopt` (an older Inbox's press) and from the door's `adopt_item` (`/kehikko-adopt`).
   */
  async adopt(
    project: number,
    module: string,
    id: string,
    epic: string,
    parts: readonly string[] | string[],
    kehikko: string | null,
    /** Sessions named to bring along (the adopter's, or the person's), confident or not; never one filed elsewhere. */
    also: readonly string[] = [],
    /**
     * The space to adopt into, at any depth (protocol 2.89.0), by its path of ids; its first id is `epic`.
     * The ref is filed where refs are kept — the top-level space and the space under it that holds the
     * chosen one (`epicPartsOf`) — and the conversations brought are filed under the space itself.
     */
    space: readonly string[] | null = null,
  ): Promise<InboxAdoptResult> {
    const declined = (why: string, outcome: 'declined' | 'no-such-item' = 'declined'): InboxAdoptResult => ({ outcome, said: '', brought: [], why })
    const root = this.deps.pathOf(project)
    if (!root) return declined(ADOPTION_SAYS.noProject)
    const seen = this.#item(project, module, id)
    if (!seen) return declined(ADOPTION_SAYS.noItem, 'no-such-item')
    const epics = this.deps.epics(root)
    const target = epics.find((one) => one.epic === epic)
    if (!target) return declined(`This project has no space ${epic}.`)
    const into = space && space.length && space[0] === epic ? [...space] : null
    if (into) parts = epicPartsOf(into).parts
    const written = this.deps.editRef(root, epic, seen.ref, parts, true)
    if (written.outcome === 'declined') return declined(written.why)

    /* One space has one kehikko: the conversations brought are placed on the kehikko of the space they go to. */
    const placedIn = into ?? (parts.length === 1 ? [epic, parts[0]!] : [epic])
    const to: ConversationPlace = { epic, parts: [...parts], kehikko: this.#at(project, null, placedIn)?.key ?? kehikko, ...(into && into.length > 2 ? { space: into } : {}) }
    const { found } = await this.#candidates(root, seen, this.#limit('findMs') + 500)
    const brought: Brought[] = []
    const bring = async (one: { module: string; session: string; title: string; program: string }) => {
      const provider = this.deps.providers(CONVERSATIONS_FINDER, root).find((p) => p.module === one.module)
      const finder = provider ? serviceDescriptor(CONVERSATIONS_FINDER, provider.descriptor) : null
      if (!finder) return void brought.push({ ...one, outcome: 'failed', to })
      try {
        const got = conversationsBringResult.safeParse(await this.#post(one.module, finder.bring, { project: root, session: one.session, to, from: null }))
        const outcome: Brought['outcome'] = !got.success ? 'failed' : got.data.outcome === 'brought' ? 'brought' : got.data.outcome === 'elsewhere' ? 'elsewhere' : 'failed'
        brought.push({ ...one, outcome, to })
      } catch {
        brought.push({ ...one, outcome: 'failed', to })
      }
    }
    const sure = toBring(found)
    for (const one of found) if (one.place === null && also.includes(one.session) && !sure.includes(one)) sure.push(one)
    await Promise.all(sure.map((one) => bring(one)))
    for (const one of found) if (elsewhere(one, to) && (confidentMatch(one.match) || also.includes(one.session))) brought.push({ module: one.module, program: one.program, session: one.session, title: one.title, outcome: 'elsewhere', to })

    const partNames = parts.map((part) => target.parts.find((one) => one.id === part)?.name ?? part)
    const said = adoptedSaid(target.title, partNames, brought.filter((one) => one.title !== ''))
    this.#keep(project, id, { kind: 'adopt', ref: seen.ref, epic, parts: [...parts], brought, said, undone: false })
    this.deps.changed(project)
    return {
      outcome: 'adopted',
      said,
      brought: brought.filter((one) => one.title !== '').map((one) => ({ session: one.session, title: one.title.slice(0, LIMITS.TITLE), program: one.program, outcome: one.outcome, why: '' })),
      why: '',
    }
  }

  /** `inbox.untrack`: tell nothing more about this item's ref here. */
  untrack(project: number, module: string, id: string): { outcome: 'done' | 'declined'; changed: number; why: string } {
    const seen = this.#item(project, module, id)
    if (!seen) return { outcome: 'declined', changed: 0, why: ADOPTION_SAYS.noItem }
    const out = this.deps.notices.track(project, id, false)
    this.#keep(project, id, { kind: 'untrack', ref: seen.ref, epic: null, parts: [], brought: [], said: untrackedSaid(seen.ref), undone: false })
    this.deps.changed(project)
    return { outcome: 'done', changed: out ? 1 : 0, why: '' }
  }

  /** "Track again", from Settings › Trackers: the item's notice comes back. */
  retrack(project: number, id: string): boolean {
    const out = this.deps.notices.track(project, id, true)
    const record = this.#record(project, id)
    if (record?.kind === 'untrack' && !record.undone) this.#keep(project, id, { ...record, undone: true, said: '' })
    this.deps.changed(project)
    return out !== null
  }

  /**
   * `inbox.undo`: take back the last adopt (the ref, and each conversation brought along, only where it
   * is still as it was left) or untrack.
   */
  async undo(project: number, module: string, id: string): Promise<{ outcome: 'done' | 'declined'; changed: number; why: string }> {
    const root = this.deps.pathOf(project)
    const record = this.#undoable(project, module, id) ? this.#record(project, id) : null
    if (!root || !record || record.undone) return { outcome: 'declined', changed: 0, why: ADOPTION_SAYS.nothingToUndo }
    let changed = 0
    if (record.kind === 'untrack') {
      if (this.deps.notices.track(project, id, true)) changed += 1
    } else if (record.epic) {
      const out = this.deps.editRef(root, record.epic, record.ref, [], false)
      if (out.outcome === 'declined') return { outcome: 'declined', changed: 0, why: out.why }
      if (out.outcome === 'changed') changed += 1
      for (const one of record.brought) {
        if (one.outcome !== 'brought') continue
        const provider = this.deps.providers(CONVERSATIONS_FINDER, root).find((p) => p.module === one.module)
        const finder = provider ? serviceDescriptor(CONVERSATIONS_FINDER, provider.descriptor) : null
        if (!finder) continue
        try {
          const got = conversationsBringResult.safeParse(await this.#post(one.module, finder.bring, { project: root, session: one.session, to: null, from: one.to }))
          if (got.success && got.data.outcome === 'brought') changed += 1
        } catch {
          /* It stays where it was put; said by its own module. */
        }
      }
    }
    this.#keep(project, id, { ...record, undone: true, said: '' })
    this.deps.changed(project)
    return { outcome: 'done', changed, why: '' }
  }

}

/**
 * The kehikko work in `project` is done on: the one named, when it is that project's; with none named, the
 * kehikko of `space` (one space has one kehikko: `kehikkoOfSpace` in `src/shared/spaceKehikot.ts`, by its key;
 * '' is the root space, the project), else the project's own first one, in the person's order. Never a
 * kehikko of another project: its key means nothing there.
 */
export function kehikkoOf(
  canvases: readonly { id: number; key: string | null; name: string; project: number | null }[],
  project: number,
  key: string | null,
  space = '',
  memory: SpaceKehikot = NO_SPACES,
): { id: number; key: string; name: string } | null {
  const own = canvases.filter((one) => one.project === project)
  const keyed = own.map((one) => ({ ...one, key: one.key ?? undefined }))
  const found = key === null ? (kehikkoOfSpace(memory, project, space, keyed) ?? keyed[0]) : keyed.find((one) => one.key === key)
  return found?.key ? { id: found.id, key: found.key, name: found.name } : null
}

/** Strongest match first, then the newest; at most the twenty the page is given. */
function ranked(found: readonly Candidate[]): Candidate[] {
  const rank = (one: Candidate) => CONVERSATION_MATCHES.indexOf(one.match)
  return [...found].sort((a, b) => rank(a) - rank(b) || b.lastActive - a.lastActive).slice(0, 20)
}

