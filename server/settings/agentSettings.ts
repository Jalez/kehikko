import type { Database } from 'bun:sqlite'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

import {
  DEFAULT_SETTINGS,
  settingsStored,
  type AgentSettings,
  type SettingsAnswer,
  type SetupHolder,
  type StartHook,
  type SyncStatus,
} from '../../src/shared/agentSettings.ts'
import { noticesPatched } from '../../src/shared/trackerNotices.ts'
import { readNotices, writeNotices } from '../inbox/trackerNotices.ts'
import { keepRunningChange, keepRunningProjects, KEEP_RUNNING_DEFAULT, readKeepRunning, writeKeepRunning } from '../modules/keepRunning.ts'
import { chimePatched } from '../../src/shared/chime.ts'
import { readChime, writeChime } from './chime.ts'
import { readSorts, readVisits, writeSorts } from '../projects/pickerOrder.ts'
import { sortsPatched } from '../../src/shared/pickerOrder.ts'
import { autoUpdatesChange, readAutoUpdates, writeAutoUpdates } from '../modules/autoUpdates.ts'
import { readGithubShare, writeGithubShare } from '../git/githubShare.ts'
import { shareChange } from '../../src/shared/githubShare.ts'
import { inboxColourChange, readInboxColour, writeInboxColour } from '../inbox/inboxCount.ts'
import { readAppearance, writeAppearance } from './appearance.ts'
import { appearancePatched } from '../../src/shared/appearance.ts'
import { STARTS_MOST, startsMostChange, startsRuleChange } from '../../src/shared/serviceCalls.ts'
import { readStartsMost, readStartsRule, writeStartsMost, writeStartsRule } from './startsRule.ts'
import type { RouteTable } from '../base/routes.ts'
import { careChange, CARE_BOUNDS } from '../../src/shared/checkoutCare.ts'
import { readCare, writeCare } from '../projects/checkoutCare.ts'

/**
 * The copy of the agent setup choice (`src/shared/agentSettings.ts` has the shape
 * and the words), kept on this machine: one row of `settings` in `frame.sqlite`.
 * The choice is the agent module's (protocol 2.91.0, `agent.setup`); the copy is
 * read from it (`agentSetup.ts`) so the server's sync acts on it with no page
 * open and while the module sleeps.
 *
 * Beside them, `agent_made`: every entry in the agent's MCP list that Kehikot
 * made (from the sync, or from a press in a module's Tools window) or found
 * pointing exactly at a module's door. It is how the sync knows which entries
 * are its own to re-point when a door moves and to remove when a module is
 * uninstalled; an entry not in it is never changed by the sync.
 *
 * The routes: `GET /host/settings` (the settings, what the sync last found, and
 * the start hook's state) and `POST /host/settings` (a change of one of the
 * host's own settings). The POST is in `PAGE_ONLY`, and no MCP tool changes a
 * setting.
 */

const KEY = 'agents'

export function ensureSettings(db: Database): void {
  db.exec(`
    create table if not exists settings (
      key   text primary key,
      value text not null
    );
    create table if not exists agent_made (
      provider text not null,
      module   text not null,
      name     text not null,
      url      text not null,
      title    text not null default '',
      at       integer not null,
      primary key (provider, module)
    );
    create table if not exists skill_left (
      name   text primary key,
      module text not null,
      at     integer not null
    );
    create table if not exists skill_bound_left (
      name   text primary key,
      module text not null,
      at     integer not null
    );
  `)
}

/**
 * Kehikko-bound skills (protocol 2.12.0) left in the person's skills folder
 * because they changed them, by name: said once (`agentSync.ts`), forgotten
 * when the folder is no longer an edited install of that module's.
 */
export function boundLeft(db: Database): Map<string, string> {
  const rows = db.query<{ name: string; module: string }, []>('select name, module from skill_bound_left').all()
  return new Map(rows.map((row) => [row.name, row.module]))
}

export function recordBoundLeft(db: Database, name: string, module: string, now = Date.now()): void {
  db.query(
    'insert into skill_bound_left (name, module, at) values (?, ?, ?) on conflict (name) do update set module = excluded.module, at = excluded.at',
  ).run(name, module, now)
}

export function forgetBoundLeft(db: Database, name: string): void {
  db.query('delete from skill_bound_left where name = ?').run(name)
}

/**
 * Skills of an uninstalled module that the person changed, so they were left
 * where they are — remembered so that is said once, not on every run.
 */
export function leftSkills(db: Database): Map<string, string> {
  const rows = db.query<{ name: string; module: string }, []>('select name, module from skill_left').all()
  return new Map(rows.map((row) => [row.name, row.module]))
}

export function recordLeft(db: Database, name: string, module: string, now = Date.now()): void {
  db.query(
    'insert into skill_left (name, module, at) values (?, ?, ?) on conflict (name) do update set module = excluded.module, at = excluded.at',
  ).run(name, module, now)
}

export function forgetLeft(db: Database, name: string): void {
  db.query('delete from skill_left where name = ?').run(name)
}

export function readSettings(db: Database): AgentSettings {
  const row = db.query<{ value: string }, [string]>('select value from settings where key = ?').get(KEY)
  if (!row) return DEFAULT_SETTINGS
  try {
    return settingsStored(JSON.parse(row.value))
  } catch {
    return DEFAULT_SETTINGS
  }
}

export function writeSettings(db: Database, settings: AgentSettings): void {
  db.query('insert into settings (key, value) values (?, ?) on conflict (key) do update set value = excluded.value').run(
    KEY,
    JSON.stringify(settings),
  )
}

/** One entry Kehikot made, or adopted, in an agent's MCP list. */
export interface Made {
  module: string
  name: string
  url: string
  /** The module's name when it was made, for the line said when it is removed. */
  title: string
}

const PROVIDER = 'claudeCode'

export function madeEntries(db: Database): Made[] {
  return db
    .query<Made, [string]>('select module, name, url, title from agent_made where provider = ? order by module')
    .all(PROVIDER)
}

export function recordMade(db: Database, made: Made, now = Date.now()): void {
  db.query(
    `insert into agent_made (provider, module, name, url, title, at) values (?, ?, ?, ?, ?, ?)
     on conflict (provider, module) do update set name = excluded.name, url = excluded.url, title = excluded.title, at = excluded.at`,
  ).run(PROVIDER, made.module, made.name, made.url, made.title, now)
}

export function forgetMade(db: Database, module: string): void {
  db.query('delete from agent_made where provider = ? and module = ?').run(PROVIDER, module)
}

type Env = Record<string, string | undefined>

/**
 * Claude Code's settings file, where the Claude module's SessionStart hook
 * goes. Resolved the way `claudeSkillsDir` resolves the skills folder, so
 * `CLAUDE_CONFIG` (the test suite's scratch config) moves it too.
 */
export function claudeSettingsFile(env: Env = process.env): string {
  if (env.CLAUDE_CONFIG) return join(dirname(env.CLAUDE_CONFIG), '.claude', 'settings.json')
  if (env.CLAUDE_CONFIG_DIR) return join(env.CLAUDE_CONFIG_DIR, 'settings.json')
  return join(env.HOME || homedir(), '.claude', 'settings.json')
}

/**
 * Whether the Claude module's start hook is in that file. READ ONLY: the host
 * never writes it; the Claude module adds the entry on a person's press. The
 * entry is recognised as the module recognises it: a SessionStart entry that
 * runs its `started.sh` with its registration.
 */
export function startHook(file = claudeSettingsFile()): StartHook {
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch (error) {
    return { file, on: (error as NodeJS.ErrnoException).code === 'ENOENT' ? false : null }
  }
  try {
    const parsed = JSON.parse(text) as { hooks?: { SessionStart?: unknown } } | null
    const start = parsed && typeof parsed === 'object' ? parsed.hooks?.SessionStart : undefined
    const said = Array.isArray(start) ? JSON.stringify(start) : ''
    return { file, on: said.includes('started.sh') && said.includes('kehikot.claude.json') }
  } catch {
    return { file, on: null }
  }
}

const BODY_MAX = 64 * 1024

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })

export interface SettingsDeps {
  db: Database
  /** What the sync last found. */
  status(): SyncStatus
  /** The agent module that holds the choice, when one is running (`agentSetup.ts`). */
  setup?(): SetupHolder | null
  /** The tracker notices setting changed: every project's notices again. */
  noticesChanged?(): void
  /** A project's "Keep this project's modules running" changed: decide again what runs. */
  /** Whether a project id is one this host has; a change for another is refused. */
  projectKnown?(project: number): boolean
  modulesChanged?(project: number, keep: boolean): void
  /** "Keep modules up to date automatically" changed (`autoUpdates.ts`). */
  updatesChanged?(auto: boolean): void
  skillsAt(): string
  hook?(): StartHook
}

/**
 * `GET /host/settings` and `POST /host/settings`.
 *
 * A POST is a change of the tracker notices (`{ notices: { on, scope, events } }`,
 * any subset), "Keep this project's modules running" (`{ modules: { project, keep } }`,
 * `keepRunning.ts`), "Keep modules up to date automatically" (`{ updates: { auto } }`,
 * `autoUpdates.ts`), how the project, epic and kehikko pickers are ordered
 * (`{ picker: { epics: 'recent' } }`, `pickerOrder.ts`), Settings › Appearance
 * (`{ appearance: { rows, foldRows, theme, border, background } }`, any subset;
 * `appearance.ts`), whether agents may start agents and how many (`{ starts: { rule } }`, `{ starts: { most: { running, hour } } }`, `startsRule.ts`). Turning the agent setup on or off, and leaving a module
 * out of it, are the agent module's own settings (`agentSetup.ts`): the page
 * changes them through `/host/module-settings/set`, and a `{ settings }` or
 * `{ except }` change here is refused.
 */
/** What `settingsRoute` answers (`routes.ts`); any other method on its path is a 405. The POST is the page's alone. */
export const AGENT_SETTINGS_ROUTES = {
  settings: { method: 'GET', path: '/host/settings' },
  editSettings: { method: 'POST', path: '/host/settings', pageOnly: true },
} as const satisfies RouteTable

/** A change that is only a row to write: null when it was written, why not in words, or undefined when the body names none. */
function written(db: Database, body: { github?: unknown; starts?: unknown; checkouts?: unknown }): string | null | undefined {
  if (body.checkouts !== undefined) {
    const change = careChange(body.checkouts)
    if (change === null) return `A change of the worktree folder settings is { folders: <${CARE_BOUNDS.folders.min} to ${CARE_BOUNDS.folders.max}>, quietDays: <${CARE_BOUNDS.quietDays.min} to ${CARE_BOUNDS.quietDays.max}> }, either or both.`
    writeCare(db, change)
    return null
  }
  if (body.github !== undefined) {
    const share = shareChange(body.github)
    if (share === null) return 'A change of the GitHub share is { share: <whole percent from 5 to 50> }.'
    writeGithubShare(db, share)
    return null
  }
  if (body.starts === undefined) return undefined
  const rule = startsRuleChange(body.starts)
  const most = startsMostChange(body.starts)
  if (rule !== null) writeStartsRule(db, rule)
  else if (most !== null) writeStartsMost(db, most)
  else return `A change of agents starting agents is { rule: "never" | "limits" }, or { most: { running: <1 to ${STARTS_MOST.running.max}>, hour: <1 to ${STARTS_MOST.hour.max}> } }, either or both.`
  return null
}

export function settingsRoute(deps: SettingsDeps) {
  const answer = (): SettingsAnswer => ({
    ok: true,
    settings: readSettings(deps.db),
    status: deps.status(),
    hook: (deps.hook ?? (() => startHook()))(),
    notices: readNotices(deps.db),
    modules: { default: KEEP_RUNNING_DEFAULT, projects: keepRunningProjects(deps.db) },
    updates: { auto: readAutoUpdates(deps.db) },
    github: { share: readGithubShare(deps.db) },
    chime: readChime(deps.db),
    inbox: { colour: readInboxColour(deps.db) },
    starts: { rule: readStartsRule(deps.db), most: readStartsMost(deps.db) },
    checkouts: readCare(deps.db),
    appearance: readAppearance(deps.db),
    picker: readSorts(deps.db),
    visits: readVisits(deps.db),
    skillsAt: deps.skillsAt(),
    setup: deps.setup?.() ?? null,
  })

  return async (request: Request, url: URL): Promise<Response | null> => {
    if (url.pathname !== AGENT_SETTINGS_ROUTES.settings.path) return null
    if (request.method === 'GET') return json(answer())
    if (request.method !== 'POST') return json({ ok: false, why: 'GET or POST.' }, 405)

    const raw = await request.text()
    if (raw.length > BODY_MAX) return json({ ok: false, why: 'That request is too large.' }, 413)
    let body: { settings?: unknown; except?: unknown; notices?: unknown; modules?: unknown; updates?: unknown; github?: unknown; chime?: unknown; picker?: unknown; inbox?: unknown; appearance?: unknown; starts?: unknown; checkouts?: unknown }
    try {
      body = JSON.parse(raw)
    } catch {
      return json({ ok: false, why: 'The body is not JSON.' }, 400)
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ ok: false, why: 'The body is a JSON object.' }, 400)

    if (body.notices !== undefined) {
      const next = noticesPatched(readNotices(deps.db), body.notices)
      if (!next) return json({ ok: false, why: 'That is not a change the tracker notices take.' }, 400)
      writeNotices(deps.db, next)
      deps.noticesChanged?.()
      return json(answer())
    }

    if (body.modules !== undefined) {
      const change = keepRunningChange(body.modules)
      if (change === null) return json({ ok: false, why: 'A change of a project’s running modules is { project: <its id>, keep: true | false }.' }, 400)
      if (deps.projectKnown && !deps.projectKnown(change.project)) return json({ ok: false, why: 'Kehikot does not know that project.' }, 404)
      if (change.keep !== readKeepRunning(deps.db, change.project)) {
        writeKeepRunning(deps.db, change.project, change.keep)
        deps.modulesChanged?.(change.project, change.keep)
      }
      return json(answer())
    }

    if (body.picker !== undefined) {
      const next = sortsPatched(readSorts(deps.db), body.picker)
      if (!next) return json({ ok: false, why: 'A change of a picker’s order is { projects | epics | kehikot: "az" | "recent" }.' }, 400)
      writeSorts(deps.db, next)
      return json(answer())
    }

    if (body.inbox !== undefined) {
      const colour = inboxColourChange(body.inbox)
      if (colour === null) return json({ ok: false, why: 'A change of the bar’s Inbox count is { colour: true } or { colour: false }.' }, 400)
      writeInboxColour(deps.db, colour)
      return json(answer())
    }

    if (body.appearance !== undefined) {
      const next = appearancePatched(readAppearance(deps.db), body.appearance)
      if (!next) return json({ ok: false, why: 'That is not a change Appearance takes.' }, 400)
      writeAppearance(deps.db, next)
      return json(answer())
    }

    if (body.chime !== undefined) {
      const next = chimePatched(readChime(deps.db), body.chime)
      if (!next) return json({ ok: false, why: 'That is not a change the Inbox chime takes.' }, 400)
      writeChime(deps.db, next)
      return json(answer())
    }

    if (body.updates !== undefined) {
      const auto = autoUpdatesChange(body.updates)
      if (auto === null) return json({ ok: false, why: 'A change of the module updates is { auto: true } or { auto: false }.' }, 400)
      if (auto !== readAutoUpdates(deps.db)) {
        writeAutoUpdates(deps.db, auto)
        deps.updatesChanged?.(auto)
      }
      return json(answer())
    }

    const why = written(deps.db, body)
    if (why !== undefined) return why === null ? json(answer()) : json({ ok: false, why }, 400)

    if (body.settings !== undefined || body.except !== undefined) {
      return json({ ok: false, why: 'Whether your agent is set up outside Kehikot, and which modules are left out, are chosen in the settings of the agent module that offers it.' }, 400)
    }
    return json({ ok: false, why: 'A change names one of these settings.' }, 400)
  }
}
