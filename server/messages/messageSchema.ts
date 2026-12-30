import type { Database } from 'bun:sqlite'

export function ensureAgentMessages(db: Database): void {
  db.exec(`
    create table if not exists agent_messages (
      id           integer primary key autoincrement,
      project      integer not null references projects(id) on delete cascade,
      at           integer not null,
      from_module  text    not null,
      from_name    text    not null default '',
      from_session text    not null,
      from_place   text    not null,
      to_json      text    not null,
      thread       text,
      body         text    not null
    );
    create index if not exists agent_messages_project on agent_messages (project, id);
    create table if not exists agent_message_once (
      project     integer not null references projects(id) on delete cascade,
      from_module text    not null,
      module      text    not null,
      session     text    not null,
      message     integer not null,
      primary key (project, from_module, module, session)
    );
    create table if not exists agent_message_cursors (
      project integer not null references projects(id) on delete cascade,
      module  text    not null,
      session text    not null,
      last    integer not null,
      used    integer not null,
      primary key (project, module, session)
    );
  `)
  /* Protocol 2.50.0: what a message is, a question's choices, what it answers,
     the person's mark, an introduction, and the copy of one handed to a session. */
  const has = new Set(db.query<{ name: string }, []>('pragma table_info(agent_messages)').all().map((one) => one.name))
  const columns: [string, string][] = [
    ['kind', "text not null default 'note'"],
    ['choices', "text not null default '[]'"],
    ['reply_to', 'integer'],
    ['person', 'integer not null default 0'],
    ['once', 'integer not null default 0'],
    ['copy_of', 'integer'],
    /* Protocol 2.55.0: the Inbox question a person's answer answers. */
    ['answers', 'text'],
    ['answer_item', 'text'],
    /* Protocol 2.75.0: a module's news to a place, and the session one copy of it is for. */
    ['tell', 'integer not null default 0'],
    ['for_module', 'text'],
    ['for_session', 'text'],
    /* #965: when its sender was told a message to one session was still not shown (`decisionAnswers.ts`, `tellUnshown`). */
    ['unshown_told', 'integer'],
    ['dispatch', 'text'],
    ['receipt', 'text'],
    ['hold_reason', 'text'],
  ]
  for (const [name, type] of columns) if (!has.has(name)) db.exec(`alter table agent_messages add column ${name} ${type}`)
  db.exec(`
    create table if not exists agent_delivery_claims (
      project integer not null references projects(id) on delete cascade,
      module text not null, session text not null,
      message integer not null references agent_messages(id) on delete cascade,
      claim text not null, state text not null, attempt integer not null,
      primary key(project,module,session,message)
    );
    create index if not exists claims_by_message on agent_delivery_claims(message);
    create index if not exists agent_replies on agent_messages(project,reply_to) where reply_to is not null;
    create index if not exists agent_pending_knocks on agent_messages(project) where dispatch='retry scheduled';
    create index if not exists agent_unavailable_knocks on agent_messages(at) where dispatch='provider still unavailable';
    create table if not exists agent_message_tells (
      project     integer not null references projects(id) on delete cascade,
      from_module text    not null,
      module      text    not null,
      session     text    not null,
      last_id     integer not null,
      last_at     integer not null,
      primary key (project, from_module, module, session)
    );
  `)
}
