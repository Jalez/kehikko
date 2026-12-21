import { Database } from 'bun:sqlite'
import { randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { CANVAS_ROWS, COLUMNS, COLUMNS_BEFORE, finer, ROWS_BEFORE, wider } from '../../src/shared/fit.ts'
import { frameDbFile } from '../base/machineDirs.ts'
import { epicFromKehikot } from './canvasSubject.ts'

/**
 * `frame.sqlite`: where it is, opening it, and every change of its shape since
 * the first release. What the tables are FOR is `canvases.ts`'s essay; this is
 * the schema and its migrations, moved out of that file as they were.
 */

/** Where the file lives — see `machineDirs.ts`. `KEHIKOT_FRAME_DB` overrides it, which is what makes this testable. */
export function databaseFile(env: Record<string, string | undefined> = process.env): string {
  return frameDbFile(env)
}

/**
 * Open the store, creating it if it is not there.
 *
 * `busy_timeout` before `journal_mode`, and both before anything else: WAL is
 * itself a write, and a second process arriving at the same moment takes
 * `SQLITE_BUSY` from the pragma rather than from any statement anybody wrote.
 * Two windows of this host on one machine is an ordinary thing to do and it
 * must not be a race.
 *
 * `synchronous = NORMAL` beside WAL: a commit is not synced to disk on its own,
 * only at a checkpoint. WAL keeps the file whole either way; what a power cut can
 * cost is the last moments of commits, of a cache. This is the one place
 * `frame.sqlite` is opened.
 */
export function open(file = databaseFile()): Database {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true })
  const db = new Database(file, { create: true })
  db.exec('pragma busy_timeout = 5000')
  db.exec('pragma journal_mode = WAL')
  db.exec('pragma synchronous = NORMAL')
  db.exec('pragma foreign_keys = ON')
  db.transaction(() => shape(db)).immediate()
  return db
}

/**
 * The tables, and every change of them since the first release, in the ONE transaction `open` gives it.
 *
 * Each statement here used to be a commit of its own, some thirty on a database from before. A host that
 * ended between two of them left one half moved, and one of the moves runs only once, on the open that adds
 * its column (`moving`, below): cut short there, every project lost what it was about. And two hosts opening
 * the same old file could both find a column absent and both add it. Immediate, so the second waits for the
 * first (`busy_timeout`) and then reads the table as it left it.
 */
function shape(db: Database): void {
  db.exec(INITIAL_SCHEMA)
  placementColumns(db)
  canvasColumns(db)
  const moving = subjectColumns(db)
  projectColumns(db)
  if (moving) {
    for (const { id } of db.query<{ id: number }, []>('select id from projects').all()) epicFromKehikot(db, id)
  }
}

/**
 * Every placement in the rows a canvas has now, from the rows it had.
 *
 * A canvas was twenty-eight rows tall and is fifty-six (`fit.ts`, where the
 * reason is), and a container `h` rows tall at row `y` in the old rows draws
 * to the pixel where one `2h` tall at row `2y` draws in the new. So the move is
 * a doubling of `y`, `h` and `wish` — `finer` — and nobody sees it happen.
 *
 * Which rows a placement is in is said on the row, in `placements.rows`, and
 * not inferred. The column is added with a DEFAULT of the old count, which does
 * two things at once: every row already in the table is marked as written in
 * twenty-eighths — which it was — and so is every row a host from before this
 * writes later, because its `insert` does not name the column and gets the
 * default. This host names it on every write (`editCanvas`), with the count it
 * writes in. So a row is doubled exactly when it says it is in the old rows,
 * once, and then says it is not: opening the database again finds nothing to
 * do, and a database an older host wrote into in between — the app downgraded
 * for an afternoon — has just the rows that host wrote moved, and no others.
 *
 * `open_h` is left as it is. Nothing here reads it; it is kept for a host from
 * before `wish`, which counts in the old rows anyway.
 *
 * A database does not decide the layout of a project with a `kehikot.json` —
 * the file wins on the next sync — and the file is moved the same way on the
 * way in (`server/projects/kehikot.ts`), so the two agree. This is what makes the
 * database agree before that sync, and is the whole of it for a kehikko in no
 * project.
 */
export function finerRows(db: Database): void {
  add(db, 'placements', 'rows', `integer not null default ${ROWS_BEFORE}`)
  const scale = finer(1)
  db.query(
    'update placements set y = y * ?, h = h * ?, wish = case when wish is null then null else wish * ? end, rows = ? where rows = ?',
  ).run(scale, scale, scale, CANVAS_ROWS, ROWS_BEFORE)
}

/**
 * Every placement in the columns a canvas has now, from the columns it had.
 *
 * `finerRows` again, across: a canvas was twelve columns wide and is
 * twenty-four (`COLUMNS` in `fit.ts`, where the reason is), and a container `w`
 * wide at column `x` of twelve draws to the pixel where one `2w` wide at column
 * `2x` of twenty-four draws. So the move is a doubling of `x` and `w`, and
 * nothing else: `y`, `h` and `wish` are rows.
 *
 * Said on the row, in `placements.cols`, added with a DEFAULT of the old count
 * for the same two reasons as `rows`: every row already in the table was
 * written in twelfths, and so is every row a host from before this writes
 * later, since its `insert` does not name the column. This host names it on
 * every write (`editCanvas`). So a row is doubled once, when it says twelve,
 * and a database an older host wrote into in between has only that host's rows
 * moved. The two migrations are independent: a row from before both is doubled
 * down and across, one from between them only across.
 */
export function finerColumns(db: Database): void {
  add(db, 'placements', 'cols', `integer not null default ${COLUMNS_BEFORE}`)
  const scale = wider(1)
  db.query('update placements set x = x * ?, w = w * ?, cols = ? where cols = ?').run(scale, scale, COLUMNS, COLUMNS_BEFORE)
}

/**
 * Add a column that a database made by an older version will not have.
 *
 * `create table if not exists` only builds tables that are absent; it does
 * nothing to one that already exists with fewer columns, and there are
 * databases on people's machines from before this column was thought of. So
 * every column added after the first release is added here, guarded by what the
 * database actually reports rather than by a version number this would also
 * have to keep.
 *
 * `alter table add column` with a default is cheap and rewrites nothing, and
 * asking `pragma table_info` first means running it twice is not an error.
 */
export function add(db: Database, table: string, column: string, definition: string): void {
  const columns = db.query<{ name: string }, []>(`pragma table_info(${table})`).all()
  if (columns.some((c) => c.name === column)) return
  db.exec(`alter table ${table} add column ${column} ${definition}`)
}

/**
 * Take a column out, when the database is one that can.
 *
 * `alter table drop column` arrived in SQLite 3.35 and every Bun in use here is
 * far past it. The `try` is not scepticism about the version — it is about the
 * one thing SQLite refuses to drop, a column named in an index or a constraint,
 * which is a shape somebody could add later without thinking about this line.
 *
 * A drop that does not happen is harmless HERE and only here, because the
 * column being removed is dead: nothing reads it, nothing writes it, and it
 * holds NULL on every row. That is the condition under which this helper may be
 * used at all, and it is not a general licence to drop things quietly.
 */
export function drop(db: Database, table: string, column: string): void {
  const columns = db.query<{ name: string }, []>(`pragma table_info(${table})`).all()
  if (!columns.some((c) => c.name === column)) return
  try {
    db.exec(`alter table ${table} drop column ${column}`)
  } catch {
    /* Left in place, unread. See above for why that is survivable. */
  }
}

/**
 * A key no kehikko in this project has.
 *
 * Four random bytes is one collision in four thousand million, which is not why
 * the loop is here — it is here so the property "unique within a project" is
 * something this function promises rather than something it is very likely to
 * deliver. The `is null`-tolerant comparison matters during `open()`, where
 * older rows are being given keys one at a time.
 */
export function freshKey(db: Database, project: number | null): string {
  for (;;) {
    const key = randomBytes(4).toString('hex')
    const taken = db
      .query<{ n: number }, [string, number | null, number | null]>(
        'select count(*) as n from canvases where key = ? and (project_id = ? or (project_id is null and ? is null))',
      )
      .get(key, project, project)
    if (!taken?.n) return key
  }
}

const INITIAL_SCHEMA = `
    /*
     * The projects, which are the containers everything else sits in.
     *
     * A project is a NAME and a FOLDER, and that is the whole of it. The user's
     * own framing: "a project can have one or many kehikkos — one kehikko can
     * focus on writing documentation, another on design, another on coding."
     * So the folder is the identity and the name is what goes on screen.
     *
     * The path is unique, because two rows pointing at the same folder are two
     * names for one project and every list that showed both would be lying
     * about how many there are. The name is NOT unique: two folders may
     * reasonably be called "notes", and refusing the second would be this
     * host having an opinion about somebody's disk.
     *
     * A git worktree is a folder; opening one is opening a folder; the browser
     * in folders.ts says which folders are worktrees so a person can tell them
     * apart. Opening one must not write what git tracks in it: its id is in
     * uid when the file that would say it is committed (carries, below).
     */
    create table if not exists projects (
      id   integer primary key autoincrement,
      name text    not null,
      path text    not null unique,
      rank integer not null
    );
    create table if not exists canvases (
      id      integer primary key autoincrement,
      name    text    not null,
      rank    integer not null,
      epic    text,
      project text
    );
    create table if not exists placements (
      canvas integer not null references canvases(id) on delete cascade,
      module text    not null,
      x      integer not null,
      y      integer not null,
      w      integer not null,
      h      integer not null,
      primary key (canvas, module)
    );
    create index if not exists placements_by_module on placements (module);

    /*
     * What a module asked the host to keep for it, before protocol 2.51.0.
     *
     * Keyed by module and by nothing else — one string for every container of
     * the module on every kehikko. Still read, as what a container that has
     * kept nothing of its own starts from, and still written for a write that
     * names no container; see container_state below.
     *
     * The host never reads the value. It is a string in, the same string out,
     * and keeping it that way is what stops this table becoming a settings
     * store whose schema the host would then have to know.
     */
    create table if not exists module_state (
      module text primary key,
      state  text not null
    );

    /*
     * What a module asked the host to keep for ONE container: the module on
     * one kehikko (protocol 2.51.0, state.set with kehikko).
     *
     * The same module on two kehikot is two ways of looking, and keyed by
     * module they fought over one view — the last kehikko written won on both.
     * Every context names its kehikko, so the page can be told this
     * container's string when the person moves (context.kept), exactly as
     * it is told this container's filters.
     *
     * Not on the placements row, because the page writes those whole and a
     * module writes this; one table each, so neither overwrites the other. Not
     * cascaded from placements either, which a save deletes and re-inserts:
     * only from the kehikko. A container taken off and put back finds its view.
     * LOCAL, like module_state: it is never written into the project.
     */
    create table if not exists container_state (
      canvas integer not null references canvases(id) on delete cascade,
      module text    not null,
      state  text    not null,
      primary key (canvas, module)
    );
  `

function placementColumns(db: Database) {
  add(db, 'placements', 'grow', 'integer not null default 0')
  add(db, 'placements', 'pinned', 'integer not null default 0')
  add(db, 'placements', 'prompt', "text not null default ''")
  add(db, 'placements', 'prompt_for', 'text')
  add(db, 'placements', 'collapsed', 'integer not null default 0')
  add(db, 'placements', 'open_h', 'integer')
  /* The height a container's owner asked for, which `open_h` used to be a
     folded-only shadow of — see `Placement.wish`. Every row written before
     this column existed is given its wish once: what it had remembered while
     folded, or else the height it was drawing. `open_h` stays in the table and
     is not read again; a version of this host from before `wish` still finds
     what it wrote there. */
  add(db, 'placements', 'wish', 'integer')
  db.run('update placements set wish = coalesce(open_h, h) where wish is null')
  /* Whether a container is picked out as a target. Added to every database
     written before there was such a thing, where nothing is selected — which is
     what every container in them has been all along. */
  add(db, 'placements', 'selected', 'integer not null default 0')
  /* How far a container folds (1: its header, 2: its header and footer) and
     when its rows show (NULL: as the bar says). Every row written before these
     existed folds to its header and follows the bar, which is what all of them
     did. See `src/shared/rows.ts`. */
  add(db, 'placements', 'fold_rows', 'integer not null default 1')
  add(db, 'placements', 'show_rows', 'text')
  /* Whether a container is drawn as a tile (`Placement.tiled`). Every row written before tiles
     existed is not one. */
  add(db, 'placements', 'tiled', 'integer not null default 0')
  /* Which filter values a container is on, as JSON. Text rather than a table of
     its own for the reason a project's `selection` is text: it is read whole,
     written whole, and never queried by its contents — the host has no query it
     could write, since it does not know what any of the words mean. Empty
     object for every container written before this existed, which is what all
     of them were doing. */
  add(db, 'placements', 'filters', "text not null default '{}'")
  /* How often a container refreshes itself, in minutes. Nullable, because
     `null` is the ordinary state and means "only when somebody presses it" —
     which is what every container written before this existed was doing, and
     what a column defaulting to 0 could not have said without inventing an
     interval of no length. */
  add(db, 'placements', 'refresh_every', 'integer')
  /* Which version a container runs, as a tag; NULL is latest, which is what
     every container written before versions existed has been running. */
  add(db, 'placements', 'version', 'text')
  /* The scope the person picked for a container (protocol 2.29.0); NULL is the
     module's default, which every container before scopes has been at. */
  add(db, 'placements', 'scope', 'text')
  finerRows(db)
  finerColumns(db)
  add(db, 'canvases', 'selection', 'text')
}

function canvasColumns(db: Database) {
  /* The connections switched off on a kehikko (`src/shared/connections.ts`), as JSON; empty is automatic. */
  add(db, 'canvases', 'connections', "text not null default ''")
  /*
   * Which project a kehikko is in, added to databases written before projects
   * existed. Every canvas in one of those has NULL here until `adopt()` files
   * it — see `projects.ts`, and the essay on `Canvas.project` in `canvases.ts`
   * for why the text column it replaces was the wrong shape rather than an
   * unfilled one.
   *
   * `on delete cascade`, which SQLite honours because `foreign_keys` is on
   * above: removing a project removes its kehikot, because a kehikko in a
   * project that is gone is a layout of containers over a folder that is not there.
   */
  add(db, 'canvases', 'project_id', 'integer references projects(id) on delete cascade')
  /*
   * And the text column it replaces, taken out.
   *
   * Dropping is not this file's habit — every other schema change here is an
   * `add`, because a database on somebody's machine must open — and this one
   * earns the exception. Leaving `project text` in place would leave two
   * columns called nearly the same thing, one of which is a name and one of
   * which is an id, in a table two programs both write to. The next person to
   * type `project` in a query would get the dead one, which still contains
   * NULL on every row, and nothing would fail.
   *
   * Nothing is lost by dropping it: it is NULL on every canvas that has ever
   * been written, which is the whole reason this change is happening.
   */
  drop(db, 'canvases', 'project')
  /*
   * The portable identity — see the essay on `Canvas.key` in `canvases.ts`, and
   * after `project_id` because a fresh key is unique within a project. Every canvas written
   * before it existed gets one here, once, so that the first time its project's
   * file is written every kehikko in it can be recognised on the next machine.
   * Generated rather than derived from the name, because the name is neither
   * unique nor stable, and a key that changed with a rename would make one
   * kehikko into two.
   */
  add(db, 'canvases', 'key', 'text')
  for (const row of db.query<{ id: number; project: number | null }, []>('select id, project_id as project from canvases where key is null').all()) {
    db.query('update canvases set key = ? where id = ?').run(freshKey(db, row.project), row.id)
  }
}

function subjectColumns(db: Database) {
  /*
   * What a project is about — see `Subject` — moved off the kehikot and onto
   * the project.
   *
   * Detected by the column being absent, so it runs exactly once per database.
   * Each project is given the epic, and the selection that came with it, of its
   * first kehikko in the dropdown's order that had an epic at all; a project
   * none of whose kehikot had one starts with none. Every project is then
   * marked, so that the page's first load may correct "first" to "the one you
   * were last on" — see `hintSubject`, and why only the page can know that.
   *
   * `canvases.epic` and `canvases.selection` are left in the table, unread and
   * never written again. Dropping them would need the same care `drop` above
   * describes, for no gain, and they are what `hintSubject` reads its one
   * answer from; a version of this host from before the move still finds what
   * it wrote there.
   */
  const moving = !db
    .query<{ name: string }, []>('pragma table_info(projects)')
    .all()
    .some((c) => c.name === 'epic')
  add(db, 'projects', 'epic', 'text')
  add(db, 'projects', 'selection', "text not null default '[]'")
  add(db, 'projects', 'subject_pending', 'integer not null default 0')
  /* The parts of the epic a project is focused on — see `Subject`. A JSON list
     of part ids for the reason `selection` is one, and `'[]'` by default,
     which is "the whole epic": a database from before parts existed reads as
     every project on all of its epic, which is what it was. */
  add(db, 'projects', 'parts', "text not null default '[]'")
  /* "All epics" — see `Subject.scope`. `'epic'` by default, which is what every
     project was before the column: one epic, or none. */
  add(db, 'projects', 'scope', "text not null default 'epic'")
  /* The space a project is on when epic and parts cannot say it (`Subject.space`), as JSON; NULL for
     every project before spaces, and whenever epic and parts say it all. An older host never reads it,
     and a space that no longer agrees with the columns it wrote is dropped on read. */
  add(db, 'projects', 'space', 'text')
  return moving
}

function projectColumns(db: Database) {
  /*
   * A project's permanent id (protocol 2.1.0), the one in its own
   * `.kehikot/project.json` — see `projectIdentity.ts`. The path is where the
   * project is NOW; this is what it is, and a folder found elsewhere carrying
   * it is the same project, its kehikot and Inbox history kept by `update
   * projects set path`. Nullable: a database from before it, and a project
   * whose folder was already gone when this host first looked, have none until
   * the folder is met. Unique by an index, because `alter table add column`
   * cannot add a unique column — and a unique index lets any number of NULLs in.
   */
  add(db, 'projects', 'uid', 'text')
  db.exec('create unique index if not exists projects_by_uid on projects (uid)')
  /*
   * Where a project used to be: one row per path it was relinked away from,
   * with when. Nothing in this host reads a project by these; they are kept
   * because a module may need them — an agent's transcripts, for one, may be
   * filed under the path the project had then.
   */
  /*
   * Where a project's folder is, as macOS can find it again after a rename or
   * a move: bookmark data (`bookmarks.ts`), minted when a project is added or
   * relinked and whenever it resolves stale. A machine-level cache, never
   * project data: what it resolves to is checked against the project's id
   * before anything is done with it (`followProjects`). Null off macOS.
   */
  add(db, 'projects', 'bookmark', 'blob')
  /*
   * The path a project was followed away from by its bookmark, until a page has
   * said so to the person once ("<name> was moved to …"). Cleared by
   * `POST /host/projects/followed`.
   */
  add(db, 'projects', 'followed_from', 'text')
  /*
   * 1 when a person picked this folder (the picker, an agent's add, the seed
   * they named), null when the host opened it by itself: the home folder a
   * fresh host falls back to. A folder nobody picked is read and never
   * written (`isReadOnlyRoot`, `projectRoot.ts`). Rows from before the column
   * are null, so an old home fallback becomes read-only until it is picked.
   */
  add(db, 'projects', 'picked', 'integer')
  /*
   * The folder's identity on its disk (device and inode, `folderIdentity` in
   * `projectRoot.ts`), recorded whenever this host knows the folder at `path`
   * is the project. A folder at the path with another identity and nothing in
   * it but `.kehikot/` is a ghost an older host made, not the project. Null
   * for a row from before, and off a disk that keeps no inodes.
   */
  add(db, 'projects', 'folder', 'text')
  /*
   * Set when this project's id is kept here and not in its folder: what the
   * folder's `.kehikot/project.json` says instead ('' for no id), null when the
   * file says the id. The file was left alone because git tracks it — a worktree, a
   * clone or a copy of a project whose `.kehikot/` is committed — or could not be
   * written (`identify`). With it and `folder` the project is still found after a
   * move, though the file does not name it. An older host ignores the column.
   */
  add(db, 'projects', 'carries', 'text')
  db.exec(`
    create table if not exists project_paths (
      project_id integer not null references projects(id) on delete cascade,
      path       text    not null,
      until      text    not null
    );
    create index if not exists project_paths_by_project on project_paths (project_id);
  `)
}
