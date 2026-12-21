import type { Database } from 'bun:sqlite'
import { doorsHanded } from '../../src/shared/connections.ts'
import { installsSkills, type EverywhereSkill } from 'kehikot-module-protocol'

import { loadsSkillsHere } from '../../src/shared/providers.ts'

import { awarenessOf, type AgentAwareness } from './agents.ts'
import { listCanvases } from '../projects/canvases.ts'
import {
  doorPlaceOf,
  ensureDoorPlaces,
  hereOf,
  issue,
  issuerOf,
  keepSaid,
  lookingAt,
  openSession,
  PLACE_PARAM,
  projectByUid,
  record,
  RECORDED_PLACE_PATH,
  resolveHere,
  saidLast,
  sessionOf,
  settledPlace,
  tokensOf,
  wellFormed,
  type AskRecord,
  type Here,
  type Recorded,
  type Unrecorded,
} from '../messages/doorPlaces.ts'
import { epicSlugs } from '../projects/holdings.ts'
import { skillsForSession } from '../projects/kehikkoSkills.ts'
import { atRoot, withRootSkill } from '../projects/rootSkill.ts'
import type { Inbox } from '../inbox/inbox.ts'
import { HOST_ID } from '../projects/kehikot.ts'
import { projectAt, type Project } from '../projects/projects.ts'
import { doorName } from './register.ts'
import { placeStepOf, startedInOf } from './stepRecord.ts'
import { prepareOfToken } from './prepareStarts.ts'
import { startedPlace, type StartsInDoubt } from './startedPlace.ts'
import { oncePerKey } from '../base/atOnce.ts'
import { type ModuleAbout, modulesOn, absentFrom, guardsOn } from './sessionModules.ts'

export { type ModuleAbout, type ModuleOn, modulesOn, absentFrom, guardsOn } from './sessionModules.ts'

/**
 * The routes of a conversation's place (protocol 2.4.0), and the asks in the Inbox.
 *
 *  - `GET  /host/place?kehikot-place=<token>` — the place the record behind a
 *    token says, with what the person is looking at: `placeResult`. For a
 *    module's door, which is handed the token on its own URL
 *    (`resolveDoorPlace` in the protocol). The host asks the module that
 *    issued the token (`RECORDED_PLACE_PATH`); it keeps no place of its own.
 *  - `POST /host/place` — a module that starts conversations and keeps their
 *    records says it issued a token, in a project, and gets every Kehikot door
 *    the session should have with the token on its URL (`placeDoorsSchema`),
 *    and beside them the modules on that kehikko (`modulesOn`), so the session
 *    can be told what it has around it from its first turn, and the installed modules that are
 *    not on it but say something there (`absentFrom`, 2.36.0) — and, to a module that installs
 *    skills for its own agent (2.23.0), `everywhere`: the skills the person keeps in every
 *    conversation (`everywhereFor` in skills.ts) — and, when the place has a
 *    kehikko, `kehikkoSkills` (2.53.0): the skills the person wrote for that
 *    kehikko (`kehikkoSkills.ts`), to every module that asks, so every
 *    session on it loads them. A program's: a
 *    token grants nothing a call could not do by naming the place
 *    (`doorPlaces.ts`), and asking again with the same token is how a module
 *    learns that the kehikko changed.
 *
 * A connection with no readable record is settled in a place on its first tool
 * call, with nobody asked (`settledPlace` in doorPlaces.ts): the person is never
 * asked which epic a conversation is for. Asks of that kind left in an Inbox by
 * an older host are taken out of the record when this desk starts.
 */

const KEY = /^[a-z0-9][a-z0-9-]{0,30}[a-z0-9]$/
const PROJECT_ID = /^[a-z0-9][a-z0-9-]{6,62}[a-z0-9]$/
/** The id prefix of the asks older hosts filed in the Inbox ("which epic is this conversation for?"): taken out on start. */
export const ASK_PREFIX = 'place-ask:'
const BODY_MAX = 16 * 1024

/** What a door is, as far as handing it to a session goes. */
export interface DoorSeen {
  module: string
  /** The name the module declares (`mcp.as`), or null. */
  declared: string | null
  url: string
  transport: 'http' | 'sse'
}

export interface PlaceDeps {
  db: Database
  inbox?: Inbox
  /** The host's own door. */
  hostUrl(): string
  /**
   * Every registered module's MCP door, from what this host keeps (`storedDoors.ts`). Never waits on a sweep: an agent
   * module waits for this answer only so long before it starts its conversation without its doors (#691).
   */
  doors(): Promise<DoorSeen[]>
  /** Every registered module, as the last sweep that ended saw it: what a session is told of the ones on its kehikko. Null: none has ended yet, so nothing is said. */
  modules?(): Promise<ModuleAbout[] | null>
  /**
   * The skills this host keeps for every conversation, as said to `asker` (`everywhereFor` in
   * skills.ts, protocol 2.23.0). Asked only for a module that installs skills itself. Null: not known
   * yet (no sweep has ended), so not said.
   */
  everywhere?(asker: string): Promise<EverywhereSkill[] | null>
  /** What the person's agent config holds (`agentKnowsRead`: read without holding the event loop, on this request path). */
  known(): Map<string, unknown> | Promise<Map<string, unknown>>
  /** The kehikko a page has open, or null. */
  open(): number | null
  /** The project's inbox changed. */
  changed(project: number, rev: number): void
  /** A registered module's origin, or null. */
  originOf(module: string): Promise<string | null>
  /**
   * The session's unread messages for its notes, counted delivered (protocol 2.41.0), asked when the
   * module says `messages: true`. Absent: this host keeps none, and the answer carries no `messages`.
   */
  messagesFor?(here: Here | null, token: string): { messages: unknown[]; messagesMore: number }
  /**
   * The project's notice board for the session (protocol 2.114.0, `boardFor` in `server/notices/`), asked
   * when the module says `notices: true`. Null: nothing is said of notices (no readable record, or the
   * person turned the module's notices off). Absent: this host keeps none.
   */
  noticesFor?(here: Here | null, token: string, module: string): unknown
  /** What every handed door's program sends on each call: this start's launch secret (`launchHeaders`). Absent: none. */
  doorHeaders?(): Record<string, string>
  /** The starts a place token may be the conversation of (`AgentStarts.inDoubt`): where one is settled before its module has its record (#705). */
  inDoubt?: StartsInDoubt
  /** Injected by tests. */
  fetch?: typeof fetch
}

/** How long a module gets to say what its record holds. */
const RECORD_ASK_MS = 1500
/** How long one module's answer about a token is reused: one tool call reads it several times. */
const RECORD_KEEP_MS = 2000

/**
 * The name a door goes under in a session's config: the name the person's
 * agent config ALREADY uses for it — so the session's entry replaces theirs by
 * name instead of adding a second server with the same tools — and otherwise
 * the name the plug in the container header would register it under.
 */
export function nameFor(door: DoorSeen, known: Map<string, unknown>): string {
  const told: AgentAwareness = awarenessOf(door.url, door.module, known, door.declared)
  if (told.kind === 'told' || told.kind === 'renamed' || told.kind === 'elsewhere') return told.as
  return door.module === HOST_ID ? HOST_ID : doorName(door.module, door.declared)
}

/** A door's URL with the token on it. */
export function withToken(url: string, token: string): string {
  const at = new URL(url)
  at.searchParams.set(PLACE_PARAM, token)
  return at.toString()
}

/** A door as a session is handed it: where it is, and the headers its program sends every call with. */
export interface HandedDoor {
  module: string
  name: string
  url: string
  transport: 'http' | 'sse'
  /**
   * What the session's program sends on every call to the door (protocol 2.148.0): the launch secret
   * as `authorization: Bearer …`, the same for every door, the host's and every module's. Absent
   * when this host minted no secret. The agent module writes it into its program's config.
   */
  headers?: Record<string, string>
}

/** Every door a session in this place gets: the host's, and those of the modules on the place's kehikko. */
export function doorsFor(
  here: Pick<Here, 'canvas' | 'token'> & { token: string },
  hostUrl: string,
  seen: readonly DoorSeen[],
  known: Map<string, unknown>,
  headers: Record<string, string> = {},
): HandedDoor[] {
  const on = new Set(here.canvas?.placements.map((p) => p.i) ?? [])
  const doors: DoorSeen[] = [{ module: HOST_ID, declared: null, url: hostUrl, transport: 'http' }, ...seen.filter((one) => on.has(one.module))]
  const named = new Set<string>()
  const out: HandedDoor[] = []
  const carried = Object.keys(headers).length ? { headers } : {}
  for (const door of doors) {
    const name = nameFor(door, known)
    /* Two doors under one name would be one server in the config; the first keeps it. */
    if (named.has(name)) continue
    named.add(name)
    out.push({ module: door.module, name, url: withToken(door.url, here.token), transport: door.transport, ...carried })
  }
  return out
}

const reply = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })

async function bodyOf(request: Request): Promise<Record<string, unknown> | null> {
  const text = await request.text().catch(() => '')
  if (!text || text.length > BODY_MAX) return null
  try {
    const parsed = JSON.parse(text)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/**
 * `GET /host/place`'s place, with the step the conversation was started for (protocol 2.124.0): only from this
 * host's own record of the start, linked by the token or by `tasks.report`'s conversation — never the step a
 * module's record says. Null for none, and for a place this host recorded itself (no token).
 */
function placeWithStep(db: Database, here: Here, open: number | null): Record<string, unknown> {
  const step = here.via === 'token' ? (placeStepOf(db, here)?.step ?? null) : null
  /* Protocol 2.126.0: a conversation that only reads, and the draft it prepares — from the same record, never a module's. */
  const prepared = here.via === 'token' ? prepareOfToken(db, here) : null
  /* Protocol 2.138.0: the space this host started it in, from the same record. */
  const startedIn = here.via === 'token' ? startedInOf(db, here) : null
  return { ...doorPlaceOf(here, lookingAt(db, open)), step, startedIn, ...(prepared ? { prepare: true, draft: prepared.draft } : {}) }
}

/** `sessions.placeOf`'s place: epic and parts for an older reader, and the whole space path (`[]` for Root) when the record keeps it. */
export interface SessionPlace {
  epic: string | null
  parts: string[]
  kehikko: string | null
  space?: string[]
}

/**
 * The record a connection with none is settled in (`settle`): the project its token names, or else the one on screen
 * (`settledPlace`); for a conversation this host started, calling before its module has its record, where the start
 * put it (`startedPlace`, #705). Null when no project can be named.
 */
function settledRecord(db: Database, issued: { module: string; token: string; projectUid: string } | null, open: ReturnType<typeof lookingAt>, inDoubt: StartsInDoubt | undefined): Recorded | null {
  const project = issued ? projectByUid(db, issued.projectUid) : (open?.project ?? null)
  const place = settledPlace(project, project ? epicSlugs(project.path) : null, open?.canvas ?? null)
  if (!place || !place.project.uid) return null
  const started = issued ? startedPlace(inDoubt, issued, place.project.id) : null
  return started ? { projectUid: place.project.uid, ...started } : { projectUid: place.project.uid, epic: place.epic, parts: place.parts, kehikko: place.kehikko }
}

function moduleRecords(deps: PlaceDeps, db: Database) {
  const kept = new Map<string, { at: number; said: Omit<Recorded, 'projectUid'> | null }>()
  /*
   * The last place each module said for a token is kept with the token in `frame.sqlite` (`keepSaid`, #566). A
   * module that did not answer (restarting, busy past `RECORD_ASK_MS`) is answered for by what it said last, so a
   * conversation it started keeps its place — across a restart of this host too — instead of losing it for one
   * call. A null place is believed only with `closed` (protocol 2.114.0): the module held the conversation and the
   * person took it off its place. A null place without it is a record not read yet (a module just restarted, a run
   * not adopted again) or a token it does not know, and "ends nothing" — so it is answered for by what was said last
   * too, and a conversation filed in a space keeps that place, and its parent role, across a restart (#629).
   */

  /* One ask per token at a time (#548): the calls of one burst (a knock's reads, a tool call's several reads) wait
     for the one answer instead of each asking the module before the first answer is kept. */
  const asking = oncePerKey<Omit<Recorded, 'projectUid'> | null>()
  /** What the module that issued a token records for it now (`RECORDED_PLACE_PATH`). */
  const ask: AskRecord = async (module, token, project) => {
    const had = kept.get(token)
    if (had && Date.now() - had.at < RECORD_KEEP_MS) return had.said
    return asking(`${module}\n${token}\n${project.path}`, () => askNow(module, token, project))
  }
  const askNow: AskRecord = async (module, token, project) => {
    const read = await readRecord(module, token, project)
    let said = read?.said ?? null
    if (said || read?.closed) keepSaid(db, token, said)
    else said = saidLast(db, token)
    if (!read) return said
    kept.set(token, { at: Date.now(), said })
    if (kept.size > 500) kept.delete(kept.keys().next().value!)
    return said
  }
  /** The record as its module says it now, kept nowhere; null when nothing says where the module answers. */
  const readRecord = async (module: string, token: string, project: Project): Promise<{ said: Omit<Recorded, 'projectUid'> | null; closed: boolean } | null> => {
    const origin = await deps.originOf(module)
    if (!origin) return null
    const control = new AbortController()
    const timer = setTimeout(() => control.abort(), RECORD_ASK_MS)
    let said: Omit<Recorded, 'projectUid'> | null = null
    let closed = false
    try {
      const url = `${origin}${RECORDED_PLACE_PATH}?${PLACE_PARAM}=${encodeURIComponent(token)}&project=${encodeURIComponent(project.path)}`
      const response = await (deps.fetch ?? fetch)(url, { signal: control.signal })
      const body = response.ok ? ((await response.json()) as { ok?: unknown; place?: Record<string, unknown> | null; closed?: unknown }) : null
      closed = body?.ok === true && body.place === null && body.closed === true
      const place = body?.ok === true ? body.place : null
      if (place && wellFormed({ epic: place.epic ?? null, parts: place.parts ?? [], kehikko: place.kehikko ?? null })) {
        said = {
          epic: (place.epic as string | null) ?? null,
          parts: (place.parts as string[]) ?? [],
          kehikko: (place.kehikko as string | null) ?? null,
          conversation: typeof place.conversation === 'string' ? place.conversation.slice(0, 128) : null,
        }
        /* The space the record keeps (protocol 2.89.0), when it is spelled as one and goes with its epic. */
        if (wellFormed({ epic: said.epic, parts: said.parts, kehikko: said.kehikko, space: place.space ?? null } as Parameters<typeof wellFormed>[0]) && Array.isArray(place.space)) {
          said.space = place.space as string[]
        }
      }
    } catch {
      said = null
    } finally {
      clearTimeout(timer)
    }
    return { said, closed }
  }

  /**
   * The skills a conversation is handed: the person's for its kehikko, and Kehikot's own at Root (`rootSkill.ts`, #938).
   * Its record is read without being kept: a module asks this while it starts a conversation, maybe before it has one,
   * and what is kept of a record is for the calls that act on it.
   */
  const skillsHanded = async (project: Project, kehikko: string | null, module: string, token: string) => {
    const [written, read] = await Promise.all([kehikko === null ? undefined : skillsForSession(project.path, kehikko), readRecord(module, token, project)])
    const record = read?.said ?? (read?.closed ? null : saidLast(db, token))
    return atRoot(record) ? withRootSkill(written ?? []) : written
  }

  return { ask, skillsHanded, invalidate: (token: string) => kept.delete(token) }
}

type PlaceRequest = {
  db: Database
  deps: PlaceDeps
  records: ReturnType<typeof moduleRecords>
  resolve(token: unknown, session: unknown): Promise<{ here: Here | null; unrecorded: Unrecorded | null }>
}

function issueToken(db: Database, records: PlaceRequest['records'], body: Record<string, unknown>) {
  const uid = typeof body.projectId === 'string' && PROJECT_ID.test(body.projectId) ? body.projectId : null
  const byUid = uid ? projectByUid(db, uid) : null
  const at = byUid ? null : projectAt(db, body.project)
  const project = byUid ?? (at?.uid ? projectByUid(db, at.uid) : null)
  if (!project || !project.uid) return reply({ ok: false, error: 'That is not a project this host holds, or it has no id yet.' }, 404)
  const kehikko = body.kehikko === null || body.kehikko === undefined ? null : body.kehikko
  if (kehikko !== null && (typeof kehikko !== 'string' || !KEY.test(kehikko))) return reply({ ok: false, error: 'kehikko is a kehikko’s key, or null.' }, 400)
  const token = typeof body.token === 'string' ? body.token : ''
  const module = typeof body.module === 'string' ? body.module : ''
  if (!issue(db, token, module, project.uid)) return reply({ ok: false, error: 'token is 22 to 64 URL-safe characters and module a module id.' }, 400)
  records.invalidate(token)
  const canvas = kehikko === null ? null : (listCanvases(db).find((one) => one.project === project.id && one.key === kehikko) ?? null)
  return { token, module, project, canvas }
}

async function placeRoute({ db, deps, records, resolve }: PlaceRequest, request: Request, url: URL): Promise<Response | null> {
  if (url.pathname === '/host/place' && request.method === 'GET') {
    const { here, unrecorded } = await resolve(url.searchParams.get(PLACE_PARAM), null)
    return reply({ ok: true, place: here ? placeWithStep(db, here, deps.open()) : null, ...(unrecorded ? { why: `No record: ${unrecorded.why}.` } : {}) })
  }

  if (url.pathname === '/host/place' && request.method === 'POST') {
    const body = await bodyOf(request)
    if (!body) return reply({ ok: false, error: 'A token is issued as a JSON object: module, token, project, kehikko.' }, 400)
    const issued = issueToken(db, records, body)
    if (issued instanceof Response) return issued
    const { token, module, project, canvas } = issued
    /* The doors of modules whose tools the person switched off for this agent module here are
       not handed to its session (`doorsHanded`, `src/shared/connections.ts`). */
    const doors = doorsHanded(canvas?.connections, module, doorsFor({ token, canvas }, deps.hostUrl(), await deps.doors(), await deps.known(), deps.doorHeaders?.()))
    const about = (deps.modules ? await deps.modules() : null) ?? undefined
    const asker = about?.find((one) => one.id === module)
    const modules = about ? modulesOn(canvas, about, doors, loadsSkillsHere({ ...(asker?.manifest ?? {}), id: module })) : undefined
    /* And the installed ones not on it that say something there (2.36.0): only with a kehikko. */
    const absent = about && canvas ? absentFrom(canvas, about, module) : undefined
    /* A module that installs skills for its own agent is told which ones the person keeps in every conversation (2.23.0). */
    const everywhere = deps.everywhere && asker?.manifest && installsSkills(asker.manifest) ? ((await deps.everywhere(module)) ?? undefined) : undefined
    /* Its unread messages, for the notes (2.41.0): only to a module that says it says them, and only then counted delivered. */
    const told = body.messages === true && deps.messagesFor ? deps.messagesFor((await resolve(token, null)).here, token) : undefined
    /* The project's notice board for it (2.114.0): only to a module that says it, which keeps what was told. */
    const notices = body.notices === true && deps.noticesFor ? deps.noticesFor((await resolve(token, null)).here, token, module) : undefined
    /* The person's skills for that kehikko (2.53.0): to every module, whatever epic the session is on. Read on every ask, so an edit reaches the next one. */
    const kehikkoSkills = await records.skillsHanded(project, canvas?.key ?? null, module, token)
    /* What an update changed for agents is not in this answer: the host says it once as its message (`agentNews.ts`, #578). */
    /* The guards of the modules placed there (2.61.0): only placed ones, none without a kehikko. */
    const guards = about ? guardsOn(canvas, about) : undefined
    return reply({ ok: true, token, doors, ...(modules ? { modules } : {}), ...(absent ? { absent } : {}), ...(everywhere ? { everywhere } : {}), ...(kehikkoSkills ? { kehikkoSkills } : {}), ...(guards ? { guards } : {}), ...(told ?? {}), ...(notices ? { notices } : {}) })
  }

  return null
}

export function placeDesk(deps: PlaceDeps) {
  const { db } = deps
  ensureDoorPlaces(db)
  const records = moduleRecords(deps, db)
  const { ask } = records

  /* The asks an older host filed in the Inbox ("which epic is this conversation for?") go, once: nothing files them now. */
  if (deps.inbox) for (const gone of deps.inbox.forgetAll(HOST_ID, ASK_PREFIX)) deps.changed(gone.project, gone.rev)

  /**
   * Settle a connection with no readable record in a place, with nobody asked (`settledPlace`):
   * the project its token names, or else the one on screen. A conversation this host started, calling
   * before its module has its record, is settled where the start put it (`startedPlace`, #705). Null
   * when it has a record already, or no project can be named.
   */
  function settle(session: string, token: unknown): Here | null {
    const had = sessionOf(db, session)
    if (!had || had.place) return null
    const stored = settledRecord(db, issuerOf(db, token), lookingAt(db, deps.open()), deps.inDoubt)
    return stored && record(db, session, stored) ? hereOf(db, stored, 'session') : null
  }

  /**
   * The place a door call is in, from its token or its MCP session's record. With `settling` (a
   * tool call at the door), a session with neither is settled in one now, and `settled` says so.
   */
  async function resolve(token: unknown, session: unknown, settling = false): Promise<{ here: Here | null; unrecorded: Unrecorded | null; settled?: boolean }> {
    const found = await resolveHere(db, token, session, ask)
    if (found.here || !settling || typeof session !== 'string') return found
    const here = settle(session, token)
    return here ? { ...found, here, settled: true } : found
  }

  function recordFor(session: string, project: Project, place: { epic: string | null; parts: string[]; kehikko: string | null; space?: string[] | null }): Here | null {
    if (!project.uid) return null
    const stored: Recorded = { projectUid: project.uid, ...place, named: true }
    if (!record(db, session, stored)) return null
    return hereOf(db, stored, 'session')
  }

  /** What the MCP door is handed: sessions and records. */
  const places = {
    open: (client: string) => openSession(db, client),
    bind: recordFor,
  }

  const context = { deps, db, records, resolve }
  const route = (request: Request, url: URL) => placeRoute(context, request, url)

  /**
   * `sessions.placeOf` (protocol 2.85.0): the place the agent session with this id is filed under in
   * the project at `root`, from the same records a door call is answered from — each token issued in
   * that project, asked of the module that issued it (`ask`, kept for a moment like every other ask),
   * the most recently used first. The record whose conversation is that session wins; none: null.
   * Reads nothing in the project and names no module.
   */
  async function placeOfSession(root: string, session: string): Promise<SessionPlace | null> {
    const at = projectAt(db, root)
    if (!at?.uid || !session) return null
    const project = projectByUid(db, at.uid)
    if (!project) return null
    const tokens = tokensOf(db, at.uid)
    for (let i = 0; i < tokens.length; i += 8) {
      const batch = tokens.slice(i, i + 8)
      const said = await Promise.all(batch.map((one) => ask(one.module, one.token, project).catch(() => null)))
      const found = said.find((one) => one?.conversation === session)
      /* The space by its path of ids when the record keeps one (protocol 2.89.0), `[]` being Root (2.142.0). */
      if (found) return { epic: found.epic, parts: found.parts, kehikko: found.kehikko, ...(found.space ? { space: [...found.space] } : {}) }
    }
    return null
  }

  return { route, places, resolve, placeOfSession }
}
