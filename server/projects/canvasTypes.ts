import { type FilterChoice, type ModuleScope } from 'kehikot-module-protocol'
import type { ConnectionsSetting } from '../../src/shared/connections.ts'
import type { FoldRows } from '../../src/shared/rows.ts'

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
