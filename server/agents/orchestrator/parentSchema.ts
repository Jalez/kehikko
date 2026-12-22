import type { Database } from 'bun:sqlite'

const OLD_TABLES = ['orchestrator_log', 'orchestrator_watches', 'orchestrator_seen', 'orchestrator_events', 'orchestrator_wakes', 'space_orchestration', 'orchestrators'] as const

const exists = (db: Database, table: string): boolean => db.query<{ one: number }, [string]>("select 1 as one from sqlite_master where type = 'table' and name = ?").get(table) !== null

export function ensureParents(db: Database): void {
  db.exec(`
    create table if not exists space_parents (
      id         integer primary key autoincrement,
      project    integer not null references projects(id) on delete cascade,
      space      text    not null,
      off        integer not null default 0,
      stopped_at integer,
      module     text,
      session    text,
      token      text,
      at         integer not null,
      unique (project, space)
    );
    create table if not exists parent_limits (
      project        integer primary key references projects(id) on delete cascade,
      running        integer not null,
      hour           integer not null,
      depth          integer not null,
      answers_for_me integer not null default 0,
      at             integer not null
    );
    create table if not exists parent_log (
      id         integer primary key autoincrement,
      parent     integer not null references space_parents(id) on delete cascade,
      act        text    not null,
      target     text    not null,
      undo_json  text,
      at         integer not null,
      taken_back integer
    );
    create index if not exists parent_log_parent on parent_log (parent, id);
    create table if not exists parent_watches (
      id        text    primary key,
      parent    integer not null references space_parents(id) on delete cascade,
      about     text    not null,
      condition text    not null,
      why       text    not null,
      until     text    not null,
      fired     integer not null default 0,
      ended     integer,
      log       integer,
      at        integer not null
    );
    create index if not exists parent_watches_parent on parent_watches (parent);
    create table if not exists parent_seen (
      parent integer not null references space_parents(id) on delete cascade,
      key    text    not null,
      at     integer not null,
      primary key (parent, key)
    );
    create table if not exists parent_events (
      id     integer primary key autoincrement,
      parent integer not null references space_parents(id) on delete cascade,
      kind   text    not null,
      body   text    not null,
      at     integer not null
    );
    create index if not exists parent_events_parent on parent_events (parent, id);
    create table if not exists parent_wakes (
      parent integer not null references space_parents(id) on delete cascade,
      n      integer not null,
      at     integer not null,
      heart  integer not null default 0,
      primary key (parent, n)
    );
    create table if not exists space_notes_seen (
      project integer not null references projects(id) on delete cascade,
      key     text    not null,
      at      integer not null,
      primary key (project, key)
    );
  `)
  if (!db.query("select 1 from pragma_table_info('parent_log') where name = 'owner'").get())
    db.exec('alter table parent_log add column owner text')
  ensureDelegates(db)
  migrateOrchestrator(db)
}

/** Which conversations hand out a space's work in turn, and what is whose (#1175). */
function ensureDelegates(db: Database): void {
  db.exec(`
    -- The conversations that acted in a space with their place token: what a hand-over between its primary and
    -- secondary agent returns to. chosen: the person's pick among several of one agent.
    create table if not exists parent_delegates (
      parent  integer not null references space_parents(id) on delete cascade,
      module  text    not null,
      session text    not null,
      token   text,
      chosen  integer not null default 0,
      primary key (parent, module, session)
    );
  `)
  /* Whose watch it is: it stays with that conversation when another hands out the space's work. */
  if (!db.query("select 1 from pragma_table_info('parent_watches') where name = 'owner'").get()) {
    db.exec(`alter table parent_watches add column owner text;
      update parent_watches set owner = (select json_array(module, session) from space_parents where id = parent and module is not null)`)
  }
}

/** The chosen orchestrator of protocol 2.122.0, dropped quietly: its numbers carried over, every table of it gone. */
export function migrateOrchestrator(db: Database): void {
  if (!OLD_TABLES.some((table) => exists(db, table))) return
  db.transaction(() => {
    if (exists(db, 'orchestrators')) {
      db.exec(`insert or ignore into parent_limits (project, running, hour, depth, answers_for_me, at)
               select project, running, hour, depth, answers_for_me, at from orchestrators where project in (select id from projects)`)
    }
    for (const table of OLD_TABLES) db.exec(`drop table if exists ${table}`)
  })()
}

export function ensureFollows(db: Database) {
  db.exec(`create table if not exists run_follows (
    start integer primary key, project integer not null, parent integer not null references space_parents(id) on delete cascade,
    state text not null, data text not null);
    create index if not exists follows_parent on run_follows(parent,state);
    create table if not exists objective_follow_state(project integer, space text, state text, primary key(project,space))`)
}
