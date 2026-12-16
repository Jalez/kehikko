import { settingIn } from './connections.ts'
import { z } from 'zod'
import { LIMITS, MODULE_ID, MODULE_SCOPES, type ModuleScope } from 'kehikot-module-protocol'

import { arranged, dragged, granted, tops, type RowsAt } from './columns.ts'
import { CANVAS_ROWS, COLUMNS } from './fit.ts'
import { scopeKeeps } from './scope.ts'

/**
 * The page's side of the canvases.
 *
 * Four calls and a rule about when to make them. The shapes are declared here
 * rather than imported from `server/projects/canvases.ts` for the reason given in
 * `registry.ts`: the page and the server are two programs that share a
 * repository, what crosses between them is JSON, and typing that JSON as the
 * server's own interface lets a change on one side become a wrong belief on the
 * other with nothing failing in between.
 */

export const placementSchema = z.object({
  i: z.string().regex(MODULE_ID),
  x: z.number().int().min(0).max(200),
  y: z.number().int().min(0).max(10_000),
  w: z.number().int().min(1).max(200),
  h: z.number().int().min(1).max(400),
  /**
   * Whether this container follows the height its module asks for.
   *
   * Defaulted rather than required, so a canvas stored before this existed
   * still reads. A missing flag is off, which is what those containers were doing
   * anyway.
   */
  grow: z.boolean().default(false),
  /**
   * Whether this container is pinned, and stops hearing about the canvas.
   *
   * Defaulted, so an arrangement stored before pinning existed reads as not
   * pinned — which is what those containers have been doing all along.
   */
  pinned: z.boolean().default(false),
  /** What this container says to another module, and which one it says it to. */
  prompt: z.string().default(''),
  promptFor: z.string().nullable().default(null),
  /**
   * Whether this container is folded down to its header.
   *
   * Defaulted, so an arrangement stored before folding existed reads as open —
   * which is what every container in it has been all along.
   */
  collapsed: z.boolean().default(false),
  /**
   * How far a fold goes, as the page draws it: Settings › Appearance's, the
   * same for every container (`shared/appearance.ts`), stamped on by the page so
   * the heights it works out agree with what is drawn. Never stored; the
   * server drops it. A per-container `showRows` stored by an older host is
   * ignored the same way.
   */
  foldRows: z.union([z.literal(1), z.literal(2)]).optional(),
  /**
   * Whether this container is drawn as a tile: a small square with its module's icon, name and
   * footer readout (`shared/columns.ts`, `TILE_COLUMNS`). A state like `collapsed`, personal like it,
   * and never at the same time as it; `w` and `wish` keep the size it is restored to. Optional, so
   * an older server's answer reads as no tile.
   */
  tiled: z.boolean().optional(),
  /**
   * The height its owner last asked for, in rows.
   *
   * Not `h`. `h` is what is drawn, and this is what was chosen — by a hand on
   * the corner or by the module when `grow` is on — and the two part company
   * whenever a column is over-subscribed. The rule that turns wishes into
   * heights is `granted` in `columns.ts`; the essays on it and on
   * `Placement.wish` in `server/projects/canvases.ts` say why there are two numbers.
   *
   * Required rather than defaulted, unlike its neighbours: the server fills it
   * for every row, migrated or new, so a canvas without one is not an older
   * canvas but a wrong one.
   */
  wish: z.number().int().min(1).max(400),
  /**
   * Whether this container is picked out as a target on this kehikko.
   *
   * Defaulted, so an arrangement stored before selection existed reads as not
   * selected — which is what every container in it has been all along.
   *
   * A third axis, and deliberately not either of the two beside it: `selection`
   * on the canvas is REFS somebody picked out of a tracker, a passage is a
   * place inside a document, and this is which of the containers arranged here
   * are the ones being aimed at. See the essay on `selected` in
   * `server/projects/canvases.ts` for why it is a field on the placement rather than a
   * second list on the canvas.
   */
  selected: z.boolean().default(false),
  /**
   * Which of the filters this container's module offers are chosen for it.
   *
   * Group id to option id, in the module's own words, and the host knows what
   * none of them mean — see `src/shared/filters.ts`, which is the whole of what
   * this host does with them.
   *
   * ## A fourth axis, and it is per CONTAINER for a reason with a bug behind it
   *
   * The other place this could have lived is `module_state`, which is keyed by
   * module and by nothing else. That is right for what it holds — a module's
   * page is loaded once and shown wherever it is asked for, so one module is
   * one document — and wrong for this, because a filter is not a fact about the
   * document. It is a fact about how one container is being looked at, and two
   * containers showing the same module on two kehikot are two ways of looking.
   *
   * The failure is not hypothetical. One module in this workspace keeps its
   * filter in `localStorage`, which is per BROWSER, so every container of it on
   * every canvas already shares one choice and overwrites the others. Storing
   * it here is what stops this facility inheriting that.
   *
   * Defaulted, so an arrangement stored before filters existed reads as nothing
   * chosen — which is what every container in it has been all along, and which
   * means every group falls back to whatever its module says its resting option
   * is.
   */
  filters: z.record(z.string(), z.union([z.string(), z.array(z.string())])).default({}),
  /**
   * How often this container refreshes itself, in minutes, or `null`.
   *
   * A fifth axis, and the filter choice's sibling in every way that matters: a
   * person's setting about ONE container, which has to survive quitting the
   * app, which the module cannot hold because it is not always running, and
   * which cannot go in `module_state` because that is keyed by module and every
   * container of one module would then share it.
   *
   * The module is told what it can be narrowed by and is never told this. A
   * module that knew the interval would be tempted to run a second timer beside
   * the host's, and only the host knows the things that should stop a tick —
   * that the container is folded, or pinned, or on a kehikko nobody has open.
   *
   * Defaulted to `null`, so an arrangement stored before this existed reads as
   * "only when somebody presses it", which is what every container in it has
   * been all along. The server bounds the number; see `everyIn` there and
   * `REFRESH_EVERY_MIN`/`MAX` in the protocol.
   */
  refreshEvery: z.number().int().nullable().default(null),
  /**
   * Which version of its module this container runs — a semver tag such as
   * `v1.2.0` — or `null` for latest, the module's own checkout. Per container;
   * see `version` on `Placement` in `server/projects/canvases.ts`. Defaulted, so an
   * arrangement stored before versions existed runs latest, as it always did.
   */
  version: z.string().nullable().default(null),
  /**
   * The scope the person picked for this container (protocol 2.29.0), or `null`
   * for its module's default. Kept only when it is not the default
   * (`scopeToKeep` in `shared/scope.ts`); see `scope` on `Placement` in
   * `server/projects/canvases.ts`. Any string reads here, and one the module does not
   * list reads as its default where it is used (`scopeOfContainer`).
   */
  scope: z.enum(MODULE_SCOPES).nullable().catch(null).default(null),
})

/**
 * What one module is being told, composed from every container aiming at it.
 *
 * The host does the composing rather than handing a module a list of fragments
 * — see the essay on `prompt` in the protocol's `wire.ts`. Ordering is the
 * arrangement's own: top to bottom, then left to right, which is the order a
 * person reads their canvas in and therefore the order they will expect their
 * instructions to have been assembled in. Anything else would be a rule they
 * cannot see.
 *
 * Each fragment is labelled with the container it came from. A person reading the
 * whole of what a module was told needs to know which container said what, or a
 * contradiction between two of them is unattributable.
 */
export function promptFor(
  placements: readonly Placement[],
  module: string,
  /**
   * What each module on this canvas says its presence implies.
   *
   * Keyed by module id. Supplied by the caller rather than read here, because
   * it comes from manifests — which the server sweeps and this file has never
   * touched. Absent for a module that is registered but not answering, which is
   * correct: a program that is not running implies nothing.
   */
  guidance: ReadonlyMap<string, string> = new Map(),
): string | null {
  const here = [...placements].sort((a, b) => a.y - b.y || a.x - b.x)

  /*
   * Standing notes first, written instructions after, and the order is the
   * argument. Guidance is context — what is on this canvas and what that means
   * — and instructions are orders about a particular piece of work. An agent
   * that read the orders first would be deciding what to do before it knew what
   * it had to hand.
   *
   * A module's own guidance is left out of its own prompt. It already knows
   * what it is; repeating it back would be the host explaining a module to
   * itself, and it would cost a paragraph in the one place that is bounded.
   */
  const notes = here
    .filter((p) => p.i !== module && (guidance.get(p.i) ?? '').trim())
    .map((p) => ({ id: p.i, text: `## ${p.i} is on this kehikko\n\n${guidance.get(p.i)!.trim()}` }))

  const aimed = here
    .filter((p) => p.promptFor === module && p.prompt.trim())
    .map((p) => `## from ${p.i}\n\n${p.prompt.trim()}`)

  /*
   * Bounded by `LIMITS.PROMPT`, which every page's schema holds the context to. A prompt over it
   * is a greeting a page cannot read: one built before protocol 2.93.0 drops it unread and goes
   * quiet. Each module's note is up to `LIMITS.GUIDANCE`, so nine or ten modules on one kehikko
   * were enough. What the person wrote for this module comes first; the notes of the other
   * modules fill what is left, in reading order, and the ones that do not fit are named.
   */
  const join = (parts: readonly string[]) => parts.join('\n\n')
  const fits = (parts: readonly string[]) => join(parts).length <= LIMITS.PROMPT
  const kept: string[] = []
  const left: string[] = []
  for (const note of notes) {
    if (fits([...kept, note.text, ...aimed])) kept.push(note.text)
    else left.push(note.id)
  }
  if (left.length) {
    const named = `## Also on this kehikko\n\n${left.join(', ')}: their notes did not fit in what a module can be told.`
    if (fits([...kept, named, ...aimed])) kept.push(named)
  }
  const all = [...kept, ...aimed]
  return all.length ? join(all).slice(0, LIMITS.PROMPT) : null
}
export type Placement = z.infer<typeof placementSchema>

/** A rectangle as the grid reports one: react-grid-layout's `Layout`, the part of it read here. */
export interface GridItem {
  i: string
  x: number
  y: number
  w: number
  h: number
}

/**
 * The placements after the grid reported an arrangement (`onLayoutChange` in
 * `App.tsx`): its rectangles, and everything of ours it has never heard of
 * carried across from what is stored.
 *
 * `next` is react-grid-layout's idea of the arrangement, and it reports one
 * after every change of `layouts` — a drag, a resize, and also a fold, whose
 * height changed. So a field not copied here is lost on the next fold or
 * drag, which is how a container folded to two rows used to be written back
 * as one: `foldRows` was not carried, and the redrawn height was one row.
 *
 * `held` is the container a hand has just let go of the corner of, and
 * `given` the rows a top edge traded with the containers on top of it; see
 * `onLayoutChange`.
 */
export function fromGrid(
  was: readonly Placement[],
  next: readonly GridItem[],
  held: string | null,
  given: ReadonlyMap<string, number>,
  /** Whether the host draws this container's footer, so a corner pulled to two rows is a two-row fold (`dragged`). */
  twoRows: (id: string) => boolean = () => false,
  /** The row height drawn, so a corner pulled to a fold's drawn height is a fold (`foldedRowsAt`). */
  at?: RowsAt,
): Placement[] {
  return next.map((item) => {
    const before = was.find((p) => p.i === item.i)
    /*
     * What the hand said, if this is the container it was on: a drag to
     * the folded height is a fold, a drag out of it is an unfold, and any
     * other drag is a new wish. `dragged` in `shared/columns.ts` has the
     * argument; a container that was not the one being resized has said
     * nothing, and keeps what it had.
     */
    const said =
      before && held === item.i && before.tiled !== true
        ? dragged(before, item.h, twoRows(item.i), at)
        : { wish: before?.wish ?? item.h, collapsed: before?.collapsed ?? false }
    const foldRows = before?.foldRows
    /* A tile is drawn narrower than it is: the grid reports the tile's width, and the width its
       owner chose is what it is restored to, so that is the one kept (`drawnWidth`). */
    const tiled = before?.tiled === true
    return {
      i: item.i,
      x: item.x,
      y: item.y,
      w: tiled && before ? before.w : item.w,
      h: item.h,
      grow: before?.grow ?? false,
      pinned: before?.pinned ?? false,
      prompt: before?.prompt ?? '',
      promptFor: before?.promptFor ?? null,
      collapsed: said.collapsed,
      /* How far a fold goes is Appearance's, stamped by the page: carried, never decided by a drag. */
      ...(foldRows === 2 ? { foldRows } : {}),
      ...(before?.tiled ? { tiled: true } : {}),
      wish: given.get(item.i) ?? said.wish,
      selected: before?.selected ?? false,
      /* A drag is not a change of mind about what a container is showing, nor
         about how often it reads, which version runs, or what it shows. */
      filters: before?.filters ?? {},
      refreshEvery: before?.refreshEvery ?? null,
      version: before?.version ?? null,
      scope: before?.scope ?? null,
    }
  })
}

export const canvasSchema = z.object({
  id: z.number().int(),
  /**
   * The kehikko's stable key, from the project's own `kehikot.json` — see
   * `Canvas.key` in `server/projects/canvases.ts`. Read here so the page can hand it to
   * modules (`kehikkoOnWire` in `host/context.ts`), which file what they keep
   * under it. Optional, so an older server still answers.
   */
  key: z.string().optional(),
  name: z.string(),
  /* No epic and no selection: those are the project's, not the kehikko's.
     See `shared/subject.ts`. An older server still sends them, and zod drops
     what is not named here, so they cannot leak back in from one. */
  /**
   * Which project this kehikko is in, as a project id.
   *
   * It used to be a project's NAME, typed onto the canvas, and it was null on
   * every canvas that ever existed — see the essay on `project` in
   * `server/projects/canvases.ts` for why that was the relationship the wrong way round.
   * A project is the container; this is the key into it.
   */
  project: z.number().int().nullable(),
  placements: z.array(placementSchema).max(64),
  /**
   * The connections between its modules the person switched off or chose a provider for
   * (`shared/connections.ts`). Read through `settingIn`, so an older server — which sends none —
   * and a setting that will not read are both automatic.
   */
  connections: z.unknown().optional().transform((value) => settingIn(value)),
})
export type Canvas = z.infer<typeof canvasSchema>

/** The kehikot of one project, in the order they were made. What the header lists. */
export function inProject(canvases: readonly Canvas[], project: number | null): Canvas[] {
  if (project === null) return []
  return canvases.filter((canvas) => canvas.project === project)
}

/**
 * The grid is twenty-four columns wide (`COLUMNS`, in `fit.ts` beside the
 * rows), and a new container takes half of it, twelve (the six of twelve it
 * always took), and twenty of the fifty-six rows (the ten of twenty-eight).
 */
export { COLUMNS }
export const NEW_W = 12
export const NEW_H = 20
/**
 * The least a container is shaped down to when only a smaller gap exists: eight
 * columns by twelve rows (four of the old twelve columns, six of the old
 * twenty-eight rows). A third of the canvas is the narrowest at which a module's
 * header (title, version and its menus) and a line of content still sit side by
 * side; twelve rows is twice `SQUEEZED_ROWS`, the least a neighbour may be
 * pushed to, so a shaped container is a header and a readable body and never
 * one that looks as if it had been squeezed. The repo has no per-module
 * minimum size (the grid's only `minW` is `MIN_W`, the old single column, and
 * it has no `minH`); this is the host's own floor for a placement it chooses,
 * and a person can still resize.
 */
export const GAP_MIN_W = 8
export const GAP_MIN_H = 12

/**
 * Where a module goes when it is put on the canvas: the first free space that
 * fits, in reading order.
 *
 * The canvas is scanned left to right, top to bottom, over the grid as it is
 * DRAWN (`arranged`: wishes granted, vertical compaction applied), and the
 * container takes the first free rectangle that holds the usual twelve columns
 * by twenty rows. Failing that, the first gap in reading order that holds at least
 * `GAP_MIN_W` by `GAP_MIN_H` is taken at that gap's size, capped at the usual
 * one; a full-size gap anywhere is preferred to a shaped one. Failing that, the
 * old rule: beside the last container on the bottom row if it has room, else on
 * a new row below.
 *
 * Why it is a scan and not a search for the best fit. The only property that
 * matters is that you press add and already know where to look, and the first
 * hole you would see reading the canvas is that place. Something that hunted
 * for the tightest or largest gap would be right more often and
 * unpredictable every time. A gap the grid's vertical compaction would close
 * (a stored top edge that is lower than the drawn one) is not a gap: the scan
 * runs on the compacted layout, and the result is checked against it, so the
 * new container is where it was put after the grid has settled. The existing
 * containers are returned as they were.
 */
export function place(placements: readonly Placement[], id: string): Placement[] {
  if (placements.some((p) => p.i === id)) return [...placements]

  const drawn = arranged(placements)
  const spot = firstGap(drawn)
  const holds = (at: Spot) => {
    const trial = [...placements, fresh(id, at)]
    const heights = granted(trial)
    const before = granted(placements)
    const above = tops(trial)
    const was = tops(placements)
    return (
      above.get(id) === at.y &&
      heights.get(id) === at.h &&
      placements.every((p) => heights.get(p.i) === before.get(p.i) && above.get(p.i) === was.get(p.i))
    )
  }
  const at = spot && holds(spot) ? spot : beside(drawn)
  return [...placements, fresh(id, at)]
}

interface Spot {
  x: number
  y: number
  w: number
  h: number
}

/** The old rule: beside the last container on the bottom row if it has room, else a new row. */
function beside(drawn: readonly Placement[]): Spot {
  const bottom = drawn.reduce((low, p) => Math.max(low, p.y), 0)
  const onBottomRow = drawn.filter((p) => p.y === bottom)
  const usedToTheRight = onBottomRow.reduce((edge, p) => Math.max(edge, p.x + p.w), 0)
  const next = drawn.length > 0 && usedToTheRight + NEW_W <= COLUMNS
  return {
    x: next ? usedToTheRight : 0,
    y: next ? bottom : drawn.reduce((low, p) => Math.max(low, p.y + p.h), 0),
    w: NEW_W,
    h: NEW_H,
  }
}

/** The first free rectangle in reading order: a full-size one if any, else the first that is at least the least. */
function firstGap(drawn: readonly Placement[]): Spot | null {
  const taken = Array.from({ length: CANVAS_ROWS }, () => new Array<boolean>(COLUMNS).fill(false))
  for (const p of drawn) {
    for (let y = Math.max(0, p.y); y < Math.min(CANVAS_ROWS, p.y + p.h); y += 1) {
      for (let x = Math.max(0, p.x); x < Math.min(COLUMNS, p.x + p.w); x += 1) taken[y]![x] = true
    }
  }
  /* How far down from (x, y) the column is free, to the bottom of the canvas. */
  const down = (x: number, y: number) => {
    let n = 0
    while (y + n < CANVAS_ROWS && !taken[y + n]![x]) n += 1
    return n
  }
  for (let y = 0; y + NEW_H <= CANVAS_ROWS; y += 1) {
    for (let x = 0; x + NEW_W <= COLUMNS; x += 1) {
      let fits = true
      for (let c = x; c < x + NEW_W && fits; c += 1) fits = down(c, y) >= NEW_H
      if (fits) return { x, y, w: NEW_W, h: NEW_H }
    }
  }

  for (let y = 0; y + GAP_MIN_H <= CANVAS_ROWS; y += 1) {
    for (let x = 0; x + GAP_MIN_W <= COLUMNS; x += 1) {
      if (taken[y]![x]) continue
      let best: Spot | null = null
      let height = NEW_H
      for (let w = 1; w <= NEW_W && x + w <= COLUMNS; w += 1) {
        height = Math.min(height, down(x + w - 1, y))
        if (height === 0) break
        if (w >= GAP_MIN_W && height >= GAP_MIN_H && (!best || w * height >= best.w * best.h)) {
          best = { x, y, w, h: height }
        }
      }
      if (best) return best
    }
  }
  return null
}

function fresh(id: string, at: Spot): Placement {
  const { x, y, w, h } = at
  /* Off. A new container is the size this host chose and stays there until somebody
     says otherwise — either by dragging its corner or by turning this on. */
  return {
    i: id,
    x,
    y,
    w,
    h,
    grow: false,
    pinned: false,
    prompt: '',
    promptFor: null,
    collapsed: false,
    /* The height it was given, which is the height it asks for until a hand
       or its module says otherwise. */
    wish: h,
    /* Off. A container arriving on the canvas has not been picked out by
       anybody, and a host that selected what it just added would be aiming an
       agent at a container the person has not even looked at yet. */
    selected: false,
    /* Nothing chosen. Every group falls back to whatever its module says its
       resting option is, which is what a container nobody has pressed this
       on should be showing. */
    filters: {},
    /* Not on a clock. A container that arrived refreshing itself every five
       minutes would be spending somebody's rate limit on a decision they
       never made. */
    refreshEvery: null,
    /* Latest. A new container runs the module's own checkout until somebody
       picks a version in its header. */
    version: null,
    /* Its module's default scope, until somebody picks another in its settings. */
    scope: null,
  }
}

/** Take one off. */
export function unplace(placements: readonly Placement[], id: string): Placement[] {
  return placements.filter((p) => p.i !== id)
}

/*
 * There used to be a `reconcile()` here that took every container for an
 * unregistered module off the arrangement. It is gone on purpose and must not
 * come back: the arrangement now lives in the project's own folder and travels
 * with it — see `server/projects/kehikot.ts` — so a page on one computer filtering by
 * what THAT computer has registered, and writing the result, would delete the
 * other computer's containers through the shared file. What is drawn for such
 * a container is `canvas/Missing.tsx`.
 */

/**
 * How many kehikot left are kept loaded, beside the open one. Two: the one
 * just left, which is where people go back to, and the one before it, for the
 * person working across a pair with a third open now and then.
 */
export const KEPT_KEHIKOT = 2

/**
 * The kehikot whose pages are kept, most recent first: the open one, then the
 * ones left, at most `kept` of them, each once. `recent` is what this said
 * last; the open kehikko moves to its front.
 */
export function recentlyOpen(recent: readonly number[], open: number | null, kept = KEPT_KEHIKOT): number[] {
  const rest = recent.filter((id) => id !== open)
  return (open === null ? rest : [open, ...rest]).slice(0, kept + 1)
}

/**
 * The modules whose pages may stay loaded: every module on a kehikko in
 * `recent`, and every module a container's scope keeps (`scopeKeeps` in
 * `shared/scope.ts`) — at This computer on any kehikko of any project, at
 * Project on any kehikko of the open kehikko's project — without counting
 * against `KEPT_KEHIKOT`. `scopeOf` is the scope in use for one container, or
 * null when its module has not been read. A page outside all of it is let go
 * — see `Frames.tsx`.
 */
export function framesKept(
  canvases: readonly Canvas[],
  recent: readonly number[],
  scopeOf: (placement: Placement) => ModuleScope | null = () => null,
): Set<string> {
  const ids = new Set<string>()
  const keep = new Set(recent)
  const open = canvases.find((canvas) => canvas.id === recent[0])?.project ?? null
  const projects = new Set<number>(open === null ? [] : [open])
  for (const canvas of canvases) {
    for (const p of canvas.placements) {
      if (keep.has(canvas.id) || scopeKeeps(scopeOf(p), canvas.project, projects)) ids.add(p.i)
    }
  }
  return ids
}

/**
 * Every module placed on any canvas.
 *
 * The canvas layer loads a module's page ONCE and shows it on whichever canvas
 * asked for it, so it needs the union rather than the current canvas — see
 * `canvas/Frames.tsx` for why a page that is switched away from must not be
 * torn down (until its kehikko falls off `recentlyOpen`).
 */
export function everyPlaced(canvases: readonly Canvas[]): string[] {
  const ids = new Set<string>()
  for (const canvas of canvases) for (const p of canvas.placements) ids.add(p.i)
  return [...ids].sort()
}

/* There used to be an `unfoldedByResize()` here: whether a drag of the corner
   had asked a folded container to open. It is `dragged()` in `columns.ts` now,
   beside the rule that decides what a drag to the FOLDED height means, because
   the two are one question asked in two directions. */
