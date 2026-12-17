import type { Database } from 'bun:sqlite'

import { ANY_KIND, DELIVERIES, type Delivery } from '../../src/shared/connect.ts'

export interface Route {
  kind: string
  /** The project its spaces are in: the app's home when they were picked. */
  project: number
  /** Paths of ids; `[]` in it is Root. None at all: where the event's own target says, else the Inbox under "Arrived, not placed". */
  spaces: string[][]
  to: Delivery[]
  /** A conversation may be started in a space nobody is in, held to the limits of space runs. */
  start: boolean
}

interface Row {
  kind: string
  project: number
  spaces: string
  deliver: string
  start: number
}

const routeOf = (row: Row): Route => ({
  kind: row.kind,
  project: row.project,
  spaces: JSON.parse(row.spaces) as string[][],
  to: DELIVERIES.filter((one) => row.deliver.split(',').includes(one)),
  start: row.start === 1,
})

/** The rows themselves. Only `editRoutes` calls `put` and `drop`, and the store once for an app's old start switch. */
export class RouteRows {
  readonly #db: Database

  constructor(db: Database) {
    this.#db = db
    db.exec(`
      create table if not exists connect_routes (
        app     text not null references connect_apps(id) on delete cascade,
        kind    text not null,
        project integer not null,
        spaces  text not null,
        deliver text not null,
        start   integer not null default 0,
        primary key (app, kind)
      );
    `)
  }

  of(app: string): Route[] {
    return this.#db.query<Row, [string]>('select * from connect_routes where app = ? order by kind').all(app).map(routeOf)
  }

  /** The route an event of this kind takes: its own, else the app's `*`, else null. */
  for(app: string, kind: string): Route | null {
    const own = this.#db.query<Row, [string, string, string]>('select * from connect_routes where app = ?1 and kind in (?2, ?3) order by kind = ?3 limit 1').get(app, kind, ANY_KIND)
    return own ? routeOf(own) : null
  }

  put(app: string, route: Route): void {
    this.#db
      .query('insert or replace into connect_routes (app, kind, project, spaces, deliver, start) values (?, ?, ?, ?, ?, ?)')
      .run(app, route.kind, route.project, JSON.stringify(route.spaces), route.to.join(','), route.start ? 1 : 0)
  }

  drop(app: string, kind: string): void {
    this.#db.query('delete from connect_routes where app = ? and kind = ?').run(app, kind)
  }
}
