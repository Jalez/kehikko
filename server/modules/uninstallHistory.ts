import { readdirSync } from 'node:fs'

import type { Database } from 'bun:sqlite'

import { readDevelopment, writeDevelopment } from './development.ts'
import { sizeSaid } from './moduleBundles.ts'

export interface UninstallItem {
  what: string
  path?: string
  bytes?: number
}
export interface UninstallLeftItem {
  what: string
  path?: string
  why: string
}

export function list(dir: string): string[] {
  try {
    return readdirSync(dir).sort()
  } catch {
    return []
  }
}

/** Delete from a table that may not exist in this database. The count deleted. */
function drop(db: Database, sql: string, ...values: (string | number)[]): number {
  try {
    return db.query(sql).run(...values).changes
  } catch {
    return 0
  }
}

/**
 * A module's machine-level records in `frame.sqlite`, removed: the count. Containers, the messages its
 * sessions sent and the notes about skills left in place are kept (see the file's comment for why).
 */
export function forgetModule(db: Database, id: string): number {
  let count = 0
  for (const table of ['module_state', 'container_state', 'instance_state', 'inbox_muted', 'person_message_grants', 'agent_restart_rules', 'messages_muted', 'door_tokens', 'agent_message_cursors', 'agent_message_once', 'agent_message_tells', 'notice_posts', 'notices_off', 'notice_modules', 'notice_met']) {
    count += drop(db, `delete from ${table} where module = ?`, id)
  }
  count += drop(db, 'delete from known_modules where id = ?', id)
  count += drop(db, 'delete from known_doors where id = ?', id)
  const dev = readDevelopment(db)
  if (dev && (dev.folders[id] || dev.seen?.[id] !== undefined)) {
    const { [id]: _folder, ...folders } = dev.folders
    const { [id]: _seen, ...seen } = dev.seen ?? {}
    writeDevelopment(db, { ...dev, folders, seen })
    count += 1
  }
  return count
}

/* ---- the modules that were uninstalled, for their containers ---- */

export function ensureUninstalled(db: Database): void {
  db.exec(`
    -- A module uninstalled on this computer, by name, so its containers say "Module removed" with Reinstall,
    -- and a start does not register it again from before the rename (formerName.ts).
    create table if not exists uninstalled_modules (
      id   text primary key,
      name text not null,
      at   integer not null
    )
  `)
}

/**
 * The modules uninstalled here and not registered again, newest first. `registered` was read at `readAt`:
 * a module uninstalled after that reading is still uninstalled, whatever the (older) reading says — a sweep
 * reads the registrations, then asks every manifest, and an Uninstall can land in between.
 */
export function uninstalledModules(db: Database, registered: ReadonlySet<string>, readAt = Infinity): { id: string; name: string; at: number }[] {
  ensureUninstalled(db)
  const rows = db.query<{ id: string; name: string; at: number }, []>('select id, name, at from uninstalled_modules order by at desc').all()
  const again = (row: { id: string; at: number }) => registered.has(row.id) && row.at < readAt
  for (const row of rows) if (again(row)) db.query('delete from uninstalled_modules where id = ?').run(row.id)
  return rows.filter((row) => !again(row))
}

export function recordUninstalled(db: Database, id: string, name: string, at: number): void {
  ensureUninstalled(db)
  db.query('insert into uninstalled_modules (id, name, at) values (?, ?, ?) on conflict (id) do update set name = excluded.name, at = excluded.at').run(id, name, at)
}

/* ---- the words ---- */

/** The summary a person reads after Uninstall. Pure. */
export function uninstallSaid(name: string, removed: readonly UninstallItem[], left: readonly UninstallLeftItem[], freed: number, own?: string): string {
  const parts: string[] = []
  const things = removed.map((one) => one.what.replace(/\.$/, '').replace(/^./, (c) => c.toLowerCase()))
  parts.push(
    things.length
      ? `${name} is uninstalled. Removed: ${[...new Set(things)].join('; ')}.${freed > 0 ? ` ${sizeSaid(freed)} freed.` : ''}`
      : `${name} is uninstalled.`,
  )
  if (own) parts.push(`Kehikot no longer uses ${own}; it's yours to keep or remove.`)
  for (const one of left) parts.push(`Left: ${one.what.replace(/\.$/, '')}${one.path ? ` (${one.path})` : ''}, because ${one.why.replace(/\.$/, '')}.`)
  return parts.join(' ')
}
