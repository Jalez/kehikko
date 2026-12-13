import {
  CONVERSATIONS_FINDER,
  LIMITS,
  ROOT_SPACE_NAME,
  conversationsBringResult,
  epicPartsOf,
  serviceDescriptor,
  spaceAt,
  type ConversationPlace,
  type ServiceProvider,
  type SpaceNode,
} from 'kehikot-module-protocol'

import { refileRefusal, refiledSaid, REFILE_WAYS, sameIds, type Refiler } from '../../src/shared/refile.ts'
import { spaceOfPlace } from '../../src/shared/spaces.ts'
import type { Entry, Place } from '../../src/shared/inbox.ts'
import { json, routes, type Desk, type RouteTable } from '../base/routes.ts'
import { projectById, type Project } from '../projects/projects.ts'
import type { Database } from 'bun:sqlite'
import { namesOf } from './orchestrator/spaceNames.ts'
import { nameOfId } from './agentStarts.ts'

/**
 * The runs this host started for a session its module re-filed follow it (`agent_starts.space`), so Runs, the parents'
 * budgets and their news count it where it is now. Ids it was seen under count too (`agent_start_names`). How many
 * rows moved.
 */
export function refiledStarts(db: Database, project: number, module: string, session: string, space: readonly string[]): number {
  return db
    .query(
      `update agent_starts set space = $space where project = $project and agent = $module
       and (conversation = $session or handle = $session or id in (select start from agent_start_names where name = $name))`,
    )
    .run({ $space: space.join('/'), $project: project, $module: module, $session: session, $name: nameOfId(module, session) }).changes
}

/**
 * Re-filing an agent session under another space of its project (Jalez/kehikko#817). The rules and the words are
 * `src/shared/refile.ts`; this does it.
 *
 * ## The module writes, the host asks
 *
 * A session's place is its agent module's record, and the host never writes it (CLAUDE.md, "A conversation's place").
 * It asks the module through `conversations.finder`'s `bring` (protocol 2.88.0, every agent module provides it): a
 * compare-and-set, filed under `to` only if it is under `from` now. The `from` the host has is what the module said
 * last (its Inbox entries, or its answer for the token); when the module answers `elsewhere`, the place it names is
 * judged by the same rule and asked once more, so a record filed by a space's old path, or a move a moment ago, is
 * neither a refusal nor a move the rule would not allow.
 *
 * ## What follows the record
 *
 * Its Inbox items and its parent's news are read from where its module files it (the module's own report, and
 * `liveIndexOf`), so they follow by themselves once the module re-reports. The host's own record of a run it started
 * (`agent_starts.space`) is the host's to move: `refiledStarts`.
 */

/** How long a module has to answer a `bring`. */
const BRING_MS = 6000

export interface RefileDeps {
  /** The modules providing a service in a project now. */
  providers(service: string, root: string): ServiceProvider[]
  /** POST to a module's service route as this host (`callModule`). Throws with words. */
  post(module: string, path: string, body: unknown, ms: number): Promise<unknown>
  /** The project's tree of spaces. */
  tree(root: string): readonly SpaceNode[]
  /** The project's open Inbox entries: where each session is filed, as its module last said. */
  entries(project: number): readonly Entry[]
  /** The key of the kehikko a space uses, if it has one: the place a session is filed under is on it. */
  kehikkoOf(project: number, space: readonly string[]): string | null
  /** The host's record of runs follows the session: how many rows moved. */
  refiled(project: number, module: string, session: string, space: readonly string[]): number
  /** What the person calls a module. */
  nameOf(module: string): string
  /** A session moved in a project: pages read their Inbox and spaces again. */
  changed(project: number): void
}

export interface RefileAsk {
  project: Project
  module: string
  session: string
  to: readonly string[]
  who: Refiler
  /** Where the asker knows it is filed (the token's record); absent: read from its Inbox entries. */
  from?: ConversationPlace | null
}

export type Refiled = { ok: true; said: string; to: string[] } | { ok: false; why: string }

/** One session that can be moved, as the person's "Move to space…" lists it. */
export interface Movable {
  module: string
  name: string
  session: string
  label: string
  /** Where it is filed now: the space's ids (`[]`: Root), and its name. */
  space: string[]
  where: string
}

/** A session's place as the Inbox has it, as a `bring` compares it. The kehikko is beside the key, never compared. */
function conversationPlaceOf(place: Place): ConversationPlace {
  const space = Array.isArray(place.space) ? place.space.filter((one): one is string => typeof one === 'string') : undefined
  return { epic: place.epic ?? null, parts: [...(place.parts ?? [])], kehikko: null, ...(space && space.length ? { space } : {}) }
}

/** The space a `bring` answer's place names (`[]`: Root). */
function spaceOfConversation(place: ConversationPlace | null, tree: readonly SpaceNode[]): string[] | null {
  if (!place) return null
  return spaceOfPlace({ ...(place.epic ? { epic: place.epic } : {}), parts: [...place.parts], ...(place.space ? { space: [...place.space] } : {}) }, tree) ?? []
}

export class Refiles {
  constructor(private readonly deps: RefileDeps) {}

  /** The finder of a module, when it provides one with `bring`. */
  #finder(root: string, module: string) {
    const provider = this.deps.providers(CONVERSATIONS_FINDER, root).find((one) => one.module === module)
    return provider ? serviceDescriptor(CONVERSATIONS_FINDER, provider.descriptor) : null
  }

  /** Where a session is filed, as its module's open Inbox entries say: the newest; `undefined` when it has none here. */
  #entryPlace(project: number, module: string, session: string): Place | null | undefined {
    const mine = this.deps.entries(project).filter((one) => one.module === module && one.session === session)
    if (!mine.length) return undefined
    return [...mine].sort((a, b) => b.opened - a.opened)[0]!.place ?? null
  }

  /** The sessions of a project its person may move: one row per session an agent module that can file it has open in the Inbox. */
  movable(project: Project): Movable[] {
    const tree = this.deps.tree(project.path)
    const seen = new Map<string, Movable & { opened: number }>()
    for (const entry of this.deps.entries(project.id)) {
      if (!entry.session || !this.#finder(project.path, entry.module)) continue
      const key = `${entry.module}\n${entry.session}`
      const had = seen.get(key)
      if (had && had.opened >= entry.opened) continue
      const space = entry.place ? (spaceOfPlace(entry.place, tree) ?? []) : []
      seen.set(key, {
        module: entry.module,
        name: this.deps.nameOf(entry.module),
        session: entry.session,
        label: (entry.label || entry.session).slice(0, LIMITS.TITLE),
        space,
        where: space.length ? namesOf(tree, space).join(' › ') : ROOT_SPACE_NAME,
        opened: entry.opened,
      })
    }
    return [...seen.values()].sort((a, b) => b.opened - a.opened).map(({ opened: _, ...one }) => one)
  }

  /** Move one session to `to`, by `who`'s rule, through its module's `bring`. Every refusal is said in words. */
  async move(ask: RefileAsk): Promise<Refiled> {
    const { project, module, session, who } = ask
    const to = [...ask.to]
    const name = this.deps.nameOf(module)
    const tree = this.deps.tree(project.path)
    if (to.length && !spaceAt(tree, to)) return { ok: false, why: `${project.name} has no space ${to.join('/')}: only a space the project has can be filed under. read_canvas lists them.` }

    let from: ConversationPlace | null
    if (ask.from !== undefined) from = ask.from
    else {
      const place = this.#entryPlace(project.id, module, session)
      if (place === undefined) return { ok: false, why: `${name} has no session ${session} open in ${project.name}'s Inbox, so where it is filed cannot be read here. read_orchestration lists the live sessions of your spaces.` }
      from = place ? conversationPlaceOf(place) : null
    }
    const refusal = refileRefusal(who, spaceOfConversation(from, tree), to)
    if (refusal) return { ok: false, why: refusal }

    const finder = this.#finder(project.path, module)
    if (!finder) return { ok: false, why: `${name} does not say it can file its sessions under a place (conversations.finder), so this one cannot be moved from here. ${REFILE_WAYS}` }
    const kehikko = this.deps.kehikkoOf(project.id, to)
    const place: ConversationPlace = { ...epicPartsOf(to), kehikko, ...(to.length > 1 ? { space: to } : {}) }
    const toName = to.length ? namesOf(tree, to).join(' › ') : ROOT_SPACE_NAME

    const bring = async (was: ConversationPlace | null) => {
      try {
        const got = conversationsBringResult.safeParse(await this.deps.post(module, finder.bring, { project: project.path, session, to: place, from: was }, BRING_MS))
        return got.success ? got.data : null
      } catch (error) {
        return { outcome: 'declined' as const, place: null, resumed: false, why: error instanceof Error ? error.message : String(error) }
      }
    }
    let got = await bring(from)
    if (got?.outcome === 'elsewhere') {
      /* Filed somewhere else than the host last heard: judged by the same rule where it really is, and asked once more. */
      const now = spaceOfConversation(got.place, tree)
      if (sameIds(now, to)) got = { ...got, outcome: 'brought' }
      else {
        const again = refileRefusal(who, now, to)
        if (again) return { ok: false, why: again }
        got = await bring(got.place)
      }
    }
    if (!got) return { ok: false, why: `${name} gave an answer that could not be read, so ${session} stays where it is.` }
    if (got.outcome === 'no-such-session') return { ok: false, why: `${name} has no session ${session} in ${project.name}${got.why ? `: ${got.why}` : '.'}` }
    if (got.outcome === 'elsewhere') return { ok: false, why: `${name} filed ${session} somewhere else while it was being moved; nothing was changed. Read where it is and ask again.` }
    if (got.outcome === 'declined') return { ok: false, why: `${name} did not move ${session}${got.why ? `: ${got.why}` : '.'}` }
    const runs = this.deps.refiled(project.id, module, session, to)
    this.deps.changed(project.id)
    return { ok: true, said: refiledSaid(name, session, to, toName, runs), to }
  }
}

/**
 * The person's "Move to space…" (Container menu of an agent module): the sessions it can move, and the move. The
 * move is the page's alone (`pageOnly`, so `PAGE_ONLY`): an agent moves a session only through the door's rules.
 *
 *  - `GET  /host/sessions/movable?project=<id>&module=<id>` — that module's sessions open in the project's Inbox,
 *    each with where it is filed, and every space it may go to
 *  - `POST /host/sessions/move { project, module, session, space }` — the move, answered `{ ok, said }` or `{ ok: false, why }`
 */
export const REFILE_ROUTES = {
  movable: { method: 'GET', path: '/host/sessions/movable' },
  move: { method: 'POST', path: '/host/sessions/move', pageOnly: true },
} as const satisfies RouteTable

/** Every space of a tree, top first, with its names: what "Move to space…" offers, Root first. */
export function spaceTargets(tree: readonly SpaceNode[]): { ids: string[]; names: string[] }[] {
  const out: { ids: string[]; names: string[] }[] = [{ ids: [], names: [] }]
  const walk = (level: readonly SpaceNode[], ids: string[], names: string[]) => {
    for (const node of level) {
      const here = [...ids, node.id]
      const named = [...names, node.name || node.id]
      out.push({ ids: here, names: named })
      walk(node.children ?? [], here, named)
    }
  }
  walk(tree, [], [])
  return out
}

export function refileDesk(deps: { db: Database; refiles: Refiles; tree(root: string): readonly SpaceNode[] }): Desk {
  const projectIn = (raw: unknown) => {
    const id = typeof raw === 'number' ? raw : Number(raw ?? '')
    const project = Number.isInteger(id) ? projectById(deps.db, id) : null
    return project && !project.missing ? project : null
  }
  const NO_PROJECT = 'There is no project with that id here.'
  return routes(REFILE_ROUTES, {
    movable: (_request, url) => {
      const project = projectIn(url.searchParams.get('project'))
      if (!project) return json({ error: NO_PROJECT }, 404)
      const module = url.searchParams.get('module')
      const sessions = deps.refiles.movable(project).filter((one) => !module || one.module === module)
      return json({ ok: true, sessions, spaces: spaceTargets(deps.tree(project.path)) })
    },
    move: async (request) => {
      const said = (await request.json().catch(() => null)) as Record<string, unknown> | null
      const project = projectIn(said?.project)
      if (!project) return json({ error: NO_PROJECT }, 404)
      const module = typeof said?.module === 'string' ? said.module : ''
      const session = typeof said?.session === 'string' ? said.session.slice(0, LIMITS.SESSION) : ''
      const space = Array.isArray(said?.space) && said.space.every((one) => typeof one === 'string') ? (said.space as string[]) : null
      if (!module || !session || !space) return json({ ok: false, why: 'A move names the module, the session and the space (a path of ids, [] for Root).' }, 400)
      return json(await deps.refiles.move({ project, module, session, to: space, who: { by: 'person' } }))
    },
  })
}
