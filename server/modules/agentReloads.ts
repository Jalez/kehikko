import type { Database } from 'bun:sqlite'

import { failedTwice, restartPaceRefusal, type PastRestart } from '../../src/shared/agentRestart.ts'
import { PACE, RULE_DEFAULTS, paceRefusal, type AgentRule, type PastReload, type ReloadMark } from '../../src/shared/frameReload.ts'
import { json, routes, type Desk, type RouteTable } from '../base/routes.ts'

/**
 * What agents reloaded, and what the person lets them: the record behind `reload_container`
 * (`server/mcp/tools/reloadContainer.ts`), whose rules are `src/shared/frameReload.ts`.
 *
 * Both in `frame.sqlite`, for this computer: a module's process and its page are the computer's and
 * not a project's, so a rule kept per project would promise what it cannot hold; and the paces are
 * read from the record, so a host that restarts has not forgotten that an agent is in a loop.
 *
 * ## Who may change the rule
 *
 * The person, in the page (`POST /host/agent-reload`, the page's alone). No MCP tool reads it or
 * changes it, beyond the sentence a refusal says. The rule is the host's and never the module's: a
 * module does not get to decide that agents may reload it.
 *
 * `restart` is kept beside `reload`, with its default (`ask`), for `restart_module`
 * (`server/mcp/tools/restartModule.ts`), and `over_work` (off unless the person turns it on) says
 * whether agents may restart it while it runs something. Its restarts are `agent_restarts`: asked,
 * made, whether the server came back, and whether the person has taken the mark off its containers.
 * A restart that failed for the second time in a while is `stuck`: an item that needs the person.
 */

/** How many reloads are kept: more than any pace reads, and a record somebody can look back in. */
const KEPT = 500

export function ensureAgentReloads(db: Database): void {
  db.exec(`
    create table if not exists agent_reloads (
      id           integer primary key,
      at           integer not null,
      module       text not null,
      kehikko      integer not null,
      project      integer,
      by           text not null,
      conversation text,
      reason       text not null,
      done         integer not null default 0,
      ms           integer
    );
    create table if not exists agent_restart_rules (
      module  text primary key,
      reload  text,
      restart text,
      at      integer not null
    );
    create table if not exists agent_restarts (
      id           integer primary key,
      at           integer not null,
      module       text not null,
      project      integer,
      by           text not null,
      conversation text,
      session      text,
      asker        text,
      reason       text not null,
      status       text not null,
      ms           integer,
      settled      integer,
      seen         integer not null default 0
    );
  `)
  const columns = db.query<{ name: string }, []>('pragma table_info(agent_restart_rules)').all()
  if (!columns.some((one) => one.name === 'over_work')) db.exec('alter table agent_restart_rules add column over_work integer')
}

/**
 * Where an agent's restart stands: `asked` waits for the person's answer, `declined` they said Not now,
 * `going` is being made, `done` came back, `failed` did not.
 */
export type RestartStatus = 'asked' | 'declined' | 'going' | 'done' | 'failed' | 'stuck'

/** One restart, as the record holds it. `asker` and `session` are the conversation that asked: who is told. */
export interface RestartRow {
  id: number
  at: number
  module: string
  project: number | null
  by: string
  conversation: string | null
  session: string | null
  asker: string | null
  reason: string
  status: RestartStatus
  ms: number | null
  settled: number | null
  seen: number
}

/** How long the mark of an agent's restart stays on its containers when nobody presses it. */
export const RESTART_MARK_MS = 24 * 60 * 60_000

/** One reload, as it begins: where, who, why. */
export interface Reload {
  module: string
  kehikko: number
  project: number | null
  by: string
  conversation: string | null
  reason: string
}

export class AgentReloads {
  /** The modules a reload is in hand for, from the door's first look to its answer. */
  readonly #claimed = new Set<string>()

  constructor(
    private readonly db: Database,
    private readonly clock: () => number = () => Date.now(),
  ) {
    ensureAgentReloads(db)
  }

  /**
   * Take a module, or null when a reload of it is in hand. Taken before anything is awaited, so two
   * conversations asking in one moment are one reload. What comes back lets it go.
   */
  claim(module: string): (() => void) | null {
    if (this.#claimed.has(module)) return null
    this.#claimed.add(module)
    return () => void this.#claimed.delete(module)
  }

  rule(module: string): AgentRule {
    const row = this.db.query<{ reload: string | null }, [string]>('select reload from agent_restart_rules where module = ?').get(module)
    return row?.reload === 'never' || row?.reload === 'ask' || row?.reload === 'yes' ? row.reload : RULE_DEFAULTS.reload
  }

  setRule(module: string, reload: 'never' | 'yes'): void {
    this.db
      .query('insert into agent_restart_rules (module, reload, at) values (?, ?, ?) on conflict (module) do update set reload = excluded.reload, at = excluded.at')
      .run(module, reload, this.clock())
  }

  /** What the person lets agents do about restarting a module: the rule, and whether over running work. */
  restartRule(module: string): { restart: AgentRule; overWork: boolean } {
    const row = this.db.query<{ restart: string | null; over_work: number | null }, [string]>('select restart, over_work from agent_restart_rules where module = ?').get(module)
    const restart = row?.restart === 'never' || row?.restart === 'ask' || row?.restart === 'yes' ? row.restart : RULE_DEFAULTS.restart
    return { restart, overWork: row?.over_work === 1 }
  }

  setRestartRule(module: string, change: { restart?: AgentRule; overWork?: boolean }): void {
    const was = this.restartRule(module)
    const restart = change.restart ?? was.restart
    const overWork = change.overWork ?? was.overWork
    this.db
      .query(
        `insert into agent_restart_rules (module, restart, over_work, at) values (?, ?, ?, ?)
         on conflict (module) do update set restart = excluded.restart, over_work = excluded.over_work, at = excluded.at`,
      )
      .run(module, restart, overWork ? 1 : 0, this.clock())
  }

  #pastRestarts(): PastRestart[] {
    const now = this.clock()
    return this.db
      .query<{ module: string; at: number; status: string }, [number]>(`select module, at, status from agent_restarts where status in ('going', 'done', 'failed', 'stuck') and at > ?`)
      .all(now - 60 * 60_000)
      .map((one) => ({ module: one.module, at: one.at, done: one.status !== 'failed' && one.status !== 'stuck' }))
  }

  /** Why it is too soon for an agent to restart a module again, or null. */
  restartTooSoon(name: string, module: string): string | null {
    return restartPaceRefusal(name, module, this.#pastRestarts(), this.clock())
  }

  /** Whether the module's restarts by agents have now failed often enough to wait for the person. */
  failedTwice(module: string): boolean {
    return failedTwice(module, this.#pastRestarts(), this.clock())
  }

  /** A restart asked for (`asked`) or begun (`going`): counted from now. */
  restartBegan(row: Pick<RestartRow, 'module' | 'project' | 'by' | 'conversation' | 'session' | 'asker' | 'reason'>, status: 'asked' | 'going'): number {
    const { lastInsertRowid } = this.db
      .query('insert into agent_restarts (at, module, project, by, conversation, session, asker, reason, status) values (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(this.clock(), row.module, row.project, row.by, row.conversation, row.session, row.asker, row.reason, status)
    this.db.query('delete from agent_restarts where id <= ?').run(Number(lastInsertRowid) - KEPT)
    return Number(lastInsertRowid)
  }

  /** It moved: an ask answered, a restart begun from one (counted from now), or ended. */
  restartMoved(id: number, status: RestartStatus, more: { ms?: number | null } = {}): void {
    const now = this.clock()
    this.db
      .query('update agent_restarts set status = ?, ms = coalesce(?, ms), at = case when ? then ? else at end, settled = ? where id = ?')
      .run(status, more.ms ?? null, status === 'going' ? 1 : 0, now, status === 'asked' || status === 'going' ? null : now, id)
  }

  restart(id: number): RestartRow | null {
    return this.db.query<RestartRow, [number]>('select * from agent_restarts where id = ?').get(id) ?? null
  }

  /** The records a project's Inbox says: asks still open, and restarts that wait for the person. */
  restartsOf(project: number): RestartRow[] {
    return this.db.query<RestartRow, [number]>(`select * from agent_restarts where project = ? and status in ('asked', 'stuck') order by id`).all(project)
  }

  /** An ask to restart this module that waits for the person, in any project, or null. */
  openAsk(module: string): RestartRow | null {
    return this.db.query<RestartRow, [string]>(`select * from agent_restarts where module = ? and status = 'asked' order by id limit 1`).get(module) ?? null
  }

  /** The projects any of those are in. */
  restartProjects(): number[] {
    return this.db
      .query<{ project: number }, []>(`select distinct project from agent_restarts where project is not null and status in ('asked', 'stuck')`)
      .all()
      .map((one) => one.project)
  }

  /** The marks of agents' restarts nobody has taken off yet, newest per module. */
  restartMarks(): Record<string, ReloadMark> {
    const rows = this.db
      .query<RestartRow, [number]>(`select * from agent_restarts where seen = 0 and status in ('going', 'done', 'failed', 'stuck') and at > ? order by id`)
      .all(this.clock() - RESTART_MARK_MS)
    return Object.fromEntries(rows.map((one) => [one.module, { by: one.by, reason: one.reason, did: 'restarted' as const, id: one.id }]))
  }

  /** The person took the mark off: every mark of that module up to this one. */
  restartSeen(id: number): void {
    const row = this.restart(id)
    if (row) this.db.query('update agent_restarts set seen = 1 where module = ? and id <= ?').run(row.module, id)
  }

  /** Why it is too soon to reload a module again, or null. */
  tooSoon(name: string, module: string): string | null {
    const now = this.clock()
    const past = this.db
      .query<{ module: string; at: number; done: number }, [number]>('select module, at, done from agent_reloads where at > ?')
      .all(now - Math.max(PACE.allWithinMs, PACE.withinMs, PACE.failuresWithinMs))
    return paceRefusal(name, module, past.map((one): PastReload => ({ module: one.module, at: one.at, done: one.done === 1 })), now)
  }

  /** A reload is being made: counted from now, whatever comes of it. */
  began(reload: Reload): number {
    const { lastInsertRowid } = this.db
      .query('insert into agent_reloads (at, module, kehikko, project, by, conversation, reason) values (?, ?, ?, ?, ?, ?, ?)')
      .run(this.clock(), reload.module, reload.kehikko, reload.project, reload.by, reload.conversation, reload.reason)
    this.db.query('delete from agent_reloads where id <= ?').run(Number(lastInsertRowid) - KEPT)
    return Number(lastInsertRowid)
  }

  /** Its page answered, after `ms`; null: it has not. */
  ended(id: number, ms: number | null): void {
    this.db.query('update agent_reloads set done = ?, ms = ? where id = ?').run(ms === null ? 0 : 1, ms, id)
  }

  /** The page did not make it after all: it judged again, and refused. Not a reload. */
  refused(id: number): void {
    this.db.query('delete from agent_reloads where id = ?').run(id)
  }
}

/** What this desk answers (`routes.ts`): the person's rule for a module. The write is the page's alone. */
export const AGENT_RELOAD_ROUTES = {
  rule: { method: 'GET', path: '/host/agent-reload' },
  setRule: { method: 'POST', path: '/host/agent-reload', pageOnly: true },
} as const satisfies RouteTable

const MODULE_ID = /^[a-z0-9][a-z0-9.-]{1,62}[a-z0-9]$/

export function agentReloadDesk(reloads: AgentReloads): Desk {
  return routes(AGENT_RELOAD_ROUTES, {
    rule: async (_request, url) => {
      const module = url.searchParams.get('module') ?? ''
      if (!MODULE_ID.test(module)) return json({ error: 'A rule is one module’s.' }, 400)
      return json({ module, reload: reloads.rule(module) })
    },
    setRule: async (request) => {
      const body = (await request.json().catch(() => null)) as { module?: unknown; reload?: unknown } | null
      if (typeof body?.module !== 'string' || !MODULE_ID.test(body.module) || (body.reload !== 'yes' && body.reload !== 'never')) {
        return json({ error: 'A rule names one module, and says yes or never.' }, 400)
      }
      reloads.setRule(body.module, body.reload)
      return json({ module: body.module, reload: reloads.rule(body.module) })
    },
  })
}

/** What this desk answers (`routes.ts`): the person's restart rule for a module, and the marks of agents' restarts. Writes are the page's alone. */
export const AGENT_RESTART_ROUTES = {
  rule: { method: 'GET', path: '/host/agent-restart' },
  setRule: { method: 'POST', path: '/host/agent-restart', pageOnly: true },
  marks: { method: 'GET', path: '/host/agent-restarts' },
  seen: { method: 'POST', path: '/host/agent-restarts/seen', pageOnly: true },
} as const satisfies RouteTable

export function agentRestartDesk(reloads: AgentReloads, marksChanged: () => void = () => {}): Desk {
  return routes(AGENT_RESTART_ROUTES, {
    rule: async (_request, url) => {
      const module = url.searchParams.get('module') ?? ''
      if (!MODULE_ID.test(module)) return json({ error: 'A rule is one module’s.' }, 400)
      return json({ module, ...reloads.restartRule(module) })
    },
    setRule: async (request) => {
      const body = (await request.json().catch(() => null)) as { module?: unknown; restart?: unknown; overWork?: unknown } | null
      const restart = body?.restart
      const overWork = body?.overWork
      const ruleOk = restart === undefined || restart === 'never' || restart === 'ask' || restart === 'yes'
      const workOk = overWork === undefined || typeof overWork === 'boolean'
      if (typeof body?.module !== 'string' || !MODULE_ID.test(body.module) || !ruleOk || !workOk || (restart === undefined && overWork === undefined)) {
        return json({ error: 'A rule names one module, and says never, ask or yes, or whether over running work.' }, 400)
      }
      reloads.setRestartRule(body.module, { ...(restart !== undefined ? { restart: restart as AgentRule } : {}), ...(overWork !== undefined ? { overWork: overWork as boolean } : {}) })
      return json({ module: body.module, ...reloads.restartRule(body.module) })
    },
    marks: async () => json({ marks: reloads.restartMarks() }),
    seen: async (request) => {
      const body = (await request.json().catch(() => null)) as { id?: unknown } | null
      if (typeof body?.id !== 'number' || !Number.isInteger(body.id) || body.id < 1) return json({ error: 'A mark is one restart’s id.' }, 400)
      reloads.restartSeen(body.id)
      marksChanged()
      return json({ marks: reloads.restartMarks() })
    },
  })
}
