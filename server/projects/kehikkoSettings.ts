import { listCanvases, type Canvas } from './canvases.ts'
import type { Database } from 'bun:sqlite'

import { NO_SETTINGS, takesPlaceNews, type KehikkoSettings } from '../../src/shared/kehikkoSettings.ts'

/**
 * Local frame.sqlite only. An explicit space (including '' for Root) uses space_agents.
 * Omitted space addresses the legacy layout store for migration and compatibility tests.
 * Person-only routes validate the space and available modules before applying a choice.
 */

const ready = new WeakSet<Database>()

export function ensureKehikkoSettings(db: Database): void {
  if (ready.has(db)) return
  db.exec(`
    -- A kehikko's own settings, per project and kehikko key: the person's (kehikkoSettings.ts).
    create table if not exists kehikko_settings (
      project integer not null references projects(id) on delete cascade,
      key     text    not null,
      primary_module text,
      secondary_module text,
      later   text    not null default '[]',
      at      integer not null,
      primary key (project, key)
    );
  `)
  if (!db.query("select 1 from pragma_table_info('kehikko_settings') where name = 'secondary_module'").get()) {
    db.exec('alter table kehikko_settings add column secondary_module text')
  }
  if (!db.query("select 1 from pragma_table_info('kehikko_settings') where name = 'tertiary_module'").get()) {
    db.exec('alter table kehikko_settings add column tertiary_module text')
  }
  ready.add(db)
}

const KEY = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/
const MODULE = /^[a-z0-9][a-z0-9._-]{0,199}$/

const strings = (text: string): string[] => {
  try {
    const parsed = JSON.parse(text) as unknown
    return Array.isArray(parsed) ? parsed.filter((one): one is string => typeof one === 'string') : []
  } catch {
    return []
  }
}

/** One kehikko's settings; the defaults when nothing was kept. */
export function readKehikkoSettings(db: Database, project: number, key: string, space?: string): KehikkoSettings {
  ensureKehikkoSettings(db)
  const row = db
    .query<{ primary_module: string | null; secondary_module: string | null; tertiary_module: string | null; later: string; conflict?: number }, [number, string]>(space === undefined ? 'select * from kehikko_settings where project = ? and key = ?' : 'select * from space_agents where project = ? and key = ?')
    .get(project, space ?? key)
  if (!row && space !== undefined && db.query('select 1 from pending_space_agents where project=?').get(project)) {
    return { primary: null, later: [], conflict: true }
  }
  return row ? { ...(row.conflict ? { conflict: true } : {}), primary: row.primary_module, secondary: row.secondary_module, tertiary: row.tertiary_module, later: strings(row.later) } : { ...NO_SETTINGS, later: [] }
}

// Two different sole agents cannot both implicitly own the same space.
export function routingSettings(db: Database, project: number, key: string, space: string | undefined,
  agentsOn: (project: number, key: string, canvas?: Canvas) => readonly string[]): KehikkoSettings {
  const settings = readKehikkoSettings(db, project, key, space)
  if (space === undefined || settings.primary || settings.conflict) return settings
  const candidates = new Set<string>()
  for (const canvas of listCanvases(db)) {
    if (canvas.project !== project) continue
    const agents = agentsOn(project, canvas.key, canvas)
    if (agents.length === 1) candidates.add(agents[0]!)
    if (candidates.size > 1) return { ...settings, conflict: true }
  }
  return settings
}

export type KehikkoSettingsEdit = { primary: string | null } | { secondary: string | null } | { tertiary: string | null } | { later: readonly string[] }

/**
 * The person's act: choose a primary (one of `agents`, the agent modules on the kehikko now), clear
 * it, or put the choice off for the agent modules there now. Choosing clears Later. Refused with a
 * sentence when the module is not an agent module on that kehikko.
 */
export function editKehikkoSettings(
  db: Database,
  project: number,
  key: string,
  edit: KehikkoSettingsEdit,
  agents: readonly string[],
  clock: () => number = () => Date.now(),
  space?: string,
): { ok: true; settings: KehikkoSettings } | { ok: false; why: string; status: number } {
  ensureKehikkoSettings(db)
  if (!KEY.test(key)) return { ok: false, why: 'That is not a kehikko this host keeps settings for.', status: 400 }
  const was = readKehikkoSettings(db, project, key, space)
  if (was.conflict && (!('primary' in edit) || !edit.primary)) return { ok: false, why: 'Choose a primary to resolve the old layout settings.', status: 409 }
  let next: KehikkoSettings
  if ('primary' in edit) {
    const primary = edit.primary
    if (primary !== null && (!MODULE.test(primary) || !agents.includes(primary))) {
      return { ok: false, why: 'That module is not an agent on this kehikko, so it cannot be its primary agent.', status: 400 }
    }
    const secondary = primary && primary !== was.secondary ? was.secondary : null
    next = { primary, secondary, tertiary: secondary && primary !== was.tertiary ? was.tertiary : null, later: primary === null ? was.later : [] }
  } else if ('secondary' in edit) {
    const secondary = edit.secondary
    if (secondary !== null && (!was.primary || !agents.includes(was.primary) || secondary === was.primary || !MODULE.test(secondary) || !agents.includes(secondary))) {
      return { ok: false, why: 'Choose a primary agent and a different secondary agent on this kehikko.', status: 400 }
    }
    next = { ...was, secondary, tertiary: secondary && secondary !== was.tertiary ? was.tertiary : null }
  } else if ('tertiary' in edit) {
    const { tertiary } = edit
    const { primary, secondary } = was
    if (tertiary !== null && (!primary || !secondary || new Set([primary, secondary, tertiary]).size !== 3 ||
      ![primary, secondary, tertiary].every(id => MODULE.test(id) && agents.includes(id)))) {
      return { ok: false, why: 'Choose three different agents on this kehikko.', status: 400 }
    }
    next = { ...was, tertiary }
  } else {
    next = { ...was, later: [...new Set(edit.later)].filter((one) => MODULE.test(one)).slice(0, 64) }
  }
  db.query(
    `insert into ${space === undefined ? "kehikko_settings" : "space_agents"} (project, key, primary_module, secondary_module, tertiary_module, later, at) values (?, ?, ?, ?, ?, ?, ?)
     on conflict (project, key) do update set primary_module = excluded.primary_module, secondary_module = excluded.secondary_module, tertiary_module = excluded.tertiary_module, later = excluded.later, at = excluded.at${space === undefined ? "" : ", conflict = 0"}`,
  ).run(project, space ?? key, next.primary, next.secondary ?? null, next.tertiary ?? null, JSON.stringify(next.later), clock())
  return { ok: true, settings: next }
}

/**
 * Whether a session of `module`, at kehikko `key` in `project`, is handed news to a place. A session
 * at no kehikko is handed it, as before; at one, only the primary's sessions when one is chosen.
 */
export function takesNewsAt(db: Database, project: number, key: string | null, module: string, agentsOn: (project: number, key: string, canvas?: Canvas) => readonly string[], space?: string): boolean {
  if (key === null && space === undefined) return true
  key ??= ""
  const settings = routingSettings(db, project, key, space, agentsOn)
  if (space !== undefined) return !settings.conflict && (!settings.primary || settings.primary === module)
  if (settings.primary === null) return true
  return takesPlaceNews(module, agentsOn(project, key), settings)
}
