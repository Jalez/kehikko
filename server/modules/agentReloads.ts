import type { Database } from 'bun:sqlite'

import { PACE, RULE_DEFAULTS, paceRefusal, type AgentRule, type PastReload } from '../../src/shared/frameReload.ts'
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
 * `restart` is kept beside `reload`, with its default (`ask`), for the tool that restarts a module.
 * Nothing restarts one for an agent today, and nothing here writes it.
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
  `)
}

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
