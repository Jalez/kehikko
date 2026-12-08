import type { Database } from 'bun:sqlite'
import { LIMITS, changedSince, type AgentChange, type AgentMessage, type HostChanges, type SessionModule } from 'kehikot-module-protocol'

/**
 * What an update changed for agents, told once to the sessions it concerns (#578).
 *
 * When this host starts on a new version, or a module's copy is updated, the "For agents" lines of
 * every release in between (Kehikot's own from `FOR_AGENTS.md` and `for-agents/`, a module's from the
 * `notes/<version>.md` of the copy it runs: `agentChanges.ts`) are said in words, as the host's own
 * message, to every session of each project they concern: Kehikot's to every project held here, a
 * module's to the projects whose kehikot place it. The block is the protocol's one rule for it
 * (`changedSince`), so it reads the same in every agent module.
 *
 * It goes through the message record (`agentMessages.ts`), addressed to the project, so it is what any
 * message is: typed in between tools by the module that runs a session, or said in its notes, once
 * per session (its cursor), and still unread for a session that starts within a day
 * (`LIMITS.MESSAGES_UNREAD_MS`). `my_place` says it for that day too (`newsWords`). An update whose
 * releases say nothing to agents says nothing. The place answer no longer carries these lines, so a
 * session is not told the same at its next prompt as well.
 *
 * The versions last seen are kept in `frame.sqlite` (`agent_news_versions`), never in a project. A
 * source seen for the first time is recorded and says nothing: what it brought is the start's own. A
 * version that went back (a pin to an older release) says nothing either (`changesBetween`).
 *
 * The host names no module itself: a module is said by its registered name, as the rule says it.
 */

/** Who the news is from: the host, under an id of its own, read as `⟦Kehikot updated · report #N⟧`. */
export const UPDATED_FROM = { module: 'kehikot.host.updates', name: 'Kehikot updated' } as const

/** The key Kehikot's own version is kept under. */
const HOST_SOURCE = 'kehikot.host'

/** A module as the news reads it: its registered name and what its copy runs. */
export interface NewsModule {
  id: string
  name: string
  version: string | null
  changes: readonly AgentChange[]
}

export interface NewsDeps {
  db: Database
  /** Kehikot's own newest number and changes (`hostChanges`); null when it has none. */
  host(): HostChanges | null
  /** Every registered module, with its copy's version and changes (`changesOfCopy`). */
  modules(): readonly NewsModule[]
  /** Every project held here. */
  projects(): readonly number[]
  /** Every kehikko, for which projects place which module. */
  canvases(): readonly { project: number | null; placements: readonly { i: string }[] }[]
  /** Say it to every session of a project (`messages.send`, to the project). */
  send(project: number, body: string): unknown
  now?: () => number
}

export function ensureAgentNews(db: Database): void {
  db.exec(`
    create table if not exists agent_news_versions (
      source  text    primary key,
      version text    not null,
      at      integer not null
    );
  `)
}

/**
 * Look once: record what runs now, and say what changed since the version last seen to the projects
 * it concerns. Called at start and after every sweep of the registrations; cheap when nothing moved.
 * Returns the projects told.
 */
export function lookForNews(deps: NewsDeps): number[] {
  ensureAgentNews(deps.db)
  const now = deps.now?.() ?? Date.now()
  const was = new Map(deps.db.query<{ source: string; version: string }, []>('select source, version from agent_news_versions').all().map((row) => [row.source, row.version]))
  const keep = deps.db.query('insert into agent_news_versions (source, version, at) values (?, ?, ?) on conflict (source) do update set version = excluded.version, at = excluded.at')

  const host = deps.host()
  const sources: (NewsModule & { host: boolean })[] = [
    ...(host ? [{ id: HOST_SOURCE, name: 'Kehikot', version: host.version, changes: host.changes, host: true }] : []),
    ...deps.modules().map((one) => ({ ...one, host: false })),
  ]
  const updated: { source: NewsModule & { host: boolean }; from: string }[] = []
  for (const source of sources) {
    if (!source.version) continue
    const before = was.get(source.id)
    if (before === source.version) continue
    keep.run(source.id, source.version, now)
    if (before) updated.push({ source, from: before })
  }
  if (!updated.length) return []

  const placedIn = new Map<string, Set<number>>()
  for (const canvas of deps.canvases()) {
    if (canvas.project === null) continue
    for (const placement of canvas.placements) placedIn.set(placement.i, (placedIn.get(placement.i) ?? new Set()).add(canvas.project))
  }
  const own = updated.find((one) => one.source.host)
  const told: number[] = []
  for (const project of deps.projects()) {
    const modules = updated.filter((one) => !one.source.host && placedIn.get(one.source.id)?.has(project))
    const text = changedSince(
      {
        place: null,
        self: { module: UPDATED_FROM.module, name: UPDATED_FROM.name, door: '' },
        host: own ? { version: own.source.version!, changes: [...own.source.changes] } : null,
        modules: modules.map((one): SessionModule => ({ module: one.source.id, name: one.source.name, summary: '', door: null, skills: [], version: one.source.version!, changes: [...one.source.changes] })),
      },
      { key: null, modules: null, ...(own ? { host: own.from } : {}), versions: Object.fromEntries(modules.map((one) => [one.source.id, one.from])) },
    )
    if (!text) continue
    deps.send(project, text)
    told.push(project)
  }
  return told
}

/**
 * What `my_place` says of the updates of the last day, from the messages they were said in (newest
 * first, as `AgentMessages.all` lists them): the same words, for a session that wants them again or
 * started after. Nothing when there were none.
 */
export function newsWords(messages: readonly AgentMessage[], now: number = Date.now()): string {
  const fresh = now - LIMITS.MESSAGES_UNREAD_MS
  const said = messages.filter((one) => one.from.module === UPDATED_FROM.module && one.from.session === null && Date.parse(one.at) >= fresh)
  if (!said.length) return ''
  return `Updated in the last day (each said once as a message under ⟦${UPDATED_FROM.name}⟧):\n${said
    .reverse()
    .map((one) => one.body)
    .join('\n')}`
}
