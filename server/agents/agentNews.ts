import type { Database } from 'bun:sqlite'
import { changedSince, compareVersions, type AgentChange, type HostChanges, type SessionModule } from 'kehikot-module-protocol'

import { UPDATED_FROM } from '../messages/updateNews.ts'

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
 * (`LIMITS.MESSAGES_UNREAD_MS`). `my_place` says it for that day too (`newsWords`, `messages/updateNews.ts`). An update whose
 * releases say nothing to agents says nothing. The place answer no longer carries these lines, so a
 * session is not told the same at its next prompt as well.
 *
 * The versions last seen are kept in `frame.sqlite` (`agent_news_versions`), never in a project. A
 * source seen for the first time is recorded and says nothing: what it brought is the start's own. A
 * version that went back (a pin to an older release) says nothing either (`changesBetween`).
 *
 * And what each project was told, release by release (`agent_news_told`, #890): a release is said to a
 * project once, whatever the versions do after. Without it a version that went back and forth (two hosts
 * on one frame.sqlite, a restart onto the other build, a pin and its undo) said the same release again on
 * every return to the newer one, because the version last seen was the older. Every release at or below
 * the version a source was last seen at counts as known too, so an install that predates the table is not
 * told again what it already ran.
 *
 * The host names no module itself: a module is said by its registered name, as the rule says it.
 */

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
    create table if not exists agent_news_told (
      project integer not null,
      source  text    not null,
      version text    not null,
      at      integer not null,
      primary key (project, source, version)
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
  const projects = deps.projects()
  const known = deps.db.query<{ version: string }, [number, string]>('select version from agent_news_told where project = ? and source = ?')
  const mark = deps.db.query('insert or ignore into agent_news_told (project, source, version, at) values (?, ?, ?, ?)')
  /* What a source ran before this look is known to every project: its releases up to then are never news again (#890). */
  for (const { source, from } of updated)
    for (const project of projects) for (const change of source.changes) if (compareVersions(change.version, from) <= 0) mark.run(project, source.id, change.version, now)
  /* Only the releases this project was not told yet; a source left with none says nothing. */
  const fresh = <T extends { source: NewsModule & { host: boolean } }>(project: number, one: T): T => {
    const told = new Set(known.all(project, one.source.id).map((row) => row.version))
    return { ...one, source: { ...one.source, changes: one.source.changes.filter((change) => !told.has(change.version)) } }
  }
  const told: number[] = []
  for (const project of projects) {
    const news = updated.map((one) => fresh(project, one)).filter((one) => one.source.changes.length > 0)
    const own = news.find((one) => one.source.host)
    const modules = news.filter((one) => !one.source.host && placedIn.get(one.source.id)?.has(project))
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
    for (const one of [...(own ? [own] : []), ...modules]) for (const change of one.source.changes) mark.run(project, one.source.id, change.version, now)
    told.push(project)
  }
  return told
}
