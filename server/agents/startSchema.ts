import type { Database } from 'bun:sqlite'

export function ensureAgentStarts(db: Database): void {
  db.exec(`
    -- What an agent module was had start for a module that asked (agentStarts.ts).
    create table if not exists agent_starts (
      id            integer primary key autoincrement,
      project       integer not null references projects(id) on delete cascade,
      module        text    not null,
      asker_module  text,
      asker_session text,
      agent         text    not null,
      agent_name    text    not null,
      title         text    not null,
      same          text    not null,
      place         text,
      folder        text    not null,
      handle        text,
      conversation  text,
      token         text,
      outcome       text    not null,
      why           text    not null default '',
      at            integer not null
    );
    create index if not exists agent_starts_project on agent_starts (project, at);
    create index if not exists agent_starts_agent on agent_starts (agent, handle);
    -- Every token (as it is) and id (after its module's) one was seen with.
    create table if not exists agent_start_names (
      name  text primary key,
      start integer not null references agent_starts(id) on delete cascade
    );
    create index if not exists agent_start_names_start on agent_start_names (start);
  `)
  /* The newest place token when it was started, and when its module last said what became of it: absent from an older file. */
  const columns = db.query<{ name: string }, []>('pragma table_info(agent_starts)').all()
  for (const column of ['tokens_at', 'tokens_said']) if (!columns.some((one) => one.name === column)) db.exec(`alter table agent_starts add column ${column} integer`)
  /*
   * A start for a step (stepFolders.ts): the step, its space, the space_checkouts row of that space's worktree, where it
   * works in words, and the process making them while it does. Absent from an older file; an older host ignores them.
   */
  for (const [column, type] of [['step', 'text'], ['space', 'text'], ['checkout', 'integer'], ['works', 'text'], ['maker', 'integer']] as const) {
    if (!columns.some((one) => one.name === column)) db.exec(`alter table agent_starts add column ${column} ${type}`)
  }
  /*
   * The tree (protocol 2.122.0): which, how deep, and when the person stopped it. Absent from an older file. `tree` was
   * the chosen orchestrator's project and is no longer read; `parent` (protocol 2.128.0) is the parent space's row.
   */
  for (const column of ['tree', 'depth', 'stopped', 'parent', 'out_of_usage', 'worked']) if (!columns.some((one) => one.name === column)) db.exec(`alter table agent_starts add column ${column} integer`)
  /* What its module said to the person's Stop, in words (host slice H3). Absent from an older file; an older host ignores it. */
  if (!columns.some((one) => one.name === 'stop_said')) db.exec('alter table agent_starts add column stop_said text')
  /* A start that only reads, and the draft it prepares (protocol 2.126.0). Absent from an older file; an older host ignores them. */
  if (!columns.some((one) => one.name === 'prepare')) db.exec('alter table agent_starts add column prepare integer')
  if (!columns.some((one) => one.name === 'draft')) db.exec('alter table agent_starts add column draft text')
}
