import type { Database } from 'bun:sqlite'

/*
 * Runs a parent space closed (#737): a run it started that finished, or never started, closed by the parent's own
 * conversation (`close_run`) so that it no longer counts toward the person's at-work limit. One row per closed start,
 * in `frame.sqlite` beside `agent_starts`; the person's Undo of the close (its act in the Inbox) deletes it. A closed
 * run is left out of what parents' limits count (`AgentStarts.underParents`), and of nothing else: its conversation,
 * its line and the person's Take back stay as they were.
 */

const ensured = new WeakSet<Database>()

function ensure(db: Database): void {
  if (ensured.has(db)) return
  db.run('create table if not exists run_closes (start integer primary key, parent integer not null, at integer not null)')
  ensured.add(db)
}

/** The ids of every closed start. */
export function closedRuns(db: Database): ReadonlySet<number> {
  ensure(db)
  return new Set(db.query<{ start: number }, []>('select start from run_closes').all().map((one) => one.start))
}

/** Close a run its parent started. False when it was closed already. */
export function closeRun(db: Database, start: number, parent: number, at: number): boolean {
  ensure(db)
  return db.query('insert or ignore into run_closes (start, parent, at) values (?, ?, ?)').run(start, parent, at).changes > 0
}

/** The person's Undo of a close: the run counts again as whatever it is. */
export function reopenRun(db: Database, start: number): void {
  ensure(db)
  db.query('delete from run_closes where start = ?').run(start)
}
