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
  type TasksReportParams,
} from 'kehikot-module-protocol'

import { AdoptRuns, type RunRecord } from './adoptRuns.ts'
import { AdoptTasks, STARTING_MOST_MS } from './adoptTasks.ts'
import { callModule, type AcceptedTasks } from './agentSession.ts'
import {
  adoptPrompt,
  adoptedSaid,
  elsewhere,
  placeSaid,
  suggestEpic,
  taskAfter,
  taskAgentFor,
  toBring,
  untrackedSaid,
  type AdoptTask,
  type AdoptionExtras,
  type BroughtOne,
  type EpicForAdoption,
  type RowForAdoption,
  type Suggestion,
} from '../../src/shared/adoption.ts'
import {
  PROPOSE_SAID,
  RUNS_SHOWN,
  STOPPED_SAID,
  adoptManyPrompt,
  allSettled,
  cardShown,
  outMessage,
  runLive,
  stopMessage,
  type AdoptRunView,
} from '../../src/shared/adoptRuns.ts'
import { spaceTree } from '../projects/spaces.ts'
import { isHostEntry, isHostQuestion } from '../../src/shared/hostIds.ts'
import { needsPerson, type Entry } from '../../src/shared/inbox.ts'
import { TRACKER_NOTICES_MODULE, type Seen } from '../../src/shared/trackerNotices.ts'
import { kehikkoOfSpace, NO_SPACES, type SpaceKehikot } from '../../src/shared/spaceKehikot.ts'

/**
 * Adopting a tracker item no epic names, and the conversation that worked on it (protocol 2.88.0).
 * The rules are `src/shared/adoption.ts`; this reads and writes.
 *
 * ## The acts are the person's
 *
 * Every write here is reached from the host's own page only (`PAGE_ONLY` in `guard.ts`), and the page
 * takes it only on the person's fresh press in the frame that asked (`actNeedsPress`). No MCP tool
 * reaches `adopt`, `untrack` or `undo`: an agent can only PROPOSE (`propose`, the door's
 * `propose_adoption`), which fills the dialog and adopts nothing.
 *
 * ## The agent finds, the host hands over
 *
 * "Adopt" starts a new session of the kehikko's agent with a short prompt naming the item and the
 * tools to place it with (`startTask`, kept and followed by `adoptTasks.ts`, through
 * `startAgentSession` — the one host step for handing anything to an agent). The host builds no brief
 * and asks no finder for it: the agent reads the spaces, the item and its own conversations itself.
 * The finders are asked only after the person's confirm, to bring the conversations they chose along
 * (`adopt`).
 *
 * ## Told, every step
 *
 * What an agent's task came to, and what it proposes, is news (`news`): the pages' revision moves, so
 * the open dialog, the Inbox and its line for the item (`afters`) say it. A proposal told with the
 * record's own revision, which had not moved, was ignored by every page: the agent proposed, and the
 * person saw nothing.
 *
 * ## One writer for each thing it touches
 *
 * The ref goes into the epic through `editEpicRef` (the one writer of an epic's adopted refs); what
 * is not tracked goes through `TrackerNotices.track`; a conversation's place is written by the agent
 * module that runs it, asked through `conversations.finder`'s `bring` — a compare-and-set, so nothing
 * filed under another place is moved, and an Undo takes back only what is still as it was left.
 *
 * ## Kept
 *
 * In `frame.sqlite`, per project: the last adopt or untrack of each item (`inbox_adoptions`), what it
 * said and what it brought along, so the item can say it and Undo can take it back; and every adoption
 * run (`adopt_runs`, `adoptRuns.ts`): ONE agent conversation for one or more items, what it proposed for
 * each, what the person adopted or took out, and whether they stopped it. The dialog and the card that
 * stays while it works are drawn from that record, so a reload or a restart loses nothing. What a module
 * says of its task while it starts is in memory (`adoptTasks.ts`), and a proposal for an item no run holds.
 *
 * ## Stopped means stopped
 *
 * `stop` ends the run at once: nothing more of it is adopted, the conversation is told to stop in a
 * message (`tell`, the host's delivery; no provider offers a stop in `agent.tasks`, so the conversation is
 * left and that is said), and a proposal it makes later is ignored (`propose` answers `ignored`).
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
  /** Accepted tasks, kept until their module reports what became of them (protocol 2.99.0). */
  accepted?: AcceptedTasks
  /**
   * The agent modules placed on a kehikko of the project, in order, and its chosen primary (Kehikko
   * settings; null when none). Which of them does a task is `taskAgentFor`.
   */
  agentsOn(project: number, kehikko: string): { agents: string[]; primary: string | null; names?: Readonly<Record<string, string>> }
  /** The modules known to provide `agent.tasks` that are not answering now: they can, once brought up (`wake`). */
  resting?(): readonly { module: string; name: string }[]
  /** Bring a module up that is not running, for a task (`agentWake.ts`). */
  wake?(module: string): Promise<{ ok: true } | { ok: false; why: string }>
  /**
   * The kehikko a key names; with none, the kehikko of `space` (by its path of ids; none: the root space, the project),
   * else the project's own first one (`kehikkoOf`).
   */
  kehikkoAt?(project: number, key: string | null, space?: readonly string[]): { id: number; key: string; name: string } | null
  /** What an agent's task came to, or its proposal: no item changed, and every page reads again. */
  news?(project: number): void
  /**
   * What a conversation asks of the person now: the label of the Inbox's open `attention` item its agent
   * module reported for it (by any of the ids it goes by), or null. Read each time, never stored.
   */
  asking?(project: number, module: string, sessions: readonly string[]): string | null
  /** A message in one conversation, as the host (the existing delivery between sessions); why not, in words. */
  tell?(project: number, to: { module: string; session: string }, body: string): { ok: true } | { ok: false; why: string }
  /** A project's name, for the card of an adoption in another project. */
  projectName?(project: number): string | null
  /** An epic named one of the project's refs, or stopped: notices again, pages told. */
  changed(project: number): void
  fetch?: typeof fetch
  clock?: () => number
  /** For tests: the time limits (`ADOPTION_LIMITS`). */
  limits?: Partial<typeof ADOPTION_LIMITS>
}

/**
 * How long the finders may take, where they are still asked: bringing along the conversations the
 * person confirmed (`adopt`), a write after their press. Opening the dialog and starting the agent ask
 * no finder (the agent finds the conversations itself, with its own tools).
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

/** Where the person stands in the project, as a conversation is filed: its space, by epic and parts or its path. */
export interface StandingAt {
  epic: string | null
  parts: readonly string[]
  space?: readonly string[]
}
const NOWHERE: StandingAt = { epic: null, parts: [] }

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

export interface Proposal {
  epic: string
  parts: string[]
  conversations: string[]
  why: string
  at: number
}

const CALL_MS = 8000

export const ADOPTION_SAYS = {
  noItem: 'That names no tracker item Kehikot holds in this project.',
  noProject: 'That names no project of yours.',
  inEpic: 'A space names it already.',
  noAgent: 'No agent module on this kehikko can find where it belongs. Add one to let it find the right space, or choose a space yourself.',
  nothingToUndo: 'There is nothing to undo for that item.',
  notInRun: 'That item is not waiting in that adoption any more.',
  notGoing: 'That adoption is not going on any more.',
  notEnded: 'That adoption is still going on: stop it, or leave it to work.',
} as const

export class Adoption {
  readonly #proposals = new Map<string, Proposal>()
  readonly #scans = new Map<string, Scan>()
  readonly #tasks: AdoptTasks
  readonly #runs: AdoptRuns
  constructor(private readonly deps: AdoptionDeps) {
    this.#runs = new AdoptRuns(deps.db, () => this.#now())
    this.#tasks = new AdoptTasks({
      providers: deps.providers,
      originOf: deps.originOf,
      ...(deps.accepted ? { accepted: deps.accepted } : {}),
      ...(deps.fetch ? { fetch: deps.fetch } : {}),
      ...(deps.wake ? { wake: deps.wake } : {}),
      changed: (project) => {
        for (const run of this.#runs.live(project)) this.#sync(run)
        this.#news(project)
      },
    })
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

  /**
   * Each item's line: what the last act on it said, and whether it can be undone; or, while an agent has
   * it, how far the agent got and what it proposes.
   */
  afters(project: number): { module: string; id: string; said: string; undo: boolean }[] {
    const out = new Map<string, { said: string; undo: boolean }>()
    const rows = this.deps.db.query<{ id: string; data: string }, [number]>('select id, data from inbox_adoptions where project = ? order by at desc limit 500').all(project)
    for (const row of rows) {
      try {
        const record = JSON.parse(row.data) as Record_
        out.set(row.id, { said: record.said, undo: !record.undone })
      } catch {
        /* A row that does not read says nothing. */
      }
    }
    for (const [id, said] of this.#working(project)) out.set(id, { said, undo: false })
    return [...out].map(([id, one]) => ({ module: TRACKER_NOTICES_MODULE, id, ...one }))
  }

  /** The line of each item an agent has, or has proposed a space for. */
  #working(project: number): Map<string, string> {
    /* A run's task is kept under the run, never an item (`runKey`): its items are said from the run below. */
    const tasks = new Map(this.#tasks.of(project).filter((one) => !one.item.startsWith('run:')).map((one) => [one.item, one.task]))
    for (const run of this.#runs.live(project).map((one) => this.#sync(one))) {
      if (!runLive(run.phase)) continue
      for (const item of run.items) if (item.state === 'waiting' || item.state === 'proposed') tasks.set(item.id, this.#taskOf(run))
    }
    const prefix = `${project}|`
    const proposed: (readonly [string, { epic: string; parts: string[] }])[] = [...this.#proposals].filter(([key]) => key.startsWith(prefix)).map(([key, one]) => [key.slice(prefix.length), one] as const)
    for (const run of this.#runs.live(project)) for (const item of run.items) if (item.state === 'proposed' && item.proposal) proposed.push([item.id, item.proposal])
    const root = proposed.length ? this.deps.pathOf(project) : null
    const epics = root ? this.deps.epics(root) : []
    const titles = new Map(proposed.map(([id, one]) => [id, placeSaid({ epic: one.epic, parts: one.parts, kehikko: null }, (slug) => epics.find((each) => each.epic === slug)?.title ?? null)]))
    const out = new Map<string, string>()
    for (const id of new Set([...tasks.keys(), ...titles.keys()])) {
      const said = taskAfter(tasks.get(id) ?? null, titles.get(id) ?? null)
      if (said) out.set(id, said)
    }
    return out
  }

  #news(project: number): void {
    this.deps.news?.(project)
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
   * `inbox.adoption`: what the page needs to offer adopting one item. Asks no finder and no module: the
   * conversations listed are only those a fresh scan already holds (optional, never waited for).
   */
  async adoption(project: number, module: string, id: string, kehikko: string | null = null): Promise<InboxAdoptionResult & AdoptionExtras> {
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
    const suggested = this.#suggest(root, seen, epics)
    const found = this.#cached(root, seen)
    const comes = new Set(toBring(found).map((one) => `${one.module}|${one.session}`))
    const at = this.#at(project, kehikko)
    const picked = this.taskAgent(project, root, at?.key ?? kehikko)
    const agent = picked?.agent ?? null
    const run = this.#held(project, id)
    const proposal = (run ? run.items.find((one) => one.id === id)?.proposal : null) ?? this.#proposals.get(`${project}|${id}`) ?? null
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
      /* The whole tree, so the dialog can adopt into a space at any depth (protocol 2.89.0). */
      spaces: spaceTree(root),
      suggested,
      conversations: found.map(({ place, ...one }) => ({ ...one, placed: placeSaid(place, titleOf), comes: comes.has(`${one.module}|${one.session}`) })),
      agent: agent ? { module: agent.module, name: agent.name } : null,
      /* With no agent: the ones the person would choose between, or none there can (protocol 2.91.0). */
      ...(picked && !agent ? { taskAgents: picked.choose.slice(0, 16).map((one) => ({ module: one.module, name: one.name.slice(0, LIMITS.TITLE) })) } : {}),
      ...(picked?.update.length ? { agentsToUpdate: picked.update.slice(0, 16).map((one) => ({ module: one.module, name: one.name.slice(0, LIMITS.TITLE) })) } : {}),
      proposal: proposal ? { epic: proposal.epic, parts: proposal.parts, conversations: proposal.conversations, why: proposal.why } : null,
      task: run ? this.#taskOf(run) : (this.#failed(project, id) ?? this.#tasks.get(project, id)),
      run: run?.id ?? null,
      at,
      ...(picked && !picked.placed ? { placed: false } : {}),
    }
  }

  #suggest(root: string, seen: Seen, epics: readonly EpicForAdoption[]): Suggestion | null {
    if (!seen.link) return null
    return suggestEpic({ ref: seen.ref, host: seen.link.host, repo: seen.link.repo, ...(seen.link.branch ? { branch: seen.link.branch } : {}) }, epics, this.deps.rows(root))
  }

  /* ---- the person's acts ---- */

  /**
   * `inbox.adopt`: the ref into the epic and parts, then every conversation that confidently worked on
   * it and is filed under no place brought there by the module that runs it. `task`: a conversation an
   * agent for Kehikot's own tasks ran for this adoption, filed under the epic too.
   */
  async adopt(
    project: number,
    module: string,
    id: string,
    epic: string,
    parts: readonly string[] | string[],
    kehikko: string | null,
    task?: { module: string; session: string } | null,
    /** Sessions the person confirmed bringing (an agent's proposal), confident or not; never one filed elsewhere. */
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
    if (task && !brought.some((one) => one.module === task.module && one.session === task.session)) {
      const program = this.deps.providers(AGENT_TASKS, root).find((p) => p.module === task.module)
      const tasks = program ? serviceDescriptor(AGENT_TASKS, program.descriptor) : null
      await bring({ module: task.module, session: task.session, title: 'adoption', program: tasks?.program ?? task.module })
      /* The task's own conversation is filed, not announced as one that worked on the item. */
      const last = brought[brought.length - 1]
      if (last) last.title = ''
    }

    const partNames = parts.map((part) => target.parts.find((one) => one.id === part)?.name ?? part)
    const said = adoptedSaid(target.title, partNames, brought.filter((one) => one.title !== ''))
    this.#keep(project, id, { kind: 'adopt', ref: seen.ref, epic, parts: [...parts], brought, said, undone: false })
    this.#settle(project, id, 'adopted', said, partNames.length ? `${target.title} › ${partNames.join(', ')}` : target.title)
    this.#over(project, id)
    this.deps.changed(project)
    return {
      outcome: 'adopted',
      said,
      brought: brought.filter((one) => one.title !== '').map((one) => ({ session: one.session, title: one.title.slice(0, LIMITS.TITLE), program: one.program, outcome: one.outcome, why: '' })),
      why: '',
    }
  }

  /** The person decided: what an agent proposed, and its task, are over. */
  #over(project: number, id: string): void {
    this.#proposals.delete(`${project}|${id}`)
    this.#tasks.forget(project, id)
  }

  /** `inbox.untrack`: tell nothing more about this item's ref here. */
  untrack(project: number, module: string, id: string): { outcome: 'done' | 'declined'; changed: number; why: string } {
    const seen = this.#item(project, module, id)
    if (!seen) return { outcome: 'declined', changed: 0, why: ADOPTION_SAYS.noItem }
    const out = this.deps.notices.track(project, id, false)
    this.#over(project, id)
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
    /* The run that adopted it no longer says so: its card says what stays adopted. */
    const run = record.kind === 'adopt' ? this.#runs.latest(project, id) : null
    const was = run?.items.find((one) => one.id === id && one.state === 'adopted')
    if (run && was) {
      Object.assign(was, { state: 'out', said: '', into: undefined })
      this.#runs.save(run)
    }
    this.deps.changed(project)
    return { outcome: 'done', changed, why: '' }
  }

  /* ---- an agent's proposal, and the task that makes one ---- */

  /**
   * The item a ref names in a project's notices: what `propose_adoption` is about. Kept on the live run
   * that holds the item; IGNORED when the run it was last in was stopped or took it out (a late proposal
   * from a stopped adoption adopts nothing and shows nothing). An item no run ever held keeps the proposal
   * as before, for the dialog to show.
   */
  propose(
    project: number,
    id: string,
    proposal: Omit<Proposal, 'at'>,
    /** The calling conversation, as the host resolved it from its place token; null when it cannot tell. */
    from: { module: string; conversation: string } | null = null,
  ): { outcome: 'kept' } | { outcome: 'ignored'; why: string } {
    const run = this.#held(project, id)
    if (run) {
      /* Only the conversation this run started proposes for it: an old one (stopped, then adopted again) or any other is refused. */
      if (!runsConversation(run, from)) return { outcome: 'ignored', why: PROPOSE_SAID.other(run.items.find((one) => one.id === id)!.ref, run.agent.name) }
      const item = run.items.find((one) => one.id === id)!
      item.proposal = { epic: proposal.epic, parts: [...proposal.parts], conversations: [...proposal.conversations], why: proposal.why }
      item.state = 'proposed'
      this.#runs.save(run)
      this.#news(project)
      return { outcome: 'kept' }
    }
    const last = this.#runs.latest(project, id)
    if (last) {
      const item = last.items.find((one) => one.id === id)!
      if (last.phase === 'stopped' || last.phase === 'failed') return { outcome: 'ignored', why: PROPOSE_SAID.stopped(item.ref) }
      if (item.state === 'out') return { outcome: 'ignored', why: PROPOSE_SAID.out(item.ref) }
    }
    this.#proposals.set(`${project}|${id}`, { ...proposal, at: this.#now() })
    this.#news(project)
    return { outcome: 'kept' }
  }

  /** The proposal for an item, when an agent made one. */
  proposalOf(project: number, id: string): Proposal | null {
    return this.#proposals.get(`${project}|${id}`) ?? null
  }

  /** What became of a task an agent module accepted (`tasks.report`, protocol 2.99.0). */
  reported(module: string, report: TasksReportParams): void {
    this.#tasks.reported(module, report)
  }

  /**
   * Start an agent on one item: a NEW session in the agent module the person chose (`agent`), or else
   * the kehikko's (`taskAgent`), with a short prompt naming the item and the tools to place it with
   * (`adoptPrompt`), filed at the place the person stands in (`from`) on that kehikko — where its
   * container lists it. One already on it is answered as it is. Every failure is in words. A run of
   * one item (`startRun`).
   */
  async startTask(project: number, module: string, id: string, kehikko: string | null = null, agent: string | null = null, from: StandingAt = NOWHERE): Promise<AdoptTask> {
    if (!this.deps.pathOf(project)) return { module: agent ?? '', name: '', phase: 'failed', view: null, why: ADOPTION_SAYS.noProject, where: null }
    if (!this.#item(project, module, id)) return { module: agent ?? '', name: '', phase: 'failed', view: null, why: ADOPTION_SAYS.noItem, where: null }
    return (await this.startRun(project, [id], kehikko, agent, from)).task
  }

  /**
   * Start ONE agent conversation for several items (or one): the items the host wrote and no live run
   * holds, in the order given (newest first, as the Inbox lists them). The prompt names each
   * (`adoptManyPrompt`; one item's is `adoptPrompt`, as before), and the run is kept (`adoptRuns.ts`).
   * When every item named is held by a live run already, that run is answered: nothing is started twice.
   */
  async startRun(project: number, ids: readonly string[], kehikko: string | null = null, agent: string | null = null, from: StandingAt = NOWHERE): Promise<{ task: AdoptTask; run: AdoptRunView | null }> {
    const failed = (why: string) => ({ task: { module: agent ?? '', name: '', phase: 'failed' as const, view: null, why, where: null }, run: null })
    const root = this.deps.pathOf(project)
    if (!root) return failed(ADOPTION_SAYS.noProject)
    const items = [...new Set(ids)].slice(0, RUN_MOST).flatMap((id) => {
      const seen = this.#item(project, TRACKER_NOTICES_MODULE, id)
      return seen && !seen.epic ? [{ id, seen }] : []
    })
    if (!items.length) return failed(ADOPTION_SAYS.noItem)
    const free = items.filter((one) => !this.#held(project, one.id))
    if (!free.length) {
      const run = this.#held(project, items[0]!.id)!
      return { task: this.#taskOf(run), run: this.#view(run) }
    }
    const at = this.#at(project, kehikko)
    const key = at?.key ?? kehikko
    const picked = this.taskAgent(project, root, key)
    const offered = [...(picked?.choose ?? []), ...(picked?.agent ? [picked.agent] : [])]
    const chosen = agent ? (offered.find((one) => one.module === agent) ?? { module: agent, name: agent }) : (picked?.agent ?? null)
    if (!chosen) return failed(ADOPTION_SAYS.noAgent)
    const said = (seen: Seen) => ({ ref: seen.ref, title: seen.title.slice(0, LIMITS.TITLE), url: seen.link?.url ?? '', repo: seen.link?.repo ?? '', host: seen.link?.host ?? '' })
    const prompt =
      free.length === 1
        ? adoptPrompt({ project: root, kehikko: key, item: said(free[0]!.seen) })
        : adoptManyPrompt({ project: root, kehikko: key, items: free.map((one) => said(one.seen)) })
    const run = this.#runs.create({
      project,
      kehikko: key,
      where: at?.name ?? null,
      agent: { module: chosen.module, name: chosen.name },
      session: null,
      conversation: null,
      phase: 'starting',
      why: '',
      view: null,
      items: free.map(({ id, seen }) => ({ id, ref: seen.ref, title: seen.title.slice(0, LIMITS.TITLE), state: 'waiting' as const, proposal: null, said: '' })),
    })
    this.#news(project)
    const task = await this.#tasks.start({
      project,
      item: runKey(run.id),
      root,
      agent: chosen,
      prompt,
      title: free.length === 1 ? `Place ${free[0]!.seen.ref} in a space` : `Place ${free.length} tracker items in spaces`,
      place: key ? placeFrom(from, key) : null,
      where: at?.name ?? null,
    })
    const now = this.#sync(this.#runs.get(run.id) ?? run)
    return { task, run: this.#view(now) }
  }

  /* ---- the runs: one conversation, several items ---- */

  /** The live run that holds an item still to be decided, as it stands now. */
  #held(project: number, item: string): RunRecord | null {
    const run = this.#runs.holding(project, item)
    if (!run) return null
    const now = this.#sync(run)
    return runLive(now.phase) ? now : null
  }

  /** A run brought level with what its module said of the task: starting, working, failed. */
  #sync(run: RunRecord): RunRecord {
    if (!runLive(run.phase)) return run
    const task = this.#tasks.get(run.project, runKey(run.id))
    const ids = this.#tasks.sessionOf(run.project, runKey(run.id))
    const next: RunRecord = { ...run }
    if (task) {
      next.phase = task.phase === 'failed' ? 'failed' : task.phase === 'started' ? 'working' : 'starting'
      next.view = task.view ?? run.view
      next.why = task.phase === 'failed' ? task.why : run.why
      if (task.name) next.agent = { ...run.agent, name: task.name }
      if (ids?.session) next.session = ids.session
      if (ids?.conversation) next.conversation = ids.conversation
    } else if (run.phase === 'starting' && this.#now() - run.at > STARTING_MOST_MS) {
      /* Started by a host that is gone, and never said to have started: it may be tried again. */
      next.phase = 'failed'
      next.why = `${run.agent.name} has not said whether it started. Look in its container, or try again.`
    }
    if (next.phase === 'failed') next.ended = this.#now()
    const changed = next.phase !== run.phase || next.view !== run.view || next.session !== run.session || next.conversation !== run.conversation || next.agent.name !== run.agent.name
    if (changed) this.#runs.save(next)
    return changed ? next : run
  }

  /**
   * The item's last run, when it failed and its card still shows: the dialog says why, with another try
   * and the picker, as it did when the task was held in memory alone.
   */
  #failed(project: number, item: string): AdoptTask | null {
    const last = this.#runs.latest(project, item)
    const now = last ? this.#sync(last) : null
    return now?.phase === 'failed' && cardShown(now, this.#now()) ? this.#taskOf(now) : null
  }

  /** A run's conversation as the single-item dialog follows it (`AdoptTask`). */
  #taskOf(run: RunRecord): AdoptTask {
    const phase = run.phase === 'working' ? 'started' : run.phase === 'starting' ? 'starting' : 'failed'
    /* The conversation's own id once reported, else what `start` answered: what its Inbox items name, for the landing. */
    const session = run.conversation ?? run.session
    return { module: run.agent.module, name: run.agent.name, phase, view: run.view, why: run.why, where: run.where, ...(session ? { session } : {}) }
  }

  /** What the page is told of a run: the record, the spaces in words, and what it asks of the person now. */
  #view(run: RunRecord): AdoptRunView {
    const root = this.deps.pathOf(run.project)
    const epics = root ? this.deps.epics(root) : []
    const words = (epic: string, parts: readonly string[]) => {
      const target = epics.find((one) => one.epic === epic)
      if (!target) return { said: epic, real: false }
      const names = parts.map((part) => target.parts.find((one) => one.id === part)?.name ?? part)
      return { said: names.length ? `${target.title} › ${names.join(', ')}` : target.title, real: true }
    }
    const sessions = [run.session, run.conversation].filter((one): one is string => Boolean(one))
    return {
      id: run.id,
      project: run.project,
      projectName: this.deps.projectName?.(run.project) ?? '',
      agent: run.agent,
      phase: run.phase,
      why: run.why,
      view: run.view,
      where: run.where,
      kehikko: run.kehikko,
      items: run.items.map((one) => ({
        id: one.id,
        ref: one.ref,
        title: one.title,
        state: one.state,
        proposal: one.proposal ? { ...one.proposal, ...words(one.proposal.epic, one.proposal.parts) } : null,
        said: one.said,
        ...(one.into ? { into: one.into } : {}),
      })),
      needs: runLive(run.phase) && sessions.length ? (this.deps.asking?.(run.project, run.agent.module, sessions) ?? null) : null,
      sessions,
      at: run.at,
      ended: run.ended,
    }
  }

  /** The runs whose card shows now, in every project, newest first (`GET /host/adoptions`). */
  runs(): AdoptRunView[] {
    const now = this.#now()
    return this.#runs
      .recent(RUNS_SHOWN)
      .map((run) => this.#sync(run))
      .filter((run) => cardShown(run, now))
      .map((run) => this.#view(run))
  }

  /** One run of a project, as the page is told it; null for none of that project's. */
  run(project: number, id: number): AdoptRunView | null {
    const run = this.#runs.get(id)
    return run && run.project === project ? this.#view(this.#sync(run)) : null
  }

  /** An item of a live run is decided: adopted (with its space in words) or taken out. Every item decided ends the run. */
  #settle(project: number, item: string, state: 'adopted' | 'out', said: string, into?: string): RunRecord | null {
    const run = this.#held(project, item)
    if (!run) return null
    const one = run.items.find((each) => each.id === item)!
    Object.assign(one, { state, said, ...(into ? { into } : {}) })
    if (allSettled(run.items)) {
      run.phase = 'done'
      run.ended = this.#now()
      this.#tasks.forget(project, runKey(run.id))
    }
    this.#runs.save(run)
    return run
  }

  /** "Take it out": the item leaves the run, and the conversation is told to propose nothing for it. */
  takeOut(project: number, id: number, item: string): { outcome: 'done' | 'declined'; why: string } {
    const found = this.#runs.get(id)
    const live = found && found.project === project ? this.#held(project, item) : null
    if (!live || live.id !== id) return { outcome: 'declined', why: ADOPTION_SAYS.notInRun }
    const ref = live.items.find((one) => one.id === item)!.ref
    this.#proposals.delete(`${project}|${item}`)
    const settled = this.#settle(project, item, 'out', '')
    if (settled && runLive(settled.phase)) this.#tell(settled, outMessage(ref))
    this.#news(project)
    return { outcome: 'done', why: '' }
  }

  /**
   * Stop: the run ends at once and nothing more of it is adopted; its conversation is told to stop in a
   * message (`tell`). No agent module offers a stop in `agent.tasks`, so the conversation is left, and
   * the run says so in words. A proposal it makes after this is ignored (`propose`).
   */
  stop(project: number, id: number): { outcome: 'stopped' | 'declined'; why: string; run: AdoptRunView | null } {
    const found = this.#runs.get(id)
    const run = found && found.project === project ? this.#sync(found) : null
    if (!run || !runLive(run.phase)) return { outcome: 'declined', why: ADOPTION_SAYS.notGoing, run: null }
    this.#tasks.forget(project, runKey(run.id))
    const refs = run.items.filter((one) => one.state === 'waiting' || one.state === 'proposed').map((one) => one.ref)
    const told = run.session || run.conversation ? this.#tell(run, stopMessage(refs)) : null
    const why = told === null ? STOPPED_SAID.none : told.ok ? STOPPED_SAID.told(run.agent.name) : STOPPED_SAID.untold(run.agent.name, told.why)
    const stopped: RunRecord = { ...run, phase: 'stopped', why, ended: this.#now() }
    this.#runs.save(stopped)
    for (const one of run.items) this.#proposals.delete(`${project}|${one.id}`)
    this.#news(project)
    return { outcome: 'stopped', why: '', run: this.#view(stopped) }
  }

  /** The person closed an ended run's card. A live one is not closed: it is stopped, or left to work. */
  dismiss(project: number, id: number): { outcome: 'done' | 'declined'; why: string } {
    const found = this.#runs.get(id)
    const run = found && found.project === project ? this.#sync(found) : null
    if (!run || runLive(run.phase)) return { outcome: 'declined', why: ADOPTION_SAYS.notEnded }
    this.#runs.save({ ...run, dismissed: true })
    this.#news(project)
    return { outcome: 'done', why: '' }
  }

  /** The card's Undo: every item the run adopted is taken back (`undo`). */
  async undoRun(project: number, id: number): Promise<{ outcome: 'done' | 'declined'; changed: number; why: string }> {
    const run = this.#runs.get(id)
    const adopted = run && run.project === project ? run.items.filter((each) => each.state === 'adopted') : []
    if (!adopted.length) return { outcome: 'declined', changed: 0, why: ADOPTION_SAYS.nothingToUndo }
    let changed = 0
    for (const one of adopted) changed += (await this.undo(project, TRACKER_NOTICES_MODULE, one.id)).changed
    return { outcome: 'done', changed, why: '' }
  }

  /** A message in the run's conversation, as the host. */
  #tell(run: RunRecord, body: string): { ok: true } | { ok: false; why: string } {
    const session = run.conversation ?? run.session
    if (!session) return { ok: false, why: 'its conversation has no id yet' }
    return this.deps.tell?.(run.project, { module: run.agent.module, session }, body) ?? { ok: false, why: 'this host delivers no messages' }
  }
}

/** Whether a caller is the conversation a run started: its module, by any id the module gave it. */
function runsConversation(run: RunRecord, from: { module: string; conversation: string } | null): boolean {
  return from !== null && from.module === run.agent.module && (from.conversation === run.session || from.conversation === run.conversation)
}

/** How many items one run takes at most. */
const RUN_MOST = 50

/** What a run's task is kept under in `AdoptTasks`: never an item's id. */
const runKey = (id: number): string => `run:${id}`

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

/**
 * What an adoption's conversation asks of the person now (`AdoptionDeps.asking`): of the Inbox's open
 * entries, one its own agent module reported about that conversation (`session`, by any id it goes by)
 * that needs the person — a question, a permission, a failure — newest first: its question, else its
 * label. Derived each time it is read; nothing of it is stored on the run.
 */
export function adoptionAsks(open: readonly Entry[], module: string, sessions: readonly string[]): string | null {
  const asking = open
    .filter((entry) => entry.module === module && entry.session !== undefined && sessions.includes(entry.session) && !isHostEntry(entry) && needsPerson(entry))
    .sort((a, b) => b.entered - a.entered)[0]
  if (!asking) return null
  return (asking.question?.text || asking.label).slice(0, LIMITS.ACTIVITY_LABEL)
}

/** Where the person stands, on a kehikko, as a conversation started there is filed. */
function placeFrom(from: StandingAt, kehikko: string): ConversationPlace {
  return { epic: from.epic, parts: [...from.parts], kehikko, ...(from.epic && from.space?.length ? { space: [...from.space] } : {}) }
}

/** Strongest match first, then the newest; at most the twenty the page is given. */
function ranked(found: readonly Candidate[]): Candidate[] {
  const rank = (one: Candidate) => CONVERSATION_MATCHES.indexOf(one.match)
  return [...found].sort((a, b) => rank(a) - rank(b) || b.lastActive - a.lastActive).slice(0, 20)
}

