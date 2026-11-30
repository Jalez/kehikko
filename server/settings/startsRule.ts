import type { Database } from 'bun:sqlite'

import { STARTS_COUNTS, STARTS_MOST_DEFAULT, STARTS_RULES, STARTS_RULE_DEFAULT, startsCountOf, type StartsMost, type StartsRule } from '../../src/shared/serviceCalls.ts'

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

/**
 * How many they may start (`{ starts: { most: { running, hour } } }`, either or both): kept as the rule is, in
 * a row of its own, so that no change of a number touches the rule and Never stays Never whatever the numbers
 * are. A number that cannot be read is its default; the other one is kept.
 */
const MOST_KEY = 'agents-start-agents-most'

export function readStartsMost(db: Database): StartsMost {
  const most = { ...STARTS_MOST_DEFAULT }
  try {
    const row = db.query<{ value: string }, [string]>('select value from settings where key = ?').get(MOST_KEY)
    const kept = (row ? JSON.parse(row.value) : null) as Record<string, unknown> | null
    for (const which of STARTS_COUNTS) most[which] = startsCountOf(which, kept?.[which]) ?? most[which]
  } catch {
    /* Not readable: the defaults. */
  }
  return most
}

/** One number or both, over what is kept now: two windows each changing one do not undo each other. */
export function writeStartsMost(db: Database, change: Partial<StartsMost>): void {
  db.transaction(() => {
    db.query('insert into settings (key, value) values (?, ?) on conflict (key) do update set value = excluded.value').run(MOST_KEY, JSON.stringify({ ...readStartsMost(db), ...change }))
  })()
}
