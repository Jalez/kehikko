import { Database } from 'bun:sqlite'
import { randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import {
  LIMITS,
  epicPartsOf,
  spaceAgrees,
  MODULE_ID,
  REFRESH_EVERY_MAX,
  REFRESH_EVERY_MIN,
  type FilterChoice,
  MODULE_SCOPES,
  type ModuleScope,
} from 'kehikot-module-protocol'
import { STORED_GROUPS } from '../../src/shared/filters.ts'
import { CANVAS_ROWS, COLUMNS, COLUMNS_BEFORE, finer, ROWS_BEFORE, wider } from '../../src/shared/fit.ts'
import { partIdsIn } from '../../src/shared/parts.ts'
import { deepSpace, heldSpaceOf } from '../../src/shared/spaces.ts'
import { heldPlace, placeOfHeld, positional } from '../../src/shared/spaceHeld.ts'
import { spaceTree } from './spaces.ts'
/* The one rule for when a write leaves "All epics", shared with the page. */
import { scopeAfter } from '../../src/shared/subject.ts'
import { frameDbFile } from '../base/machineDirs.ts'
import { changedOnly } from '../base/quietWrites.ts'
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

/** Where the file lives — see `machineDirs.ts`. `KEHIKOT_FRAME_DB` overrides it, which is what makes this testable. */
export function databaseFile(env: Record<string, string | undefined> = process.env): string {
  return frameDbFile(env)
}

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

/**
 * What a project is about: one epic, and the refs picked out of it.
 *
 * ## Per project, and not per kehikko
 *
 * This used to be two fields of every canvas, and the consequence was the bug
 * the person reported: the kehikko dropdown lists every kehikko of the project,
 * each remembered its own epic, and so picking a different LAYOUT quietly
 * picked a different EPIC. The two are independent questions. A kehikko is how
 * the containers are arranged — one for writing, one for review — and the epic
 * is what the person is working on; every kehikko works with every epic.
 * Switching kehikko never changes the epic, and switching epic never changes
 * the kehikko.
 *
 * The selection goes with the epic rather than with the kehikko, because a ref
 * is picked OUT OF an epic: `gh#131` was one of this epic's references, and it
 * means nothing on its own. So the pair is stored together, and changing the
 * epic clears the selection — here, in `setSubject`, where the rule cannot be
 * forgotten by one of the callers.
 *
 * ## Where it lives
 *
 * Two columns on `projects`, as the cache, and a top-level `"epic"` and
 * `"selection"` in the project's `.kehikot/host/view.json`, as the record —
 * the person's own file beside the shared `kehikot.json`, kept out of git,
 * because two people on one project are on two epics; see `server/projects/view.ts`
 * and `server/projects/kehikot.ts`. The selection is one JSON column rather than rows for
 * the reason it always was: it is read whole, written whole, and never queried
 * across.
 *
 * ## And the parts of the epic picked out, between the two
 *
 * An epic may be divided into parts — see `src/shared/parts.ts` — and a person
 * may point the project at one or several of them. That is a third width of
 * the same fact: narrower than the epic, wider than a selection. So it is the
 * third field here, held on the PROJECT for the reason the other two are.
 *
 * It is `parts`, a list of part ids, and EMPTY MEANS THE WHOLE EPIC — which is
 * what every project had before the column existed and what the column
 * defaults to, so nothing has to be migrated and nothing changes for anybody
 * who never picks one.
 *
 * It is not on a kehikko, and it must never be put on one. The paragraph at
 * the top of this essay is the reason: a kehikko that remembered a focus would
 * make the layout dropdown a focus switch, which is the reported bug — "when I
 * switch the kehikko it also switches the epic" — committed again one level
 * down. `Canvas` has no such field and `PORTABLE_CANVAS_FIELDS` in
 * `kehikot.ts` would refuse to compile with one that had not been argued for.
 *
 * And it goes when the epic goes. A part is a part OF an epic, exactly as a
 * ref is picked out of one: carried into another epic the ids would name
 * nothing, or — worse — name a part that happens to share a heading. So
 * `setSubject` clears it on a change of epic, on the same line that clears the
 * selection.
 *
 * Ids are stored as given and not checked against the epic's file here. This
 * module does not read epics, and the file is edited under a running host; an
 * id that names no part simply does not apply — see `pickedIn`.
 */
export interface Subject {
  epic: string | null
  /**
   * `'project'` when the person chose "All epics": the project is about every
   * epic at once, `epic` is null and `parts` empty. ABSENT for one epic or
   * none, which is what every project was before it — so a subject from
   * before reads and compares exactly as it did, and the file is written as
   * it was. Not "no epic": see `context.scope` in the protocol (2.9.0).
   */
  scope?: 'project'
  parts: string[]
  selection: string[]
  /**
   * The space the project is on when `epic` and `parts` cannot say it (protocol 2.89.0): its path of
   * ids, deeper than a part, and `picked`, the children picked out together inside a space deeper than
   * the top. ABSENT whenever epic and parts say it all — a top-level space, one part, several parts —
   * so a subject from before spaces reads and compares exactly as it did. `epic` and `parts` are always
   * filled from it by `epicPartsOf`, and a stored space that no longer agrees with them (an older host
   * moved the project meanwhile) is dropped on the way out. See `spaceOfSubject`.
   */
  space?: { ids: string[]; picked: string[] }
}

/** What a project's subject may be changed to. Absent means unchanged; `null` means cleared. */
export interface SubjectEdit {
  /**
   * `'project'` is "All epics", and clears the epic. `'epic'` leaves it for
   * one epic (the one in `epic`, or none). Naming an epic, or `epic: null`,
   * without a scope is `'epic'` too: picking one epic, or "no epic", is
   * leaving "All epics".
   */
  scope?: 'epic' | 'project'
  epic?: string | null
  /** The part ids picked out. `[]` is the whole epic. */
  parts?: string[]
  selection?: string[]
  /**
   * The space to be on, by its path of ids and the children picked in it (2.89.0). Sets `epic` and
   * `parts` by `epicPartsOf` and wins over them; `null` is no space. An edit that names `epic` or
   * `parts` and no `space` leaves the space to what those say.
   */
  space?: { ids: string[]; picked?: string[] } | null
}

const NAME_MAX = 60
const PLACEMENTS_MAX = 64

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
  db.exec(`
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
  `)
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
  /* The connections switched off on a kehikko (`src/shared/connections.ts`), as JSON; empty is automatic. */
  add(db, 'canvases', 'connections', "text not null default ''")
  /*
   * Which project a kehikko is in, added to databases written before projects
   * existed. Every canvas in one of those has NULL here until `adopt()` files
   * it — see `projects.ts`, and the essay on `project` above for why the text
   * column it replaces was the wrong shape rather than an unfilled one.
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
   * The portable identity — see the essay on `key` above, and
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
  if (moving) {
    for (const { id } of db.query<{ id: number }, []>('select id from projects').all()) epicFromKehikot(db, id)
  }
  return db
}


/**
 * A project's subject taken from what its kehikot used to remember: the epic
 * of the first one, in the dropdown's order, that had one, and the selection
 * picked out of it. Marks the project so the page's first load may prefer the
 * kehikko the person was last on — see `hintSubject`.
 *
 * Run by `open()` for every project when the move happens, and by the server
 * after `adopt()` files kehikot from before projects existed into one — those
 * had no project to give their epic to when `open()` ran. A project that is
 * already about something is left alone: what a person picked outranks what a
 * kehikko remembered.
 */
export function epicFromKehikot(db: Database, project: number): void {
  const now = readSubject(db, project)
  /* "All epics" is a choice, not an absence: nothing remembered overrules it. */
  if (!now || now.epic !== null || now.scope === 'project') return
  const first = db
    .query<{ epic: string; selection: string | null }, [number]>(
      `select epic, selection from canvases
        where project_id = ? and epic is not null and trim(epic) <> ''
        order by rank, id limit 1`,
    )
    .get(project)
  db.query("update projects set epic = ?, parts = '[]', selection = ?, subject_pending = 1 where id = ?").run(
    first ? subject(first.epic) : null,
    JSON.stringify(first ? refsFrom(first.selection) : []),
    project,
  )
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

/**
 * A key no kehikko in this project has.
 *
 * Four random bytes is one collision in four thousand million, which is not why
 * the loop is here — it is here so the property "unique within a project" is
 * something this function promises rather than something it is very likely to
 * deliver. The `is null`-tolerant comparison matters during `open()`, where
 * older rows are being given keys one at a time.
 */
function freshKey(db: Database, project: number | null): string {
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
 * One project's subject, or null when there is no such project.
 *
 * Never "no epic" for a project that is not there: a caller asking about a
 * project id that names nothing has a bug, and an empty subject would hide it.
 */
export function readSubject(db: Database, project: number): Subject | null {
  const row = db
    .query<{ epic: string | null; scope: string | null; parts: string | null; selection: string | null; space: string | null }, [number]>(
      'select epic, scope, parts, selection, space from projects where id = ?',
    )
    .get(project)
  return row ? subjectFrom(row) : null
}

/**
 * One row's subject. "All epics" holds no epic and no parts whatever the
 * columns say — the rule `setSubject` writes by, applied again on the way out
 * to a database somebody may have edited.
 */
function subjectFrom(row: { epic: string | null; scope: string | null; parts: string | null; selection: string | null; space?: string | null }): Subject {
  if (row.scope === 'project') return { epic: null, scope: 'project', parts: [], selection: refsFrom(row.selection) }
  const out: Subject = { epic: subject(row.epic), parts: partsFrom(row.parts), selection: refsFrom(row.selection) }
  const space = storedSpace(row.space)
  /* Kept only while it still says what the columns say: an older host that moved the project left it behind. */
  if (space && (spaceAgrees({ path: space.ids.map((id) => ({ id })), picked: space.picked }, out.epic, out.parts) || saidSame(space.said, out.epic, out.parts))) {
    out.space = { ids: space.ids, picked: space.picked }
  }
  return out
}

/** Whether the epic and parts a space was stored with are the columns still: no older host moved the project since. */
const saidSame = (said: { epic: string | null; parts: string[] } | undefined, epic: string | null, parts: readonly string[]): boolean =>
  !!said && said.epic === epic && [...said.parts].sort().join('+') === [...parts].sort().join('+')

/**
 * A stored space, bounded: ids only, at least three deep or with children picked below the top — or, for a
 * space moved across the top two levels, any depth with the epic and parts it was stored with (`said`).
 */
function storedSpace(raw: string | null | undefined): { ids: string[]; picked: string[]; said?: { epic: string | null; parts: string[] } } | null {
  if (!raw) return null
  try {
    const stored = JSON.parse(raw) as { ids?: unknown; picked?: unknown; said?: { epic?: unknown; parts?: unknown } }
    const ids = partIdsIn(stored.ids)
    const picked = partIdsIn(stored.picked)
    if (!ids.length || ids.length > LIMITS.SPACE_DEPTH) return null
    const said = stored.said && typeof stored.said === 'object' && typeof stored.said.epic === 'string' ? { epic: stored.said.epic, parts: partIdsIn(stored.said.parts) } : undefined
    if (said) return { ids, picked, said }
    return deepSpace(ids, picked) ? { ids, picked } : null
  } catch {
    return null
  }
}

/**
 * The space a subject is on, whatever said it: its stored space, else the one its epic and parts make.
 * Null for no space and for "All spaces". The page's rule, shared (`heldSpaceOf`).
 */
export function spaceOfSubject(subject: Pick<Subject, 'epic' | 'scope' | 'parts' | 'space'>): { ids: string[]; picked: string[] } | null {
  return heldSpaceOf(subject)
}

/** Every project's subject, by project id. For the page, which holds them all. */
export function listSubjects(db: Database): ({ project: number } & Subject)[] {
  return db
    .query<{ id: number; epic: string | null; scope: string | null; parts: string | null; selection: string | null; space: string | null }, []>(
      'select id, epic, scope, parts, selection, space from projects order by rank, id',
    )
    .all()
    .map((row) => ({ project: row.id, ...subjectFrom(row) }))
}

/**
 * Change what a project is about, and answer with what it is now about.
 *
 * The one rule is here rather than at each caller: a different epic clears the
 * selection unless the same edit says what the selection is to be. A ref was
 * picked out of one epic's references, and carried into another it would point
 * every module at something that is not in front of them. The same epic again
 * is not a change, and keeps what was picked.
 *
 * The parts picked out of the epic follow the same rule on the same line, for
 * the same reason: a part is a part of ONE epic. A different epic starts on
 * the whole of itself, unless the same edit names parts of it.
 *
 * Any explicit write also settles the one-time move from per-kehikko epics —
 * see `hintSubject` — because a person who has picked an epic has said which
 * one they meant, and nothing remembered from before may overrule that.
 */
export function setSubject(db: Database, project: number, edit: SubjectEdit): Subject | null {
  const before = readSubject(db, project)
  if (!before) return null
  /* A space says the epic and the parts (`epicPartsOf`), and is kept itself only when they cannot say it. */
  let keepSpace: { ids: string[]; picked: string[]; said?: { epic: string | null; parts: string[] } } | null = null
  if (edit.space !== undefined) {
    const ids = edit.space ? partIdsIn(edit.space.ids).slice(0, LIMITS.SPACE_DEPTH) : []
    const picked = edit.space ? partIdsIn(edit.space.picked ?? []) : []
    /* What the space holds, by the project's tree: a space moved across the top two levels keeps the epic and part it held. */
    const tree = ids.length ? treeOf(db, project) : []
    const said = tree.length ? heldPlace(tree, ids, picked) : epicPartsOf({ path: ids.map((id) => ({ id })), picked })
    edit = { ...edit, scope: edit.scope ?? 'epic', epic: said.epic, parts: said.parts }
    if (ids.length && tree.length && !positional(tree, ids, picked)) keepSpace = { ids, picked, said }
    else if (ids.length && deepSpace(ids, picked)) keepSpace = { ids, picked }
  } else if (edit.epic === undefined && edit.parts === undefined && edit.scope === undefined && before.space) {
    const stored = storedSpace(db.query<{ space: string | null }, [number]>('select space from projects where id = ?').get(project)?.space)
    keepSpace = stored ?? before.space
  }
  const scope = scopeAfter(before, edit)
  /* "All epics" holds no one epic. */
  const epic = scope === 'project' ? null : edit.epic !== undefined ? subject(edit.epic) : before.epic
  const moved = epic !== before.epic || scope !== (before.scope ?? 'epic')
  const selection = edit.selection !== undefined ? refsIn(edit.selection) : moved ? [] : before.selection
  /* No epic has no parts, whatever the edit says: there is nothing for an id
     to be a part of. "All epics" is no ONE epic, and has none either. */
  const parts = epic === null ? [] : edit.parts !== undefined ? partIdsIn(edit.parts) : moved ? [] : before.parts
  let space = scope !== 'project' && keepSpace && (keepSpace.said ? keepSpace.said.epic === epic : keepSpace.ids[0] === epic) ? keepSpace : null
  /* Epic and parts named without a space (a pin, an older module, an older place): the space holding them, by the tree — where a moved one is now. */
  if (!space && edit.space === undefined && scope !== 'project' && epic !== null && (edit.epic !== undefined || edit.parts !== undefined)) {
    const tree = treeOf(db, project)
    const held = tree.length ? placeOfHeld(tree, epic, parts) : null
    if (held && !positional(tree, held.ids, held.picked)) space = { ids: held.ids, picked: held.picked, said: { epic, parts } }
  }
  db.query('update projects set epic = ?, scope = ?, parts = ?, selection = ?, space = ?, subject_pending = 0 where id = ?').run(
    epic,
    scope,
    JSON.stringify(parts),
    JSON.stringify(selection),
    space ? JSON.stringify(space) : null,
    project,
  )
  if (scope === 'project') return { epic, scope, parts, selection }
  return space ? { epic, parts, selection, space: { ids: space.ids, picked: space.picked } } : { epic, parts, selection }
}

/** A project's tree of spaces, by its id: `[]` when it has none or no folder. */
function treeOf(db: Database, project: number): ReturnType<typeof spaceTree> {
  const path = db.query<{ path: string | null }, [number]>('select path from projects where id = ?').get(project)?.path
  return path ? spaceTree(path) : []
}

/**
 * The one-time move from "every kehikko has its own epic" to "the project has
 * one", finished with the one fact only a page knows.
 *
 * `open()` gives each project the epic of its FIRST kehikko that had one, in
 * the dropdown's order, because that is all the server can know. The better
 * answer is the epic of the kehikko the person was last ON in that project —
 * the one they would have seen had they reloaded before this change — and that
 * is remembered per browser, in `localStorage`, never on the server (see
 * `readOpen` in `src/host/canvasesClient.ts`). So the page says which kehikko it
 * remembers on its first read of the canvases, and this applies it, once.
 *
 * Once for the whole machine, not once per project: the hint names one kehikko
 * in one project, and for every other project "last on" is not knowable, so
 * the first-kehikko answer `open()` gave stands. Clearing every project's mark
 * at once is what stops a later load — in another project, or another browser
 * — from changing an epic the person has already been looking at, which would
 * be the very bug this replaces, committed one last time by the migration.
 *
 * A hinted kehikko whose old epic was null changes nothing: "last on a kehikko
 * with no epic" is weaker evidence than "some kehikko here had one".
 *
 * Answers the project whose subject changed, so the caller can write its file.
 */
export function hintSubject(db: Database, canvas: number): number | null {
  const pending = db.query<{ n: number }, []>('select count(*) as n from projects where subject_pending = 1').get()
  if (!pending?.n) return null
  const row = db
    .query<{ project: number | null; epic: string | null; selection: string | null; pending: number | null }, [number]>(
      `select c.project_id as project, c.epic, c.selection, p.subject_pending as pending
         from canvases c left join projects p on p.id = c.project_id where c.id = ?`,
    )
    .get(canvas)
  db.run('update projects set subject_pending = 0')
  if (!row || row.project === null || row.pending !== 1 || subject(row.epic) === null) return null
  /* The epic moves, so what was picked out of the old one goes — `setSubject`'s
     rule, restated because this write does not go through it. */
  db.query("update projects set epic = ?, scope = 'epic', parts = '[]', selection = ? where id = ?").run(
    subject(row.epic),
    JSON.stringify(refsFrom(row.selection)),
    row.project,
  )
  return row.project
}

/**
 * A selection read back out of its column.
 *
 * Anything that is not a list of plausible refs is no selection at all. The
 * column is JSON this host wrote, so in practice it parses — but a database on
 * somebody's own disk can be edited, restored from an older version, or
 * corrupted, and a selection that failed to read must not take the canvas down
 * with it. Nothing selected is a state the whole design already handles.
 */
function refsFrom(raw: string | null): string[] {
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? refsIn(parsed) : []
  } catch {
    return []
  }
}

/**
 * The picked parts, read back out of their column. `refsFrom`'s shape and
 * `refsFrom`'s reason: a column that will not read is no focus, which is the
 * whole epic — the one direction a broken value may fail in.
 */
function partsFrom(raw: string | null): string[] {
  if (!raw) return []
  try {
    return partIdsIn(JSON.parse(raw))
  } catch {
    return []
  }
}

/**
 * A container's filter choice, read back out of its column.
 *
 * The same shape of function as `refsFrom` above and for the same reason: the
 * column is JSON this host wrote, so in practice it parses, and a database on
 * somebody's own disk can still be hand-edited, restored from an older version,
 * or corrupted. Nothing chosen is a state the whole design already handles —
 * every group falls back to whatever the module says its resting option is — so
 * a column that will not read costs a person their filter and never a canvas.
 */
function filtersFrom(raw: string | null): FilterChoice {
  if (!raw) return {}
  try {
    const parsed: unknown = JSON.parse(raw)
    return filtersIn(parsed)
  } catch {
    return {}
  }
}

/**
 * A filter choice, bounded before it is written.
 *
 * Every string here was invented by a framed module and passed through a page,
 * and the host has never known what any of it means. `LIMITS.FILTER_ID` and
 * `LIMITS.FILTER_GROUPS` are the protocol's own numbers, applied here as well
 * as at the wire because this is also what a hand-edited column goes through on
 * the way back out.
 *
 * ## Which bound holds which half
 *
 * A key is a group id and always a `FILTER_ID`. A string VALUE is held to
 * `FILTER_TEXT`, because this function cannot tell a text group's query from a
 * choice group's option id — the offer that would say which is the page's, not
 * this table's — and the wider bound is the only one that does not throw away
 * what somebody typed. It used to be `FILTER_ID` here too, and a search longer
 * than sixty-four characters worked on screen and was gone after a reload. An
 * over-long option id that gets through is dropped by the page reconciling it
 * against the live offer, which is where that was always decided.
 *
 * A LIST value is a `toggles` group's set, and every item in it is an option id,
 * so each is held to `FILTER_ID`. A list with a bad item is dropped whole rather
 * than trimmed: a set with one id quietly taken out is a set nobody chose. An
 * empty list is the group at rest, and rest is stored as nothing.
 *
 * `Object.hasOwn` rather than `in`, and the three reserved names refused
 * outright: a record is a plain object, and `__proto__` as a key does not store
 * anything — it re-parents the object. The protocol refuses these ids at the
 * wire; this is the second half of the same defence, at the other door, because
 * a value in this column did not necessarily come through that one.
 */
export function filtersIn(value: unknown): FilterChoice {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
  const kept: FilterChoice = {}
  let count = 0
  for (const group of Object.keys(value as Record<string, unknown>)) {
    /* More than the wire's four: the room is for groups not on offer now. */
    if (count >= STORED_GROUPS) break
    if (RESERVED_FILTER_IDS.has(group)) continue
    if (!group || group.length > LIMITS.FILTER_ID) continue
    const chosen = (value as Record<string, unknown>)[group]
    if (typeof chosen === 'string') {
      if (!chosen || chosen.length > LIMITS.FILTER_TEXT) continue
      kept[group] = chosen
    } else if (Array.isArray(chosen)) {
      const ids = togglesIn(chosen)
      if (!ids) continue
      kept[group] = ids
    } else {
      continue
    }
    count += 1
  }
  return kept
}

const RESERVED_FILTER_IDS = new Set(['__proto__', 'constructor', 'prototype'])

/** A toggles set as stored, or null when it is empty or any item is not an option id. */
function togglesIn(list: readonly unknown[]): string[] | null {
  if (!list.length || list.length > LIMITS.FILTER_OPTIONS) return null
  const seen = new Set<string>()
  for (const id of list) {
    if (typeof id !== 'string' || !id || id.length > LIMITS.FILTER_ID) return null
    if (RESERVED_FILTER_IDS.has(id) || seen.has(id)) return null
    seen.add(id)
  }
  return [...seen]
}

/**
 * Refs, bounded before they are written.
 *
 * These arrived from a framed module. `LIMITS.REF` and `LIMITS.REFS` are the
 * protocol's own numbers and they are applied here as well as at the wire,
 * because this function is also what a hand-edited column goes through on the
 * way back out.
 */
function refsIn(values: readonly unknown[]): string[] {
  const kept: string[] = []
  const seen = new Set<string>()
  for (const value of values) {
    if (kept.length >= LIMITS.REFS) break
    if (typeof value !== 'string') continue
    const ref = value.trim()
    /* A duplicate is not a second selection of the same thing; it is the same
       one, and letting it through would make "how many are selected" a number
       that disagrees with what is on screen. */
    if (!ref || ref.length > LIMITS.REF || seen.has(ref)) continue
    seen.add(ref)
    kept.push(ref)
  }
  return kept
}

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

/** An epic slug as it arrives, trimmed and bounded. */
function subject(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim().slice(0, 80)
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

/**
 * A space moved (`spaceChanged`), followed by the subject of every project at that folder: a project
 * standing in the moved space, or in one under it, stands in it where it is now — the same space, never
 * another — and keeps what is picked. Answers the projects whose subject was rewritten.
 */
export function followSubjects(db: Database, root: string, change: { moved: { from: readonly string[]; to: readonly string[] } } | { removed: readonly string[] }): number[] {
  if (!('moved' in change)) return []
  const rows = db.query<{ id: number }, [string]>('select id from projects where path = ?').all(root)
  const out: number[] = []
  for (const { id } of rows) {
    const subject = readSubject(db, id)
    const here = subject ? heldSpaceOf(subject) : null
    const { from, to } = change.moved
    if (!subject || !here || here.ids.length < from.length || !from.every((one, at) => here.ids[at] === one)) continue
    setSubject(db, id, { space: { ids: [...to, ...here.ids.slice(from.length)], picked: here.picked }, selection: subject.selection })
    out.push(id)
  }
  return out
}
