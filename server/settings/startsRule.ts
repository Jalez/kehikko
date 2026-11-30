import type { Database } from 'bun:sqlite'

import { STARTS_RULES, STARTS_RULE_DEFAULT, type StartsRule } from '../../src/shared/serviceCalls.ts'

/**
 * "Agents may start agents" (`src/shared/serviceCalls.ts`): machine-wide, one row of `settings` in
 * `frame.sqlite`, the person's, changed only through `POST /host/settings` (`{ starts: { rule } }`),
 * which is the page's alone. A row that cannot be read is `never`: what the person chose is not known.
 */
const KEY = 'agents-start-agents'

export function readStartsRule(db: Database): StartsRule {
  try {
    const row = db.query<{ value: string }, [string]>('select value from settings where key = ?').get(KEY)
    if (!row) return STARTS_RULE_DEFAULT
    const { rule } = JSON.parse(row.value) as { rule?: unknown }
    return (STARTS_RULES as readonly unknown[]).includes(rule) ? (rule as StartsRule) : 'never'
  } catch {
    return 'never'
  }
}

export function writeStartsRule(db: Database, rule: StartsRule): void {
  db.query('insert into settings (key, value) values (?, ?) on conflict (key) do update set value = excluded.value').run(KEY, JSON.stringify({ rule }))
}
