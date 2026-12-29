import type { Database } from 'bun:sqlite'

/** The Inbox's tables in `frame.sqlite` (`inbox.ts`), and the columns added to a store from before them. */
export function ensureInbox(db: Database): void {
  db.exec(`
    create table if not exists inbox_items (
      project  integer not null references projects(id) on delete cascade,
      module   text    not null,
      id       text    not null,
      name     text    not null default '',
      state    text    not null,
      label    text    not null,
      detail   text,
      place    text,
      priority text    not null default 'normal',
      refs     text    not null default '[]',
      grp      text,
      entered  integer not null,
      opened   integer not null,
      closed   integer,
      how      text,
      seen     integer,
      dismissed integer,
      origin   text    not null default 'activity',
      touched  integer not null,
      primary key (project, module, id)
    );
    create index if not exists inbox_items_open on inbox_items (project, closed);
    create table if not exists inbox_moves (
      seq     integer primary key autoincrement,
      project integer not null references projects(id) on delete cascade,
      module  text    not null,
      id      text    not null,
      state   text    not null,
      at      integer not null,
      label   text    not null
    );
    create index if not exists inbox_moves_by_item on inbox_moves (project, module, id);
    create table if not exists inbox_meta (
      project integer not null references projects(id) on delete cascade,
      key     text    not null,
      value   text    not null,
      primary key (project, key)
    );
    -- When each module's list was last heard for a project, and when a revision last said so (Inbox.report).
    create table if not exists inbox_heard (
      project integer not null references projects(id) on delete cascade,
      module  text    not null,
      at      integer not null,
      told    integer not null,
      primary key (project, module)
    );
    -- "Use inbox" off, per module, for the whole machine: the person's switch (Inbox.use).
    create table if not exists inbox_muted (
      module text    primary key,
      at     integer not null
    );
  `)
  /* The module's named event (protocol 2.31.0), as `{ id, says }` JSON: added to a store from before it. */
  const columns = db.query<{ name: string }, []>('pragma table_info(inbox_items)').all()
  if (!columns.some((one) => one.name === 'action')) db.exec('alter table inbox_items add column action text')
  if (!columns.some(one => one.name === 'dismissal_notice')) db.exec('alter table inbox_items add column dismissal_notice integer')
  if (!columns.some((one) => one.name === 'delivery')) db.exec('alter table inbox_items add column delivery text')
  if (!columns.some((one) => one.name === 'event')) db.exec('alter table inbox_items add column event text')
  /* An item's question (protocol 2.55.0) and the person's answer to it from the Inbox, as JSON. */
  if (!columns.some((one) => one.name === 'question')) db.exec('alter table inbox_items add column question text')
  if (!columns.some((one) => one.name === 'answered')) db.exec('alter table inbox_items add column answered text')
  /* An act in an entry's timeline that is not a state it entered ('answered'); null for a state. */
  const moveColumns = db.query<{ name: string }, []>('pragma table_info(inbox_moves)').all()
  if (!moveColumns.some((one) => one.name === 'act')) db.exec('alter table inbox_moves add column act text')
  /* Where an agent's offer goes beyond its place (protocol 2.87.0): `{ step?, title? }` JSON, on an `offer` only. */
  if (!columns.some((one) => one.name === 'go')) db.exec('alter table inbox_items add column go text')
  /* The reporting module's own conversation an entry is about (protocol 2.120.0): what one row and Go to it are grouped by, when read. */
  if (!columns.some((one) => one.name === 'session')) db.exec('alter table inbox_items add column session text')
}
