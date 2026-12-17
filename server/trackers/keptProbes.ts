import type { Database } from 'bun:sqlite'

/**
 * The ETags of the trackers' probes, kept across a restart of the host (`frame.sqlite`), so the first read after one is
 * a 304 and not a listing. An ETag says "nothing changed since THAT read", and the reading it speaks for is in another
 * file, written later and not at all after a crash. So each is kept with when its read started, and believed after a
 * restart only when the reading loaded from disk is of that read or a later one (`loaded`).
 */
export interface ProbeStore {
  get(key: string): string | undefined
  /** `readAt`: when the read that vouches for it started (ISO); without it the ETag is for this run only. */
  set(key: string, etag: string, readAt?: string): void
  /** A project's reading was loaded from disk, read at `at`; null when there was none. */
  loaded(reader: string, at: string | null): void
}

const MOST = 2000

export function probeStore(db?: Database): ProbeStore {
  const memory = new Map<string, string>()
  const readings = new Map<string, string | null>()
  db?.exec('create table if not exists tracker_probes (key text primary key, etag text not null, at text not null)')
  return {
    get(key) {
      const was = memory.get(key)
      if (was !== undefined || !db) return was
      const held = readings.get(key.split('|', 1)[0]!)
      if (!held) return undefined
      const row = db.query<{ etag: string; at: string }, [string]>('select etag, at from tracker_probes where key = ?').get(key)
      if (!row || row.at > held) return undefined
      memory.set(key, row.etag)
      return row.etag
    },
    set(key, etag, readAt) {
      memory.set(key, etag)
      if (!db || !readAt) return
      db.query('insert into tracker_probes (key, etag, at) values (?, ?, ?) on conflict (key) do update set etag = excluded.etag, at = excluded.at').run(key, etag, readAt)
      db.query('delete from tracker_probes where key not in (select key from tracker_probes order by at desc limit ?)').run(MOST)
    },
    loaded: (reader, at) => void readings.set(reader, at),
  }
}
