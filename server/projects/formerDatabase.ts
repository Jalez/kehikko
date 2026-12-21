import type { Database } from 'bun:sqlite'

/**
 * The leftovers from before the app was called Kehikot, cleaned up once, at
 * start. Delete this file (and its call in `server.ts`, its test and the
 * `remedy` sentence in `discover.ts`) in a later release: after 2027-01-01, or
 * once every machine has started a host with it.
 *
 * ## Why
 *
 * The app was called "roadmap", and module ids were `roadmap.<name>`. Hosts
 * from the rename until eaafa6c read an old id as the new one AND respelled
 * what they had stored. eaafa6c ("one spelling of a module id") removed all of
 * that and added no clean-up, so a machine that never ran one of those hosts
 * is stranded: its registry still holds `roadmap.checklist.json`, the module
 * there calls itself `kehikot.checklist`, and the modules list says the two
 * disagree — with advice (start it again) that cannot work.
 *
 * ## What this is not
 *
 * Not an alias. Nothing here runs after start, and nothing else in the host
 * knows the old prefix: the stored leftovers are migrated to the new name and
 * from then on the host sees only `kehikot.<name>`. A `roadmap.<name>` id that
 * arrives in a request is just another id.
 *
 * ## What it migrates
 *
 * 1. Registrations: `roadmap.<name>.json|yaml|yml` in the registry
 *    (`modulesDir`), and in the retired `~/.roadmap/modules` (read only),
 *    become `kehikot.<name>.<ext>` in the registry. A twin already there is
 *    kept unless the old file is newer (the twin is then set aside as
 *    `.replaced`, never deleted). The old file in the registry is renamed to
 *    `<file>.migrated`. A module checkout from before the rename may write
 *    its old file again on every start; the next host start repeats this.
 *    The retired home's files stay, so each id there is copied ONCE: what was
 *    settled is kept in `RECORD`, and a module the person removed stays removed
 *    (`copyFormerHome`).
 * 2. Each known project's `.kehikot/roadmap/{epics,state}` is copied to
 *    the host's folder (`.kehikot/host/`, `.kehikot/kehikko/` before protocol
 *    2.2.0) when that does not exist yet (the copy the hosts
 *    before eaafa6c made), and the module ids in its `kehikot.json` and
 *    `data-versions.json` are respelled — ids only.
 * 3. `frame.sqlite`: every column that holds a module id is respelled, in one
 *    transaction, only when it holds an old one. A cache row whose new twin
 *    already exists is dropped.
 *
 * Idempotent, and it copies before it changes. One line is logged per thing
 * migrated.
 */

/** The prefix module ids carried before the rename. Spelled here and nowhere else in the host. */
export const BEFORE = 'roadmap.'
/** The prefix they carry now. */
export const AFTER = 'kehikot.'
export type Log = (line: string) => void

/* ---- 3. the canvases database ---- */

/**
 * Every column in `frame.sqlite` that holds a module id. `keyed` when the
 * column is part of the row's key, so a respelled row can collide with its
 * new twin — that twin is kept and the old row, a cache row, dropped.
 */
const COLUMNS: ReadonlyArray<{ table: string; column: string; keyed: boolean }> = [
  { table: 'placements', column: 'module', keyed: true },
  { table: 'placements', column: 'prompt_for', keyed: false },
  { table: 'module_state', column: 'module', keyed: true },
  { table: 'known_modules', column: 'id', keyed: true },
  { table: 'inbox_items', column: 'module', keyed: true },
  { table: 'inbox_moves', column: 'module', keyed: false },
]

export function migrateDatabase(db: Database, say: Log): void {
  const present = COLUMNS.filter(({ table, column }) =>
    db.query<{ name: string }, [string]>('select name from pragma_table_info(?)').all(table).some((c) => c.name === column),
  )
  const old = `substr(%s, 1, ${BEFORE.length}) = '${BEFORE}'`
  const holding = present.filter(
    ({ table, column }) => db.query(`select 1 from ${table} where ${old.replaceAll('%s', column)} limit 1`).get() !== null,
  )
  if (holding.length === 0) return
  const done: string[] = []
  db.transaction(() => {
    for (const { table, column, keyed } of holding) {
      const where = old.replaceAll('%s', column)
      const moved = db.run(
        `update or ignore ${table} set ${column} = '${AFTER}' || substr(${column}, ${BEFORE.length + 1}) where ${where}`,
      ).changes
      if (moved) done.push(`respelled ${moved} ${table}.${column} value(s) from before the rename`)
      if (keyed) {
        const dropped = db.run(`delete from ${table} where ${where}`).changes
        if (dropped) done.push(`dropped ${dropped} ${table} row(s) from before the rename already there under the new name`)
      }
    }
  })()
  for (const line of done) say(line)
}
