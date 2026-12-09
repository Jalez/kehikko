import type { Database } from 'bun:sqlite'

/**
 * "Record automatically when slow" (Settings › About › Diagnostics): off by default. On, the host starts a
 * performance recording by itself when it sees itself slow, at most once a day (`server/inbox/slowOffer.ts`).
 * About this computer, so machine state in `frame.sqlite`'s `settings`, never in a project. Changed only through
 * `POST /host/perf/auto`, which is `PAGE_ONLY`.
 */

const KEY = 'perf-record-when-slow'

const ensure = (db: Database) => db.exec('create table if not exists settings (key text primary key, value text not null)')

export function readPerfAuto(db: Database): boolean {
  ensure(db)
  return db.query<{ value: string }, [string]>('select value from settings where key = ?').get(KEY)?.value === 'true'
}

export function writePerfAuto(db: Database, on: boolean): void {
  ensure(db)
  db.query('insert into settings (key, value) values (?, ?) on conflict(key) do update set value = excluded.value').run(KEY, on ? 'true' : 'false')
}
