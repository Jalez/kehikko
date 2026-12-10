import type { Database } from 'bun:sqlite'
import {
  LIMITS,
  MODULE_ID,
  REFRESH_EVERY_MAX,
  REFRESH_EVERY_MIN,
  type FilterChoice,
  MODULE_SCOPES,
  type ModuleScope,
} from 'kehikot-module-protocol'
import { CANVAS_ROWS, COLUMNS } from '../../src/shared/fit.ts'
import { changedOnly } from '../base/quietWrites.ts'
import { freshKey } from './canvasesSchema.ts'
import { filtersFrom, filtersIn } from './canvasFilters.ts'
import { isVersionTag } from '../git/versions.ts'
import { AUTOMATIC, settingIn, tidy, type ConnectionsSetting } from '../../src/shared/connections.ts'
import type { FoldRows } from '../../src/shared/rows.ts'

/**
 * The canvases, which are the one thing this host does store.
 *
 * ## Why there is a database here at all
 *
 * There did not used to be. The arrangement lived in `localStorage`, and the
 * argument for that was good while it was true: a layout is a property of one
 * person looking at one screen, it is not a document, and putting it on the
 * server would make the host something that has a database — and then there
 * would be a question about what else belongs in it.
 *
 * What changed is that there is now more than one canvas. A canvas has a NAME
 * somebody typed, it is one of several, and a person moves between them. That
 * is no longer a view preference; it is a small amount of the person's own
 * work, and work that exists only in a browser profile is work a cleared cache
 * destroys without asking.
 *
 * The question about what else belongs in it has an answer, and it is the same
 * answer as before: nothing. This database holds canvases and the placements on
 * them. It holds nothing about a module beyond its id — no cached manifest, no
 * last-known condition, no name — because a module is a running program and the
 * only honest source for what it is, is it.
 *
 * ## What stays in the browser
 *
 * Which canvas is open. That genuinely is a property of one tab: two windows on
 * two screens showing two canvases is a reasonable thing to do, and a server
 * that stored "the current canvas" would make them fight over it.
 *
 * ## Placements are rows, not a blob
 *
 * A JSON column would have been fewer lines. Rows are here so that "which
 * canvases is this module on" is a question with an answer — which the canvas
 * needs, because a module placed on two of them is loaded once and shown twice.
 *
 * ## This database is now a cache, and the record is in the project
 *
 * Everything above was written when this file was the only place a kehikko
 * existed. It is not any more: each project's kehikot are written to
 * `<project>/.kehikot/host/kehikot.json`, that file is what travels between
 * computers, and when the two disagree the file wins. `kehikot.ts` has the
 * essay, the rule for every case, and the list of which fields travel — read
 * that list before adding a column here, because a column that is not on it
 * does not leave this machine. What this file is still for is everything the
 * page asks in a hurry: rows, ids, and the "which canvases hold this module"
 * question that made placements rows in the first place.
 */

/* The schema and its migrations, `open()` among them: `canvasesSchema.ts`. What a project is about (its
   subject): `canvasSubject.ts`. A container's filter choice as stored: `canvasFilters.ts`. Their names are
   said here too, so every caller of this file reads them where it always did. */
export { add, databaseFile, drop, finerColumns, finerRows, open } from './canvasesSchema.ts'
export {
  epicFromKehikot,
  followSubjects,
  hintSubject,
  listSubjects,
  readSubject,
  setSubject,
  spaceOfSubject,
  type Subject,
  type SubjectEdit,
} from './canvasSubject.ts'
export { filtersIn } from './canvasFilters.ts'

export interface Placement {
  i: string
  x: number
  y: number
  w: number
  h: number
  /**
   * Whether this container follows the height its module asks for.
   *
   * Off by default, and off is the honest default: a container is the size the
   * person dragged it to. When it is on they have said, for this container, that
   * they would rather it fitted its contents than stayed where they put it.
   *
   * Stored per placement rather than per module, because it is a property of
   * this container on this kehikko — the same module can be a fixed strip on one and
   * grow to fit on another.
   */
  grow: boolean
  /**
   * Whether this container has been pinned, and stops hearing about the canvas.
   *
   * Per placement rather than per module, unlike `state` and for the opposite
   * reason: a pin is a fact about one container on one kehikko. Holding a module
   * still here while another kehikko moves it around is the entire use — two
   * containers on two epics, side by side, to compare.
   *
   * The module is told, in `kehikot.context`. A host that pinned silently would
   * leave a module describing itself as showing the open epic while it showed a
   * remembered one, unable to tell a person's pin from the canvas not having
   * moved — which is why this host refused to pin at all until the protocol
   * grew a word for it.
   */
  pinned: boolean
  /**
   * What somebody wrote on this container for another module to work from.
   *
   * A container AUTHORS a prompt and aims it at a module; the module it is aimed at
   * RECEIVES the composition of everything aimed at it. Both halves are stored
   * here because both are facts about this container on this kehikko: the same
   * module can carry different instructions on two different canvases, which is
   * most of the point of writing them per canvas rather than per module.
   *
   * Empty means nothing was written. `promptFor` naming a module that is not on
   * this canvas is not an error — a container can be taken off and put back, and
   * throwing the prompt away in between would lose something a person typed.
   */
  prompt: string
  promptFor: string | null
  /**
   * Whether this container is collapsed to its header.
   *
   * Per placement, like `grow` and `pinned` and for the same reason: it is a
   * statement about this container on this kehikko. The same module can be a
   * full-height panel on one canvas and a folded title bar on another, and
   * which it is is the arrangement's business.
   *
   * The module is NOT told, and that is a decision rather than an omission —
   * see the essay on `onCollapse` in `App.tsx`.
   */
  collapsed: boolean
  /**
   * How far a fold goes, as a page draws it: Settings › Appearance's, the
   * same for every container (`src/shared/appearance.ts`), stamped on by the
   * page. Never stored and never read back: the `fold_rows` and `show_rows`
   * columns a host before Appearance wrote per container are left as they
   * are and ignored, and written at rest.
   */
  foldRows?: FoldRows
  /**
   * Whether this container is drawn as a tile — a small square with its module's icon, name and
   * footer readout (`src/shared/columns.ts`, `TILE_COLUMNS`). Per placement and personal, like
   * `collapsed`, and never at the same time as it. `w` and `wish` keep the size it is restored to.
   * Optional: absent is no tile, which is what every container written before tiles was.
   */
  tiled?: boolean
  /**
   * The height this container's owner last asked for, in grid rows.
   *
   * ## Not the same fact as `h`, and the difference is the whole point
   *
   * `h` is what is DRAWN. `wish` is what was ASKED FOR — by a hand on the
   * corner, or by the module when `grow` is on — and the two part company
   * whenever a column is over-subscribed: a neighbour growing squeezes this
   * container's `h` and leaves its `wish` alone, so that when the neighbour
   * folds and the rows are free again, this container comes back to the height
   * it wanted. The rule that turns wishes into heights is `granted` in
   * `src/shared/columns.ts`, and the essay there is the reason this column
   * exists: a squeeze that wrote itself into the stored height destroyed the
   * evidence of what the person had wanted, and nothing could give it back.
   *
   * Folding leaves it alone too. A folded container is drawn at one row and
   * its wish is what unfolding returns it towards — subject to the budget, as
   * every wish is.
   *
   * ## What became of `openH`
   *
   * There used to be an `openH` beside `collapsed`: the height a container had
   * when it was folded, or `null`. That was this, seen only through the fold —
   * a wish that was remembered while folded and thrown away the moment the
   * container was open, which is exactly when a squeezed container needed it.
   * It is folded into this column: `open_h` is read once into `wish` for every
   * row written before, and never read again. A row from before either existed
   * wishes for the height it had, which is what it has been drawing all along.
   */
  wish: number
  /**
   * Whether this container has been picked out as a target on this kehikko.
   *
   * ## A third axis, and it is not either of the other two
   *
   * A project's `Subject.selection` is REFS — `gh#105`, `!44` — somebody picked
   * out of a tracker, and a passage is a place inside a document. Neither is this.
   * This says which of the containers arranged here are the ones being aimed
   * at: "work on these two", said about the canvas rather than about the work.
   *
   * ## Why it is a field on the placement rather than a list on the canvas
   *
   * The selection of refs is a JSON column on `projects` because a ref is a
   * name for something outside this host, and nothing here can check it. A
   * container is not like that: it is a row in this table, and the only
   * containers that can be selected are the ones on the canvas. Putting the
   * flag ON the row makes that a fact of the schema rather than a rule somebody
   * has to enforce — a module taken off a kehikko takes its selection with it,
   * because the row is deleted, and there is no second list left holding the
   * name of a container that is not there.
   *
   * ## Why it is stored at all, when a passage is not
   *
   * A passage is not written down because it is a claim about a mutable file
   * that nobody is left to renew — see the essay in `src/App.tsx`. Run the same
   * test here and it comes out the other way. This is a claim about the
   * canvas's OWN arrangement, and the arrangement is the thing this database
   * exists to remember. A person who ticks three containers, closes the tab and
   * comes back has not stopped meaning those three; the containers are still
   * there, still in the same places, and a selection that evaporated overnight
   * would be the one part of their arrangement that did not survive being
   * looked away from.
   *
   * Per placement for the reason `pinned` and `collapsed` are: the same module
   * can be the target on one kehikko and a bystander on another, and which it
   * is, is that kehikko's business.
   *
   * Every module on the kehikko IS told, now, and told the same thing: the
   * list of containers and which of them are picked out, in
   * `context.containers`. It was not, for a while, and that was a decision —
   * the essay on `onSelect` in `src/App.tsx` keeps the old argument and says
   * what changed it.
   */
  selected: boolean
  /**
   * Which of the filters this module offers are chosen for this container.
   *
   * A record of group id to option id, as the module named them. The host does
   * not know what any of it means — see the essay on `filterOptionSchema` in
   * the protocol — and stores it the way it stores `module_state`: because
   * somebody has to, and not because it can read it.
   *
   * ## Why here, and not in `module_state` or in the module
   *
   * `module_state` is keyed by module and by nothing else, deliberately, and
   * that is exactly wrong for this. Two containers showing the same module on
   * two different kehikot are two things a person is looking at in two
   * different ways: one narrowed to this file, one showing everything. Keyed by
   * module they would share a value and fight over it, which is not a
   * hypothetical — the notifications module keeps its scope in `localStorage`
   * today, which is per BROWSER, and every notifications container in every
   * canvas already shares one choice for that reason.
   *
   * The module remembering it for itself has a second problem on top of that
   * one. A module that is not running remembers nothing, and this host stops
   * modules and starts them again; a choice that only exists while the program
   * is up is a choice that does not survive quitting the app, which is the one
   * thing it has to do. And it would only work for modules that hold state at
   * all — several of the ones with filters do not, and a facility that covered
   * two thirds of the population would not have been worth building.
   *
   * So it goes where `collapsed`, `pinned` and `selected` go: on the row, in
   * this database, as a fact about how this container on this kehikko is being
   * looked at. It survives a restart, a reaped module, and closing the laptop.
   *
   * ## What is NOT promised
   *
   * That any of it still means anything. A module that changes its options
   * between one run and the next leaves values here naming things it no longer
   * offers, and this table cannot know: it never knew what they meant. Deciding
   * what to do about that is the page's, at the moment it has the live offer in
   * front of it — see `src/shared/filters.ts`. What is stored is what was pressed.
   */
  filters: FilterChoice
  /**
   * How often this container refreshes itself, in minutes, or `null` for "only
   * when somebody presses it".
   *
   * ## The clock is the host's, and the interval is this row's
   *
   * A module says it CAN be refreshed and when it last was — its own fact about
   * its own data, which no host can work out. How often to ask is the other
   * half, and that half is not the module's at all: it is a person's setting
   * about one container on one kehikko, in the same family as `filters`, stored
   * for the same three reasons and against the same failures.
   *
   * It has to survive quitting the app, so it cannot live in a running program.
   * It is per CONTAINER, so it cannot live in `module_state`, which is keyed by
   * module and would give every container of one module the same interval —
   * exactly the collision the essay on `filters` above describes. And a module
   * holding it would have to be running for it to exist at all, while this host
   * stops modules and starts them again.
   *
   * The module is never told the number. One that knew it would be tempted to
   * run a second timer beside the host's, and two timers on one list is
   * somebody's rate limit spent twice — see `MESSAGE.REFRESH` in the protocol.
   *
   * `null` rather than `0` is how "not on a clock" is said. Zero would be an
   * interval of no length, which a program will one day divide by or loop on.
   * The bounds are the protocol's `REFRESH_EVERY_MIN` and `REFRESH_EVERY_MAX`.
   */
  refreshEvery: number | null
  /**
   * Which version of its module this container runs: a semver tag such as
   * `v1.2.0`, or `null` for "latest" — the module's own checkout, exactly as
   * before versions existed.
   *
   * Per CONTAINER, which is the decision on issue #30: two kehikot can hold
   * the same module at two versions, and that is what makes comparing them
   * possible. Containers pinned to the same tag share one process; a second
   * process exists only when a second version is wanted. See
   * `server/modules/versionRuns.ts`.
   *
   * Not to be confused with `pinned`, which is older and means something else
   * entirely: a container that stops hearing about the canvas. A container is
   * "pinned to v1.2.0" in the header; the field is called `version` so the two
   * never share a name in code.
   */
  version: string | null
  /**
   * The scope the person picked for this container (protocol 2.29.0): what its
   * module's content belongs to, among the scopes the module lists. `null` is
   * the module's default, which is every container before scopes existed. Kept
   * only when it differs from the default (`scopeToKeep`), so an arrangement
   * on defaults writes nothing new. A scope the module does not (or no longer)
   * list reads as its default where it is used (`scopeOfContainer`).
   */
  scope: ModuleScope | null
}

export interface Canvas {
  /**
   * This machine's row number, and nothing more.
   *
   * Every route, every `localStorage` entry and every open-page report names a
   * kehikko by this, and all of those are conversations between one page and
   * one server on one computer. A module is told it too, to tell near from
   * far inside one running page, and is told not to keep it: see `key`.
   */
  id: number
  /**
   * The kehikko's identity everywhere else — the one that travels.
   *
   * ## Why there are two
   *
   * `id` is an autoincrement. The same kehikko cloned onto a second computer
   * lands in a database that has already handed out 1, 2 and 3 to other things,
   * so an integer cannot say "this is that one". The name cannot either: two
   * kehikot in one project may share a name — nothing here has ever refused it
   * — and a rename would turn one kehikko into a different one.
   *
   * So each canvas carries a short generated key, written into the project's
   * own `.kehikot/host/kehikot.json` beside its name, and that file is what
   * `server/projects/kehikot.ts` reads on another machine to say "this row is that
   * kehikko". Eight hex characters: unique enough for a list a person can see
   * all of, short enough to read in a diff. A person may also write one by hand
   * — `writing`, `review` — and the file's schema allows it.
   *
   * Unique within a project, not globally: the file is per project, so that is
   * the only scope in which two keys could ever meet. Never edited and never
   * shown to a person.
   *
   * It IS sent to modules, since protocol 1.1.0: as `context.kehikko.key` and
   * `event.kehikko.key`, beside the `id`, because a module that keeps
   * something per kehikko needs a name for it that is still true after the
   * project is removed and added again — which `id` is not. See
   * `kehikkoOnWire` in `src/host/context.ts`.
   */
  key: string
  name: string
  /*
   * There is no epic here, and no selection, and that is a decision rather than
   * an omission. A kehikko used to carry both: "which epic this kehikko is
   * about", and the refs picked out on it. So switching kehikko switched the
   * epic, because each one remembered its own — and the person reported it
   * plainly: "when I switch the kehikko it also switches the epic, even though
   * it shouldn't."
   *
   * The epic is picked per PROJECT and stays put; a kehikko is only a layout.
   * See `Subject` below and the essay in `src/host/context.ts`. The `epic` and
   * `selection` columns are still in the table, unread and unwritten, for the
   * one-time move described at the end of `open()`.
   */
  /**
   * Which project this kehikko belongs to, as a project id.
   *
   * ## This used to be a name, and the name was the bug
   *
   * The column was `project text`, holding a project's name as a property of
   * one canvas. It was NULL on every canvas that has ever existed here, and
   * that is not because nobody filled it in — it is because it was the wrong
   * way round. A project is not a thing a canvas HAS; it is the thing a canvas
   * is IN. Kehikot that all showed one folder's epics did not say so, because
   * saying so was a label somebody had to remember to type rather than a fact
   * about where they were standing.
   *
   * So a project is a row of its own — a name and a folder — and this is a
   * foreign key into it. The hierarchy the user asked for is the one VS Code
   * has: a project is a folder you open, and a kehikko is a saved layout
   * inside it. One project, many kehikot, one per purpose.
   *
   * Nullable at the type level and, after `adopt()` has run, never null in
   * practice: a kehikko belonging to no project is a kehikko no project's
   * dropdown lists, which is work a person cannot reach. See `projects.ts`.
   */
  project: number | null
  placements: Placement[]
  /**
   * Which connections between its modules the person switched off, or whose provider they chose
   * (`src/shared/connections.ts`). The kehikko's, like its arrangement: it says how this kehikko
   * works, so it is in `kehikot.json` and travels. Automatic (`{ off: [], only: [] }`) for every
   * kehikko nobody changed.
   */
  connections: ConnectionsSetting
}

/**
 * A placement as it ARRIVES, which is not quite a placement.
 *
 * Everything in it came over HTTP from a page and is checked before it is
 * written; the type says so by making the one field that has a sensible default
 * optional. A canvas sent by an older page, or by anything hand-written, has no
 * `grow` in it, and that is not an error — it is off.
 */
export type PlacementInput = Omit<
  Placement,
  | 'grow'
  | 'pinned'
  | 'prompt'
  | 'promptFor'
  | 'collapsed'
  | 'tiled'
  | 'foldRows'
  | 'wish'
  | 'selected'
  | 'filters'
  | 'refreshEvery'
  | 'version'
  | 'scope'
> & {
  grow?: boolean
  pinned?: boolean
  prompt?: string
  promptFor?: string | null
  collapsed?: boolean
  tiled?: boolean
  /** Taken and dropped: Appearance's, never the placement's. */
  foldRows?: number | null
  /** Absent means "the height it has": see `cleaned`. */
  wish?: number | null
  selected?: boolean
  filters?: FilterChoice
  refreshEvery?: number | null
  /** Absent or anything but a version tag means latest. */
  version?: string | null
  /** Absent or anything but a scope word means the module's default. */
  scope?: string | null
}

/** What a canvas may be changed to. Absent means unchanged; `null` means cleared. */
export interface CanvasEdit {
  name?: string
  /** Which project this kehikko is in, as an id. Moving one between projects is a real edit. */
  project?: number | null
  placements?: PlacementInput[]
  /** The connections switched off or chosen; the whole setting, replaced. */
  connections?: ConnectionsSetting
}

/* What a project is about, `Subject`, and its edit: `canvasSubject.ts`. */

const NAME_MAX = 60
const PLACEMENTS_MAX = 64

/**
 * Every canvas, in the order they are shown.
 *
 * All of them, with their placements, in two queries rather than one per
 * canvas. There will never be enough canvases for that to matter and it is
 * still the right shape: the caller wants the whole list, and a list that
 * arrives in pieces is a list that can be half-read.
 */
export function listCanvases(db: Database): Canvas[] {
  /*
   * All of them, from every project, and the page filters.
   *
   * This is deliberate and it is what makes switching project free. The canvas
   * layer loads a module's page ONCE and keeps it for as long as the module is
   * on ANY kehikko — see `everyPlaced` and `Frames.tsx`. If this answered with
   * one project's kehikot, then switching project would shrink that union, and
   * every frame not on the new project's canvases would be unmounted: a
   * terminal mid-command killed, a half-typed line gone, every scroll position
   * lost. The user chose re-pointing over reloading precisely to avoid that, so
   * the server hands over everything and the header shows one project's worth.
   */
  const rows = db
    .query<
      { id: number; key: string; name: string; project: number | null; connections: string },
      []
    >('select id, key, name, project_id as project, connections from canvases order by rank, id')
    .all()

  const placements = db
    .query<
      {
        canvas: number
        i: string
        x: number
        y: number
        w: number
        h: number
        grow: number
        pinned: number
        prompt: string
        prompt_for: string | null
        collapsed: number
        tiled: number
        wish: number | null
        selected: number
        filters: string
        refresh_every: number | null
        version: string | null
        scope: string | null
      },
      []
    >(
      'select canvas, module as i, x, y, w, h, grow, pinned, prompt, prompt_for, collapsed, tiled, wish, selected, filters, refresh_every, version, scope from placements order by canvas, module',
    )
    .all()

  const byCanvas = new Map<number, Placement[]>()
  for (const row of placements) {
    const {
      canvas,
      grow,
      pinned,
      prompt,
      prompt_for: promptFor,
      collapsed,
      tiled,
      wish,
      selected,
      filters,
      refresh_every: refreshEvery,
      version,
      scope,
      ...rest
    } = row
    /* SQLite has no boolean. It comes back as 0 or 1 and is turned into one
       here, at the edge, so nothing above this line has to remember. */
    const placement: Placement = {
      ...rest,
      grow: grow === 1,
      pinned: pinned === 1,
      prompt,
      promptFor,
      collapsed: collapsed === 1,
      /* A tile is never folded too: a row saying both is read as folded. */
      ...(tiled === 1 && collapsed !== 1 ? { tiled: true } : {}),
      /* The migration above filled this for every row that existed; `?? h` is
         for a row written by a version of this host from before `wish` and read
         by this one without the migration having run again — which it does on
         every open, so this is a belt for braces. */
      wish: wish ?? rest.h,
      selected: selected === 1,
      filters: filtersFrom(filters),
      /* Bounded on the way out as well as on the way in, because this column is
         on somebody's own disk and can be restored from an older version or
         hand-edited. An interval of zero — or of a year — reaching the page
         would be a timer nobody could reason about. */
      refreshEvery: everyIn(refreshEvery),
      /* Read through the same check as on the way in: a hand-edited row that
         is not a tag runs latest rather than something nobody can name. */
      version: isVersionTag(version) ? version : null,
      scope: scopeIn(scope),
    }
    const list = byCanvas.get(canvas)
    if (list) list.push(placement)
    else byCanvas.set(canvas, [placement])
  }

  return rows.map((row) => ({
    ...row,
    placements: byCanvas.get(row.id) ?? [],
    connections: settingIn(row.connections),
  }))
}

/**
 * Make one. It goes at the end, because that is where a person looks for a
 * thing they just made.
 *
 * `key` is given only by `server/projects/kehikot.ts`, when the kehikko already has one
 * because it arrived in a project's file from another machine. Everything a
 * person makes here gets a fresh one.
 */
export function createCanvas(db: Database, name?: string, project: number | null = null, key?: string): Canvas {
  const clean = tidyName(name) ?? 'canvas'
  const identity = key ?? freshKey(db, project)
  const row = db
    .query<{ id: number }, [string, number | null, string]>(
      'insert into canvases (name, rank, project_id, key) values (?, (select coalesce(max(rank), 0) + 1 from canvases), ?, ?) returning id',
    )
    .get(clean, project, identity)
  if (!row) throw new Error('the canvas was not written')
  return { id: row.id, key: identity, name: clean, project, placements: [], connections: AUTOMATIC }
}

/**
 * Put a project's kehikot in a given order.
 *
 * The one write to `rank` after creation, and only `kehikot.ts` makes it: the
 * project's file lists its kehikot in order, and the order is part of what the
 * file says. Ranks are dense from 1 for the ids given; they may collide with
 * another project's ranks and that is harmless, because the page never shows
 * two projects' kehikot in one list. A canvas made afterwards still lands at
 * the end — `createCanvas` takes the global maximum plus one.
 */
export function orderCanvases(db: Database, ids: readonly number[]): void {
  const set = db.query('update canvases set rank = ? where id = ?')
  ids.forEach((id, index) => set.run(index + 1, id))
}

/* A key no kehikko in this project has, `freshKey`: `canvasesSchema.ts`, where `open()` gives older rows theirs. */

/**
 * Change one, and say whether there was one to change.
 *
 * In a transaction, because a rename and a rearrangement arriving together must
 * not half-happen — and because replacing the placements is a delete and then
 * an insert, which is exactly the shape that leaves a canvas empty if it stops
 * in the middle.
 */
export function editCanvas(db: Database, id: number, edit: CanvasEdit): Canvas | null {
  const write = db.transaction(() => {
    const exists = db.query<{ id: number }, [number]>('select id from canvases where id = ?').get(id)
    if (!exists) return false

    if (edit.name !== undefined) {
      const name = tidyName(edit.name)
      /* A name that is only spaces is not a rename, it is a slip of the hand.
         The previous name is kept rather than replaced with an empty label,
         because a canvas with no name in the switcher is one nobody can pick
         out of a list. */
      if (name) db.query('update canvases set name = ? where id = ?').run(name, id)
    }
    if (edit.project !== undefined) {
      /* An id or nothing. A project id that names no project is refused by the
         foreign key rather than by a check written here, which is the point of
         having turned this from a name into a key. */
      db.query('update canvases set project_id = ? where id = ?').run(
        typeof edit.project === 'number' && Number.isInteger(edit.project) ? edit.project : null,
        id,
      )
    }
    if (edit.connections !== undefined) {
      const setting = tidy(edit.connections)
      db.query('update canvases set connections = ? where id = ?').run(
        setting.off.length || setting.only.length ? JSON.stringify(setting) : '',
        id,
      )
    }
    if (edit.placements !== undefined) {
      db.query('delete from placements where canvas = ?').run(id)
      const insert = db.query(
        /* `rows` and `cols` named, with the counts this host counts in: a row
           that does not say is one an older host wrote, in the old rows or
           columns (`finerRows`, `finerColumns`). */
        'insert or replace into placements (canvas, module, x, y, w, h, grow, pinned, prompt, prompt_for, collapsed, fold_rows, show_rows, wish, selected, filters, refresh_every, version, scope, rows, cols, tiled) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      for (const p of cleaned(edit.placements)) {
        insert.run(
          id,
          p.i,
          p.x,
          p.y,
          p.w,
          p.h,
          p.grow ? 1 : 0,
          p.pinned ? 1 : 0,
          p.prompt,
          p.promptFor,
          p.collapsed ? 1 : 0,
          /* At rest: how far a fold goes and when the rows show are Appearance's now. */
          1,
          null,
          p.wish,
          p.selected ? 1 : 0,
          JSON.stringify(p.filters),
          p.refreshEvery,
          p.version,
          p.scope,
          CANVAS_ROWS,
          COLUMNS,
          p.tiled ? 1 : 0,
        )
      }
    }
    return true
  })

  if (!write()) return null
  return listCanvases(db).find((canvas) => canvas.id === id) ?? null
}

/**
 * Remove one, and say whether there was one to remove.
 *
 * The last canvas cannot be deleted, and that is less a safety rail than an
 * admission: this host with no canvas has no state to be in. Some screen would
 * have to explain that there is nothing and offer the one button that makes a
 * canvas — which is the empty canvas, spelled worse.
 */
export function deleteCanvas(db: Database, id: number): 'deleted' | 'no-such-canvas' | 'the-last-one' {
  const exists = db
    .query<{ project: number | null }, [number]>('select project_id as project from canvases where id = ?')
    .get(id)
  if (!exists) return 'no-such-canvas'

  /*
   * The last one IN ITS PROJECT, which is a narrower rule than the one this
   * used to have and a truer one.
   *
   * It used to count every canvas on the machine, and that was right when there
   * was one list of them. Now that a project shows its own kehikot and no
   * others, a project emptied of them is a project whose header has nothing to
   * open — the same nothing-to-be-in state the old rule was protecting, one
   * level down. Counting globally would let somebody empty the project they are
   * standing in as long as another project still had one, and they would be
   * looking at a header with no kehikko in it and no explanation.
   */
  const siblings =
    exists.project === null
      ? (db.query<{ n: number }, []>('select count(*) as n from canvases where project_id is null').get()?.n ?? 0)
      : (db
          .query<{ n: number }, [number]>('select count(*) as n from canvases where project_id = ?')
          .get(exists.project)?.n ?? 0)
  if (siblings <= 1) return 'the-last-one'
  db.query('delete from canvases where id = ?').run(id)
  return 'deleted'
}

/**
 * Remove one because the project's file no longer lists it.
 *
 * Without the last-one rule `deleteCanvas` has, and that is not a loophole: the
 * rule exists so a PERSON cannot press their way into a project with nothing
 * in it, and this is not a press. It is `server/projects/kehikot.ts` making the database
 * agree with the file, and a file that lists no kehikot is allowed to — the
 * guarantee of at least one is `ensureCanvases`'s, and it runs afterwards and
 * writes what it makes back into the file. Nothing else may call this.
 */
export function dropCanvas(db: Database, id: number): void {
  db.query('delete from canvases where id = ?').run(id)
}

/**
 * The canvases, with a guarantee that there is at least one.
 *
 * A first run has no rows, and a host whose first screen reads "you have no
 * canvases, make one" has asked a person to do something the program could have
 * done itself.
 */
export function ensureCanvases(db: Database, project: number | null = null): Canvas[] {
  const canvases = listCanvases(db)
  const here = project === null ? canvases : canvases.filter((canvas) => canvas.project === project)
  if (here.length) return canvases
  createCanvas(db, 'kehikko', project)
  return listCanvases(db)
}

/** Which canvases hold a module. The reason placements are rows. */
/**
 * What this module last asked the host to keep, or null.
 *
 * Null rather than an empty string, because a module has to tell "nothing kept"
 * from "kept, and it was empty" — only one of those means it should draw its
 * defaults.
 */
export function readState(db: Database, module: string): string | null {
  const row = db
    .query<{ state: string }, [string]>('select state from module_state where module = ?')
    .get(module)
  return row?.state ?? null
}

/** Keep a string for a module. The host does not read it; see `state.set`. */
export function keepState(db: Database, module: string, state: string): void {
  /* The same string asked again is not written again (`changedOnly`). */
  db.query(`insert into module_state (module, state) values (?, ?) on conflict (module) do update set state = excluded.state ${changedOnly('module_state', ['state'])}`).run(
    module,
    state.slice(0, LIMITS.MODULE_STATE),
  )
}

/**
 * What this module asked to keep for each of its containers, by kehikko id
 * (protocol 2.51.0). A kehikko with no entry has kept nothing of its own and
 * starts from `readState`.
 */
export function readKept(db: Database, module: string): Record<number, string> {
  const kept: Record<number, string> = {}
  for (const row of db
    .query<{ canvas: number; state: string }, [string]>('select canvas, state from container_state where module = ?')
    .all(module)) {
    kept[row.canvas] = row.state
  }
  return kept
}

/**
 * Keep a string for one container: this module on kehikko `canvas`. Kept only
 * when the module is on that kehikko — a module names its own containers and
 * no other — and `false` otherwise. The host does not read it.
 */
export function keepFor(db: Database, canvas: number, module: string, state: string): boolean {
  const placed = db.query<{ one: number }, [number, string]>('select 1 as one from placements where canvas = ? and module = ?').get(canvas, module)
  if (!placed) return false
  db.query(
    `insert into container_state (canvas, module, state) values (?, ?, ?)
     on conflict (canvas, module) do update set state = excluded.state ${changedOnly('container_state', ['state'])}`,
  ).run(
    canvas,
    module,
    state.slice(0, LIMITS.MODULE_STATE),
  )
  return true
}

function tidyName(name: string | undefined): string | null {
  if (typeof name !== 'string') return null
  const trimmed = name.trim().slice(0, NAME_MAX)
  return trimmed || null
}

/**
 * Placements, made safe to write.
 *
 * Every one of these arrived over HTTP from a page, and the page got them from
 * a grid library reacting to a mouse. Neither is malicious and neither is a
 * reason to skip this: the bounds are what stop a stored arrangement from being
 * one no version of this host can lay out, and the id shape is what stops a row
 * keyed by something that is not a module.
 */
function cleaned(placements: PlacementInput[]): Placement[] {
  const seen = new Set<string>()
  const kept: Placement[] = []
  for (const p of placements) {
    if (kept.length >= PLACEMENTS_MAX) break
    if (typeof p?.i !== 'string' || !MODULE_ID.test(p.i)) continue
    const i = p.i
    if (seen.has(i)) continue
    seen.add(i)
    kept.push({
      i,
      x: bounded(p.x, 0, 200),
      y: bounded(p.y, 0, 10_000),
      w: bounded(p.w, 1, 200),
      h: bounded(p.h, 1, 400),
      /* Anything but a literal `true` is off. A flag arriving from a page as a
         string, a number or nothing at all should not switch on a behaviour
         that resizes somebody's container. */
      grow: p.grow === true,
      /* Same rule as `grow`: anything but a literal `true` is off. This one
         decides whether a module stops hearing about the canvas, which is not a
         behaviour to switch on because a string arrived. */
      pinned: p.pinned === true,
      /* Clipped rather than refused, unlike a ref. A clipped ref is a DIFFERENT
         ref filed against work nobody meant; a clipped prompt is the person's
         own text, and they are the one who will notice it ends mid-sentence. */
      prompt: typeof p.prompt === 'string' ? p.prompt.slice(0, LIMITS.PROMPT) : '',
      promptFor:
        typeof p.promptFor === 'string' && MODULE_ID.test(p.promptFor) ? p.promptFor : null,
      /* Same rule again: anything but a literal `true` is off. */
      collapsed: p.collapsed === true,
      /* Same rule again, and never with a fold: a placement saying both is folded. */
      ...(p.tiled === true && p.collapsed !== true ? { tiled: true } : {}),
      /* Bounded exactly like `h`, because it is what `h` is drawn TOWARDS. A
         wish nobody could lay out is harmless to the arrangement — `granted`
         cuts it to the column — but a wish of ten thousand rows is not a
         height a person chose. Absent means the height it has: that is a
         placement from a page, a file or a test from before wishes existed,
         and what it has is what it has been asking for all along. */
      wish: p.wish === null || p.wish === undefined ? bounded(p.h, 1, 400) : bounded(p.wish, 1, 400),
      /* Same rule again: anything but a literal `true` is off. This one is what
         an agent reads to decide which containers it was pointed at, and a flag
         that switched on because the string "false" arrived would aim it at
         something nobody picked. */
      selected: p.selected === true,
      /* Bounded here as well as at the wire, and the bounds are the protocol's
         own. This is the door a page posts through, and a page is a program on
         somebody's machine like any other — the fact that this host ships the
         one that normally posts here is not a reason to trust what arrives. */
      filters: filtersIn(p.filters),
      /* And the interval, bounded to what the protocol says a person may set —
         see `everyIn`. A page is a program on somebody's machine like any
         other, and the fact that this host ships the one that normally posts
         here is not a reason to trust what arrives. */
      refreshEvery: everyIn(p.refreshEvery),
      /* A semver tag or latest. Whether the tag exists and may run here is
         decided where a pin is MADE — `server/modules/pins.ts` — and this only keeps
         a row from holding something that is not a version at all. */
      version: isVersionTag(p.version) ? p.version : null,
      /* One of the protocol's scope words, or the default. Whether the module
         lists it is the page's question (`scopeToKeep`), asked where the
         manifest is; a word it does not list reads as its default anyway. */
      scope: scopeIn(p.scope),
    })
  }
  return kept
}

/** A scope word as a row may hold one: one of `MODULE_SCOPES`, else null (the module's default). */
export function scopeIn(word: unknown): ModuleScope | null {
  return typeof word === 'string' && (MODULE_SCOPES as readonly string[]).includes(word) ? (word as ModuleScope) : null
}

/**
 * How often a container refreshes itself, as far as it can be believed.
 *
 * `null` for everything that is not a usable interval, and `null` is the good
 * state rather than a fallback: it means "only when somebody presses it", which
 * is what every container does until somebody says otherwise.
 *
 * Clamped rather than rejected once it IS a number, on the same reasoning as
 * `bounded` beside it: somebody who typed 5000 minutes meant "rarely", and a
 * day is this protocol's word for that. What must not survive is a value no
 * timer can act on sensibly — a zero, a fraction of a second, a year — because
 * the thing on the other end of it spends a subprocess or somebody's rate limit
 * every time it fires.
 */
function everyIn(value: unknown): number | null {
  if (value === null || value === undefined) return null
  const raw = Number(value)
  /* Tested BEFORE rounding, and the order is the whole of the difference
     between "off" and "as fast as you will let me". Zero and below are off:
     somebody who sent 0 said stop, and clamping that up to a minute would be
     the loudest possible misreading of it. A twelfth of a minute is not off —
     it is a request for something below the floor, and the floor is the
     answer. Rounding first would have turned the second into the first. */
  if (!Number.isFinite(raw) || raw <= 0) return null
  return Math.min(REFRESH_EVERY_MAX, Math.max(REFRESH_EVERY_MIN, Math.round(raw)))
}

function bounded(value: unknown, low: number, high: number): number {
  const n = Math.round(Number(value))
  if (!Number.isFinite(n)) return low
  return Math.min(high, Math.max(low, n))
}
