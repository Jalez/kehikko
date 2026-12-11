import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import {
  EPIC_SLUG,
  journeyIn,
  own as ownKey,
  stepsFromSchema,
  type ListedPart,
  type PartsSetResult,
  type ProjectHoldings,
  type PublishedPlans,
  type StepsFrom,
} from 'kehikot-module-protocol'
import { allHoldings as readHoldings, allHoldingsSpoken as holdingsSpoken, allPlans as readPlans } from './treeReaders.ts'

import { slugFrom } from '../../src/shared/epics.ts'

import { edited, listedIn, partsHeld, type Part, type PartsEdit } from '../../src/shared/parts.ts'
import { EPICS_REL, epicFile, epicFileSlugs, epicsDir, keepsEpics, newEpicFile, stateFile } from '../base/hostData.ts'
import { syncTree } from '../base/hostTree.ts'
import { spaceStore } from '../base/spaceStore.ts'
import { partHeld } from './heldParts.ts'
import { epicPlans, stepsAnswer } from './plans.ts'
import { spaceChanged } from './spaceChanges.ts'
import { isReadOnlyRoot, makeUnderRoot, MISSING_SAID, projectRootExists, READ_ONLY_SAID, refusedSaid, sayMissing, sayReadOnly } from '../base/projectRoot.ts'

import { deletedHeldIn, partDeleted, type DeletedHeld } from './spaceDeleted.ts'
/**
 * What this host actually holds, when it is pointed at something.
 *
 * ## The host used to hold nothing, on purpose
 *
 * Every answer in `answers.ts` was an answer about emptiness, and the essay
 * there is still right about why the two kinds of emptiness must be told apart.
 * What changed first is that there was something to read: epics in a folder
 * on this machine.
 *
 * ## And that folder is one project's
 *
 * Epics are not "the host's epics". They are the epics of one folder, which is
 * one project among however many a person has. A host that read epics from a
 * variable set at startup
 * could show a person a second project and go on answering `epics.list` out of
 * the first, correctly, with nothing to indicate it.
 *
 * So the root is a PARAMETER now and never an environment lookup. Every
 * function here takes the project folder it is to read under, and the caller —
 * `server.ts`, which knows which project the call was made from — is the one
 * that decides. `KEHIKOT_SEED_PROJECT` survives as the seed for the first
 * project and nothing else reads it; see `adopt()` in `projects.ts`.
 *
 * ## Not every project has any
 *
 * The user's thesis folder has `main.tex`, `chapters/` and `references.bib` and
 * no `.kehikot/host/epics` at all. `epicsIn` answers null for it, every question below
 * refuses rather than inventing an empty answer, and the header says there are
 * no epics here. A host with no holdings says "not mine to say" and means it;
 * it does not say "no epics" and quietly mean "I was not configured". Those are
 * the two sentences the whole design exists to keep apart, and both a
 * misconfiguration and a project that genuinely has none must land on the
 * honest side of the line.
 *
 * ## Two directories, and the split between them is not ours
 *
 * `.kehikot/host/epics/<slug>.json` is what a person wrote: the title, the
 * project, the prose, the order of things. `.kehikot/host/state/<slug>.json`
 * is what the trackers
 * last reported, written by a refresh and never by hand. The epics module that owns
 * those files enforces the split, and this reads both without blurring it —
 * `epic.get` answers from the first, `live.get` from the second, and neither
 * borrows from the other.
 *
 * ## Under `.kehikot/host/`, and no longer under `data/`
 *
 * Both directories used to sit at `<project>/data/`. They moved under the
 * project's `.kehikot/` folder with every other module's data — see
 * `hostData.ts`, which spells the path once and moves a legacy `data/epics`
 * over when a project is adopted or added.
 *
 * ## Read from the store of the project, never cached here
 *
 * A refresh rewrites those files while this host is running, so nothing here
 * keeps a copy: every view is made from what the store keeps (`spaceStore.ts`),
 * once per version, and the version moves on every change it hears or is told.
 */

/**
 * The project folder to read epics under, or null when there are none there.
 *
 * Null covers two different situations on purpose, because from here they are
 * the same one: no project is open, and the open project brings no epics. Both
 * mean this host has nothing under that name to hand over, and `answers.ts`
 * turns both into the same refusal — which is the truthful one either way.
 */
export function epicsIn(root: string | null | undefined): string | null {
  if (!root) return null
  return keepsEpics(root) ? root : null
}

/**
 * A slug, checked before it is put in a path.
 *
 * This arrives from a framed module over the wire. `../../etc/passwd` is a
 * string, and joining it onto a directory is how a read of somebody's own data
 * becomes a read of anything on the disk. The shape is the check, and it
 * refuses identically whether or not a file exists — a refusal that came faster
 * for a real slug than a made-up one would answer the question anyway.
 */
const SLUG = /^[a-z0-9][a-z0-9-]{0,79}$/

/** What the number on an epic's row is made from. */
export interface SizeParts {
  /** The epic's parts: the same list, from the same function, as the page's `context.parts`. */
  parts: number
  steps: number
  exists: number
  open: number
}

export interface EpicSummary {
  slug: string
  title?: string
  project?: string
  lede?: string
  /**
   * The number the row shows: the epic's parts, or, for an epic with none
   * yet, its steps (or, with no steps either, its other items) — see
   * `sizeOf`. How many things this epic names, when the file says. Never invented —
   * and never given for an epic whose steps are kept elsewhere, where a count
   * of what is here would be a count with the steps left out of it.
   */
  size?: number
  /**
   * What `size` is made from: the epic's parts, its steps (what has to
   * happen), what already exists to build on, and its open questions. Present
   * exactly when `size` is — absent rather than null, for the reason `size` is.
   */
  sizeParts?: SizeParts
  /**
   * Where the steps are, for an epic whose steps are not here to count. Its
   * presence is what stands in for `size`: the row cannot say how many, and
   * says where instead. See `stepsSaid`.
   */
  stepsFrom?: StepsFrom
  /**
   * The parts of this epic: the list its own file keeps — or, for an epic
   * whose file keeps none yet, the one read off its record as before — each
   * with what the modules hold for it. Present only when there are some. See
   * `partsHeld` in `src/shared/parts.ts`.
   */
  parts?: Part[]
}

/**
 * Every epic the project holds.
 *
 * Sorted by title so the list is stable between calls; a list that reordered
 * itself on every refresh would make a module look like it was flickering.
 * Unreadable files are skipped rather than throwing — one corrupt epic must not
 * make the other ten unreachable — and skipping is safe here because the caller
 * is being told what exists, not being told nothing exists.
 */
/**
 * The slugs of a project's epics, by their files alone: what the Inbox asks to
 * tell an epic that was deleted from one it cannot read. Null when the project
 * keeps no epics folder, or it cannot be listed — which says nothing about
 * which epics there are.
 */
export function epicSlugs(root: string | null | undefined): Set<string> | null {
  if (!epicsIn(root)) return null
  const slugs = epicFileSlugs(root!)
  return slugs === null ? null : new Set(slugs.filter((slug) => SLUG.test(slug)))
}

export function listEpics(dir: string): EpicSummary[] {
  /* Made once per version of the project's tree (`spaceStore.ts`), out of what the store keeps. The caller's own copy. */
  return structuredClone(spaceStore.derive(dir, 'epics', () => readListing(dir)))
}

function readListing(dir: string): EpicSummary[] {
  /* A space marked deleted keeps its file, and is no space anybody is told of until it is restored (`spaceDeleted.ts`). */
  const deleted = deletedHeldIn(dir)
  return readEpics(dir)
    .map(({ summary }) => summary)
    .filter((summary) => !deleted.epics.has(summary.slug))
    .map((summary) => (summary.parts?.some((part) => partDeleted(deleted, summary.slug, part.id)) ? withoutDeletedParts(summary, deleted) : summary))
    .sort((a, b) => (a.title ?? a.slug).localeCompare(b.title ?? b.slug))
}

/** An epic's row less its parts a deleted space holds. */
function withoutDeletedParts(summary: EpicSummary, deleted: DeletedHeld): EpicSummary {
  const parts = summary.parts!.filter((part) => !partDeleted(deleted, summary.slug, part.id))
  const { parts: _all, ...rest } = summary
  return parts.length ? { ...rest, parts } : rest
}

/** Every epic of a project with its row, in one reading: for a caller that needs what they all hold, and not each in a reading of its own (`readEpic`). */
export function readEpics(dir: string): { summary: EpicSummary; epic: Record<string, unknown> }[] {
  const epics: { summary: EpicSummary; epic: Record<string, unknown> }[] = []
  const slugs = epicFileSlugs(dir)
  if (slugs === null) return []

  /* Once, for the whole listing. One listing is one reading of the Journeys
     module's file and not a different one per row: a step saved between two
     rows would otherwise put an epic list on screen that was never true at
     any single moment. */
  const journeys = spaceStore.journeys(dir)
  /* And once for what the modules hold for the parts, and for every module's plan, for the same reason. */
  const holdings = readHoldings(dir)
  const plans = readPlans(dir)

  for (const slug of slugs) {
    if (!SLUG.test(slug)) continue
    const own = read(epicFile(dir, slug))
    if (!own) continue
    const epic = epicOf(dir, slug, own, journeys, plans)
    epics.push({ summary: summarise(slug, epic, own, holdings, dir), epic })
  }

  return epics
}

/**
 * One epic, reduced to what a picker is shown.
 *
 * Pulled out of `listEpics` when `retitleEpic` needed to answer with one epic
 * rather than the list. Two implementations of "what a summary is" would drift,
 * and the field that would drift first is the one being written: a retitle that
 * answered `{ slug, title }` while the list answered `{ slug, title, lede,
 * size }` would make the row that had just been edited the only row with no
 * count beside it.
 *
 * Only fields that are actually there, and only at the type they are actually
 * at. A title that arrived as a number is a title this host could not read, and
 * sending `String(title)` would put somebody's object id on screen as the name
 * of an epic.
 */
function summarise(
  slug: string,
  epic: Record<string, unknown>,
  /** The host's own file for the epic: where its list of parts is, when it keeps one. */
  own: Record<string, unknown>,
  /** What the modules of the project hold for parts, read once by the caller. */
  holdings: ProjectHoldings,
  /** The project, to ask which kinds somebody has spoken for in this epic. */
  dir: string,
): EpicSummary {
  const summary: EpicSummary = { slug: str(epic.slug) ?? slug }
  const title = str(epic.title)
  if (title) summary.title = title
  const project = str(epic.project)
  if (project) summary.project = project
  const lede = str(epic.lede)
  if (lede) summary.lede = lede
  const said = stepsSaid(epic)
  if (said.kind === 'elsewhere') summary.stepsFrom = said.from
  /* Absent rather than `[]` for an epic with none, for the reason `size` is
     absent rather than zero: the list is then exactly what it was before
     parts were read at all. */
  const parts = partsHeld(listedIn(own), epic, ownKey(holdings, slug), slug, holdingsSpoken(dir, slug))
  const sizeParts = sizePartsOf(epic, parts.length)
  if (sizeParts) {
    summary.size = sizeOf(sizeParts)
    summary.sizeParts = sizeParts
  }
  if (parts.length) summary.parts = parts
  return summary
}

/**
 * One epic, as this host answers about it. `null` when it holds no such epic.
 *
 * ## The one reader
 *
 * Everything this host says about an epic's steps, its groups and the
 * references it names is said out of what this returns, or out of `epicOf`
 * below, which is the same thing for a caller that already has the file in
 * its hand:
 *
 * - `epic.get` — the object itself (`answers.ts`);
 * - `steps.list` — `readStepsSaid`, below;
 * - `epics.list`, and the summary a retitle or a create answers with —
 *   `summarise`, which is where the parts are read (`partsHeld`) and where
 *   the size is counted;
 * - the parts in `context.parts` — the page composes them from that list;
 * - the tracker's scope for a space and for the project — `refsOf` and
 *   `projectRefs` in `trackers/spaceRefs.ts`.
 *
 * That is one function on purpose and `test/one-reader.test.ts` holds it to
 * one. Two readings of an epic are how a step count on a row disagrees with
 * the steps a module is handed, and how a tracker reads eleven issues for an
 * epic whose steps name fourteen — with every one of those answers correct
 * about the thing it happened to read.
 *
 * Whether the epic EXISTS is a different question and stays this host's
 * alone: it exists when there is a file for it in `.kehikot/host/epics`.
 * A record in the Journeys module's file for a slug this host has no file for
 * is a journey nothing points at, and this answers null for it.
 */
export function readEpic(dir: string, slug: string): Record<string, unknown> | null {
  if (!SLUG.test(slug)) return null
  const own = read(epicFile(dir, slug))
  return own ? epicOf(dir, slug, own) : null
}

/**
 * The epic this host answers about, given the file it holds for it.
 *
 * ## Whose is what
 *
 * Every epic used to exist twice in a project: this host's file,
 * `.kehikot/host/epics/<slug>.json`, and the Journeys module's record in
 * `.kehikot/journeys/journeys.json`, which is where a step was actually
 * edited. Nothing has written steps to this host's file since this
 * file stopped being the place they are edited; it is a snapshot, and in one
 * real project it was three steps behind — nine here, twelve there — with
 * every answer correct about the copy it happened to read.
 *
 * The owner decided, and this function is where the decision is carried out:
 *
 * - **Journeys owns the steps and the prose.**
 * - **This host owns the slug, the title, whether the epic exists — and the
 *   list of its parts**, when its file keeps one (`listedIn`); see
 *   `editParts`. An epic whose file keeps none is read as it was: the
 *   record's `groups`.
 *
 * So: when the project keeps a record for `slug`, the answer is that record,
 * under this host's own slug and title. When it keeps none, the answer is
 * `own`, exactly as it always was — which is every project where Journeys was
 * never installed, every epic nobody has begun a journey for, and a record
 * that will not read.
 *
 * ## The record whole, not a merge
 *
 * `{ ...record, slug, title }`, and deliberately not `{ ...own, ...record }`.
 * A merge reads as the careful choice and is the one that brings the
 * disagreement back: a field somebody deleted from the journey — an umbrella
 * that no longer stands for it, a group that was dissolved — would go on
 * being answered out of this host's stale file for ever, because nothing
 * rewrites that file. What the record does not say, the epic does not say.
 *
 * The title is this host's when its file has one, because a retitle is
 * written here and nowhere else and must show at once. An epic file with no
 * title — which `listEpics` allows — takes the record's rather than none.
 *
 * ## Read through the protocol, never parsed here
 *
 * A host reading a module's file is a host parsing a private format, and the
 * day that module reorganised it this would find nothing and fall back to the
 * stale copy without a word. So the shape of the record is the protocol's
 * (`journey.ts`), and so are the two things done with it: the store keeps the
 * file (`spaceStore.journeys`, read as `readJourneys` reads it: resolved, and
 * not followed out of the project) and
 * `journeyIn` takes one record out of it, null for every way of there being
 * nothing to read. Null is the fallback, and the fallback is `own`.
 *
 * ## Nothing else in this host moves
 *
 * Every caller already asks here — that is what `readEpic`'s note lists and
 * what `test/one-reader.test.ts` holds. So `epic.get`, `steps.list`, the row
 * in `epics.list`, the parts in `context.parts` and the tracker's scope all
 * changed their source by this one function changing, together, and none of
 * them can have gone on reading the old place by itself.
 *
 * It takes `own` rather than reading it because three of its callers have
 * already read the file — `listEpics` walking the directory, `retitleEpic`
 * holding the bytes it is about to write back, `createEpic` holding what it
 * just wrote — and two reads of one file are two different files if anything
 * writes between them. `journeys` is the same argument for the other file:
 * `listEpics` reads the document once and hands it to every row; a caller
 * asking about one epic lets it be read here.
 */
function epicOf(
  dir: string,
  slug: string,
  own: Record<string, unknown>,
  journeys: unknown = spaceStore.journeys(dir),
  published: readonly PublishedPlans[] = readPlans(dir),
): Record<string, unknown> {
  const record = journeyIn(journeys, slug)
  const title = str(own.title)
  /* The list of parts is this host's, like the slug and the title: when its
     file keeps one, that is the epic's list, whatever the record says. */
  const listed = listedIn(own)
  const epic = record
    ? { ...record, slug: str(own.slug) ?? slug, ...(title ? { title } : {}), ...(listed ? { parts: listed } : {}), ...(own.partRefs ? { partRefs: own.partRefs } : {}), ...adoptedRefs(record, own) }
    : own
  /* Protocol 2.21.0: once any module publishes a plan for the epic, its steps
     are the union of every provider's (`server/projects/plans.ts`) — the same steps
     `steps.list` hands over, each saying whose it is. Until then the epic is
     exactly what it was. */
  const plans = epicPlans(dir, slug, own, journeys, published)
  if (!plans.published) return epic
  const union = stepsAnswer(plans)
  return union.steps && union.steps.length ? { ...epic, steps: union.steps } : epic
}

/**
 * What `steps.list` answers for one epic (protocol 2.21.0): the union of
 * every module's plan and the fallback (`server/projects/plans.ts`), or `{ stepsFrom }`
 * for an epic whose steps are kept where nobody publishes them. `null` when
 * there is no such epic: whether an epic exists is this host's alone.
 */
export function readStepsAnswer(dir: string, slug: string): Record<string, unknown> | null {
  if (!SLUG.test(slug)) return null
  const own = read(epicFile(dir, slug))
  return own ? stepsAnswer(epicPlans(dir, slug, own)) : null
}

/**
 * What this host can honestly say about an epic's steps.
 *
 * Three answers, for the reason the protocol's `stepsOf` has three — and it
 * is not simply `stepsOf`, because the epic in hand is not always a parsed
 * record: with no record in the project it is this host's own file, read with
 * everything optional. So the same three-way reading is done on whatever is
 * there.
 *
 * - `stored` — the steps are here.
 * - `elsewhere` — the epic has steps, and they are kept somewhere this host
 *   cannot read: it is written as a paper, and its steps are the paper's
 *   sections. Its `steps` is `[]` and that array does not mean there are none.
 *   **Never "none".** A host in this workspace once answered an epic with
 *   twenty sections as having no steps, out of exactly that array.
 * - `none` — nobody has written any.
 *
 * `stepsFrom` is held to the protocol's shape before it is believed: a
 * malformed one is not a claim that the steps are elsewhere, and an epic with
 * no steps and a `stepsFrom` nobody can read is answered as having none
 * written, which is all this host can vouch for.
 */
export type EpicSteps =
  | { kind: 'stored'; steps: unknown[] }
  | { kind: 'elsewhere'; from: StepsFrom }
  | { kind: 'none' }

export function stepsSaid(epic: Record<string, unknown>): EpicSteps {
  if (Array.isArray(epic.steps) && epic.steps.length) return { kind: 'stored', steps: epic.steps }
  const from = stepsFromSchema.safeParse(epic.stepsFrom)
  if (from.success) return { kind: 'elsewhere', from: from.data }
  return { kind: 'none' }
}

export type Retitled = { ok: true; epic: EpicSummary } | { ok: false; why: string; status: number }

/**
 * How long a title may be. Not a protocol number, because there is none.
 *
 * `LIMITS` bounds `EPIC_SLUG` and says nothing about a title, so this host
 * picks one and says why: the longest title on this machine is 90 characters,
 * across twelve epics in two projects, and the field under it — `lede` — is
 * where the sentence goes when the name has become a sentence. Two hundred is
 * far enough above the real ones to refuse nothing anybody wrote and low enough
 * that a paragraph pasted by accident is refused rather than drawn as the name
 * of an epic in a 220-pixel header.
 */
const TITLE_MAX = 200

/** Anything that is not one line of text. A title is one line. */
const NOT_ONE_LINE = /[\u0000-\u001f\u007f]/

/**
 * Change what one epic is CALLED. Its slug — what it IS — does not move.
 *
 * ## The two renames, and why only one of them is here
 *
 * An epic has a `slug` and a `title` and they are not the same thing, so
 * "rename" names two operations with two different costs.
 *
 * A title is a label. It lives in one field of one file, nothing keys off it,
 * and `listEpics` already falls back to the slug when it is missing — so
 * changing it is one write and it is over.
 *
 * A slug is an identity, and everything that has ever pointed at this epic
 * points at it by that string:
 *
 * - `projects.epic`, the column this host writes when somebody picks an epic;
 * - `kehikot.context.epic`, which every framed module on the kehikko is told;
 * - `.kehikot/host/state/<slug>.json`, written by a tracker refresh and never by hand;
 * - `.kehikot/journeys/journeys.json`, a record whose KEYS are slugs;
 * - `.kehikot/checklist/<slug>.json`, one file per epic;
 * - `.kehikot/paper/<epic>/`, a whole DIRECTORY named by the slug, with
 *   somebody's chapters in it.
 *
 * All six were checked on this machine and all six are real. A re-slug that
 * renamed `.kehikot/host/epics/<slug>.json` and stopped there would leave a project's
 * papers, journeys, checklists and questions filed under a name nothing asks
 * for again — silently, because every one of those readers answers "nothing
 * here" for an unknown slug rather than failing. That is a migration across
 * six programs, four of which this host does not own and cannot see inside, and
 * it does not belong behind a pencil in a dropdown. It is not built, and the
 * control does not say "rename": it says what it does.
 *
 * ## What it refuses
 *
 * A slug that is not one, a title that is empty, a title longer than
 * `TITLE_MAX`, a title with a newline in it, a project with no
 * `.kehikot/host/epics`, an
 * epic that is not in THIS project, and a file this host cannot read as JSON —
 * because overwriting a file you could not read is how somebody's narrative
 * becomes two fields and a lost afternoon.
 *
 * ## What it preserves
 *
 * Everything else in the file, byte for byte. These are hand-written documents
 * in somebody's repository, under their name in `git log`, and a host that
 * reformatted one while changing a label would put a hundred-line diff in front
 * of a person who changed six characters. See `withTitle`.
 */
export function retitleEpic(root: string, slug: string, title: string): Retitled {
  if (typeof slug !== 'string' || !SLUG.test(slug)) {
    return {
      ok: false,
      why: 'An epic is named by a slug: lowercase letters, digits and dashes, starting with a letter or a digit.',
      status: 400,
    }
  }
  const titled = checkTitle(title)
  if (!titled.ok) return titled
  const wanted = titled.title

  if (!epicsIn(root)) {
    return { ok: false, why: `This project has no ${EPICS_REL}, so there is no epic in it to retitle.`, status: 409 }
  }
  /* A ghost an older host left at the path (`projectRoot.ts`) is not written into. */
  if (!projectRootExists(root)) {
    sayMissing(root)
    return { ok: false, why: `${MISSING_SAID} The epic was not retitled.`, status: 409 }
  }
  if (isReadOnlyRoot(root)) {
    sayReadOnly(root)
    return { ok: false, why: `${READ_ONLY_SAID} The epic was not retitled.`, status: 409 }
  }

  const path = epicFile(root, slug)
  let raw: string
  try {
    raw = readFileSync(path, 'utf8')
  } catch {
    return { ok: false, why: `There is no epic called ${slug} in this project.`, status: 404 }
  }

  const epic = parse(raw)
  if (!epic) {
    /* Read before written, always. `listEpics` skips a file it cannot parse and
       the epic simply does not appear; here the file has been named, so the
       refusal is a sentence — and the file is left exactly as it is, because a
       host that overwrote what it could not read would be turning a syntax
       error into a lost document. */
    return {
      ok: false,
      why: `${slug}.json could not be read as JSON, and this host will not overwrite a file it cannot read.`,
      status: 409,
    }
  }

  /* Already called that. Written only when it would change, for the reason
     `shareKehikot` gives about the `.gitignore`: pressing a control that is
     already where you pressed it must not put a modified file in somebody's
     `git status`. */
  if (str(epic.title) === wanted) return { ok: true, epic: summarise(slug, epicOf(root, slug, epic), epic, readHoldings(root), root) }

  const next = withTitle(raw, wanted)
  if (next === null) {
    return {
      ok: false,
      why: `${slug}.json is not laid out in a way this host can change one field of without rewriting the rest of it. Its title can be edited by hand.`,
      status: 409,
    }
  }

  try {
    writeFileSync(path, next, 'utf8')
    spaceStore.wrote(path, next)
  } catch (error) {
    return { ok: false, why: `${slug}.json could not be written: ${(error as Error).message}`, status: 500 }
  }

  const now = { ...epic, title: wanted }
  syncTree(root)
  return { ok: true, epic: summarise(slug, epicOf(root, slug, now), now, readHoldings(root), root) }
}

/**
 * A title, checked once for both the retitle and the create.
 *
 * Pulled out when `createEpic` arrived, for the reason `summarise` was pulled
 * out of `listEpics`: two copies of "what a title may be" would drift, and the
 * first thing to drift would be the ceiling — a create that took 240
 * characters beside a retitle that refused 201 would make the same title legal
 * to type once and illegal to type again.
 */
function checkTitle(title: unknown): { ok: true; title: string } | { ok: false; why: string; status: number } {
  if (typeof title !== 'string') {
    return { ok: false, why: 'A title is a line of text.', status: 400 }
  }
  const wanted = title.trim()
  if (!wanted) {
    return {
      ok: false,
      why: 'An epic has to be called something. Type a title, or leave the one it has.',
      status: 400,
    }
  }
  if (wanted.length > TITLE_MAX) {
    return {
      ok: false,
      why: `A title is at most ${TITLE_MAX} characters and that one is ${wanted.length}. The lede underneath it is where a longer sentence goes.`,
      status: 400,
    }
  }
  if (NOT_ONE_LINE.test(wanted)) {
    return { ok: false, why: 'A title is one line, and that one has a line break or a control character in it.', status: 400 }
  }
  return { ok: true, title: wanted }
}

export type Created =
  | { ok: true; epic: EpicSummary; file: string; madeDirectory: boolean }
  | { ok: false; why: string; status: number }

/**
 * A new epic: one file in `.kehikot/host/epics`, and the directory if there was none.
 *
 * ## One implementation, two callers
 *
 * The `+` beside the epic select and the `create_epic` tool on the host's door
 * both come here, through `POST /host/epics` and `server/mcp/mcp.ts` respectively,
 * and neither writes a byte of its own. Two ways to make an epic that could
 * disagree about what a valid one is — a slug rule on the page and a looser
 * one at the door, a `written` stamp from one and not the other — is precisely
 * the class of bug this workspace keeps meeting, and `test/epics-made.test.ts`
 * holds the two paths to the same bytes rather than to two expectations.
 *
 * ## What the file contains, and why so little
 *
 * `slug`, `title`, and `written` — the date, the way `create_epic`
 * stamps it. That is the minimum every reader of these files
 * accepts: this host reads them with everything optional (`summarise`), and the
 * epics module's `epicSchema` requires the slug and the title and defaults the rest.
 * Nothing else is invented. Not `lede: ""`, not `steps: []` — `countOf` beside
 * this answers null rather than zero when there is nothing to count, and an
 * empty list written here would be this host asserting "no steps" on behalf of
 * somebody who has said nothing yet. The person, or the epics module, fills the
 * document in; this makes it exist.
 *
 * Two-space JSON with a trailing newline, which is the shape
 * `writeEpic` writes, so that the first edit the epics module makes to this file is
 * a one-field diff rather than a reformat.
 *
 * ## The slug is derived unless somebody says otherwise
 *
 * `slugFrom` in `src/shared/epics.ts`, which the page also uses to show the slug
 * it is about to send. Derived HERE when none was given, and not on the page
 * alone, so that an agent giving a title and no slug gets the same slug a
 * person would have watched appear. Checked against this host's own `SLUG`,
 * which is a subset of the protocol's `EPIC_SLUG` — no leading dash — and
 * against the protocol's as well, so that a slug this host makes is one every
 * module will take in `kehikot.context.epic`.
 *
 * ## What it refuses
 *
 * A title that is not one (the same rules as a retitle), a slug that is not
 * one, a slug that is already an epic here — never overwritten, because that
 * file is a document somebody wrote — and a directory this host cannot make.
 * A project with no `.kehikot/host/epics` is NOT refused: the directory is made, which
 * is the whole difference between this and `retitleEpic`. A retitle in such a
 * project has nothing to retitle; a create is how the directory comes to
 * exist. The caller says on screen that it will happen — see `offerOfCreate`.
 *
 * `today` is a parameter so a test can hold two paths to the same bytes across
 * midnight; nothing but a test passes it.
 */
export function createEpic(
  root: string,
  asked: { slug?: unknown; title: unknown },
  today: string = new Date().toISOString().slice(0, 10),
): Created {
  const titled = checkTitle(asked.title)
  if (!titled.ok) return titled
  const title = titled.title

  if (asked.slug !== undefined && asked.slug !== null && typeof asked.slug !== 'string') {
    return { ok: false, why: 'A slug is text: lowercase letters, digits and dashes.', status: 400 }
  }
  const slug = typeof asked.slug === 'string' && asked.slug.trim() ? asked.slug.trim() : slugFrom(title)
  if (!SLUG.test(slug) || !EPIC_SLUG.test(slug)) {
    return {
      ok: false,
      why: slug
        ? `"${shown(slug)}" is not a slug. An epic is named by lowercase letters, digits and dashes — at most 80 of them, starting with a letter or a digit.`
        : `Nothing in "${shown(title)}" makes a slug. Give one: lowercase letters, digits and dashes.`,
      status: 400,
    }
  }

  if (existsSync(epicFile(root, slug))) {
    return {
      ok: false,
      why: `There is already an epic called ${slug} in this project. Pick another slug, or open that one.`,
      status: 409,
    }
  }

  const dir = epicsDir(root)
  const madeDirectory = !keepsEpics(root) && !existsSync(dir)
  if (madeDirectory) {
    /* Inside the project, never the project: a folder that was renamed away is not made again. */
    try {
      if (!makeUnderRoot(root, dir)) return { ok: false, why: `${refusedSaid(root)} No epic was made.`, status: 409 }
    } catch (error) {
      return { ok: false, why: `${EPICS_REL} could not be made in this project: ${(error as Error).message}`, status: 500 }
    }
  }

  let path: string
  try {
    /* On the tree (protocol 2.136.0) this makes the space's folder the record goes in (`placeTreeEpic`). */
    path = newEpicFile(root, slug, title)
  } catch (error) {
    return { ok: false, why: (error as Error).message, status: 409 }
  }
  if (existsSync(path)) {
    return {
      ok: false,
      why: `There is already an epic called ${slug} in this project. Pick another slug, or open that one.`,
      status: 409,
    }
  }

  const epic = { slug, title, written: today }
  try {
    /* `wx`: create, and fail if it appeared between the check above and this
       write. Two windows pressing `+` with the same slug at the same moment is
       unlikely and the cost of guarding it is one flag. */
    const text = `${JSON.stringify(epic, null, 2)}\n`
    writeFileSync(path, text, { encoding: 'utf8', flag: 'wx' })
    spaceStore.wrote(path, text)
  } catch (error) {
    return { ok: false, why: `${slug}.json could not be written: ${(error as Error).message}`, status: 500 }
  }

  syncTree(root)
  return { ok: true, epic: summarise(slug, epicOf(root, slug, epic), epic, readHoldings(root), root), file: path, madeDirectory }
}

export type Deleted = { ok: true } | { ok: false; why: string; status: number }

/**
 * An epic, gone: its one file in `.kehikot/host/epics` removed, and nothing else.
 *
 * Asked for from the epic menu, beside the project's forget and the kehikko's
 * remove, and armed there for the same reason they are — this one cannot be
 * pressed back. The file is in somebody's repository, so `git` can bring it
 * back if it was committed; that is the repository's undo, not this host's.
 *
 * Only the epic's own file. What the modules filed under its slug — a paper
 * directory, a checklist file, a journey record — is theirs, and this host
 * neither owns nor can see inside it; it stays where it is, readable again if
 * an epic with that slug is ever made.
 *
 * Refuses a slug that is not one, a project with no `.kehikot/host/epics`,
 * and an epic
 * that is not in THIS project.
 */
export function deleteEpic(root: string, slug: string): Deleted {
  if (typeof slug !== 'string' || !SLUG.test(slug)) {
    return {
      ok: false,
      why: 'An epic is named by a slug: lowercase letters, digits and dashes, starting with a letter or a digit.',
      status: 400,
    }
  }
  if (!epicsIn(root)) {
    return { ok: false, why: `This project has no ${EPICS_REL}, so there is no epic in it to delete.`, status: 409 }
  }
  const path = epicFile(root, slug)
  if (!existsSync(path)) {
    return { ok: false, why: `There is no epic called ${slug} in this project.`, status: 404 }
  }
  try {
    unlinkSync(path)
    spaceStore.wrote(path, null)
  } catch (error) {
    return { ok: false, why: `${slug}.json could not be deleted: ${(error as Error).message}`, status: 500 }
  }
  spaceChanged(root, { removed: [slug] })
  return { ok: true }
}

/**
 * The parts of one epic, as `epics.list` lists them on its row: `null` when
 * the project has no such epic, `[]` for one with no parts. For a caller that
 * wants one epic's parts and not the listing — the host's door.
 */
export function readParts(root: string, slug: string): Part[] | null {
  if (!SLUG.test(slug)) return null
  const own = read(epicFile(root, slug))
  return own ? (summarise(slug, epicOf(root, slug, own), own, readHoldings(root), root).parts ?? []) : null
}

/** What came of one edit of an epic's parts: the protocol's answer, the epic as it now reads, and whether a file was written. */
export interface PartsEdited {
  result: PartsSetResult
  /** The epic's row as it reads after the call; null when this project has no such epic. */
  epic: EpicSummary | null
  /** Whether the epic's file was written. False for everything but `changed`. */
  written: boolean
}

/**
 * One edit of an epic's list of parts, written into the epic's own file.
 *
 * ## The one writer
 *
 * The list is `parts: [{ id, name }]` in `.kehikot/host/epics/<slug>.json`
 * and this is the only function that writes it, called only by the one
 * writer of the spaces (`editSpaces` in `spaces.ts`): the space picker, a
 * module's `parts.set` and the door's `set_parts` and `edit_space` all reach
 * it through there (`partsAsSpaces.ts`), and what an edit DOES is
 * decided in one pure function they therefore share: `edited` in
 * `src/shared/parts.ts`. Three ways to add a part that could give it three ids
 * is the disagreement that file describes having deleted once already.
 *
 * ## Adopted once
 *
 * An epic whose file has no `parts` key has the list it always had: the one
 * read off its record (`partsHeld` with no list). The first edit that changes
 * anything is applied to THAT list and the whole result is written — every
 * id and name exactly as it was read, plus the one change — and from then on
 * the file's key is the list and the record is not consulted for it. Ids
 * survive by construction: nothing is derived again, and the project's
 * stored picks and whatever a module filed under an id go on naming a part.
 *
 * An edit that changes nothing writes nothing, adoption included: asking for
 * a name a part already has must not put a modified file in somebody's
 * `git status`.
 *
 * ## One field, and every other byte where it was
 *
 * `withMember`, as a retitle does it and for its reason: this is a document
 * somebody wrote. A file that cannot be read as JSON, or is not one object,
 * is declined and left alone.
 *
 * ## Nothing between the read and the write
 *
 * Synchronous from `readFileSync` to the rename, so no other call in this
 * process — a second edit, a retitle — can read the file in between and write
 * the first one away. Written to a temporary file beside it and renamed, so
 * a reader never finds half a document. (Another PROGRAM writing the same
 * file in that instant is not guarded against, here or in `retitleEpic`.)
 *
 * Never throws. Every refusal is one of the protocol's outcomes with a
 * sentence in `why`.
 */
export function editParts(root: string | null | undefined, slug: unknown, edit: PartsEdit): PartsEdited {
  const declined = (why: string, parts: ListedPart[] = []): PartsEdited => ({
    result: { outcome: 'declined', parts, id: null, why },
    epic: null,
    written: false,
  })
  if (typeof slug !== 'string' || !SLUG.test(slug) || !root || !epicsIn(root)) {
    return declined('There is no such epic in the open project.')
  }
  /* A ghost an older host left at the path (`projectRoot.ts`) is not written into. */
  if (!projectRootExists(root)) {
    sayMissing(root)
    return declined(`${MISSING_SAID} The parts were not changed.`)
  }
  if (isReadOnlyRoot(root)) {
    sayReadOnly(root)
    return declined(`${READ_ONLY_SAID} The parts were not changed.`)
  }
  const path = epicFile(root, slug)
  let raw: string
  try {
    raw = readFileSync(path, 'utf8')
  } catch {
    return declined('There is no such epic in the open project.')
  }
  const own = parse(raw)
  if (!own) return declined(`${slug}.json could not be read as JSON, and this host will not overwrite a file it cannot read.`)

  const holdings = readHoldings(root)
  const epic = epicOf(root, slug, own)
  const list: ListedPart[] =
    listedIn(own) ?? partsHeld(null, epic, undefined, slug).map((part) => ({ id: part.id, name: part.heading }))
  const result = edited(list, edit)
  if (result.outcome !== 'changed') return { result, epic: summarise(slug, epic, own, holdings, root), written: false }

  const next = withMember(raw, 'parts', (indent) => listText(result.parts, indent))
  if (next === null) {
    return declined(`${slug}.json is not laid out in a way this host can change one field of without rewriting the rest of it.`, list)
  }
  const beside = `${path}.tmp-${process.pid}`
  try {
    writeFileSync(beside, next, 'utf8')
    renameSync(beside, path)
    spaceStore.wrote(path, next)
  } catch (error) {
    try {
      unlinkSync(beside)
    } catch {
      /* It was never made. */
    }
    return declined(`${slug}.json could not be written: ${(error as Error).message}`, list)
  }
  if ('remove' in edit) spaceChanged(root, { removed: [slug, edit.remove.id] })
  syncTree(root)
  const now = { ...own, parts: result.parts }
  return { result, epic: summarise(slug, epicOf(root, slug, now), now, holdings, root), written: true }
}

/** What came of adding a ref to an epic, or taking one out: whether the file was written, and why not. */
export interface RefEdited {
  outcome: 'changed' | 'unchanged' | 'declined'
  why: string
}

/**
 * The ONE writer of the refs an epic names by adoption: `refs` (the epic's own) and `partRefs`
 * (`{ <part id>: [ref] }`, which `partsHeld` adds to those parts) in the epic's own file, every other
 * byte where it was (`withMember`), written beside and renamed, as `editParts` writes. The Inbox's
 * "Add to an epic" and its Undo come here; nothing else writes those two keys.
 *
 * `add`: the ref goes into `refs` and into each of `parts` (which must be the epic's). Otherwise it
 * comes out of `refs` and out of every part. No change, no write. Never throws.
 */
/**
 * Whether an epic holds `ref` as one of its own adopted refs (`refs`, the field `editEpicRef` writes), and in which of its
 * parts (`partRefs`): what a move takes out and an Undo puts back. Null when it does not hold it so (a plan may still
 * name it), or the file cannot be read.
 */
export function epicRefHeld(root: string | null | undefined, slug: string, ref: string): { parts: string[] } | null {
  if (!root || !SLUG.test(slug)) return null
  let own: Record<string, unknown> | null
  try {
    own = parse(readFileSync(epicFile(root, slug), 'utf8'))
  } catch {
    return null
  }
  if (!own || !Array.isArray(own.refs) || !own.refs.includes(ref)) return null
  const parts: string[] = []
  if (own.partRefs && typeof own.partRefs === 'object' && !Array.isArray(own.partRefs)) {
    for (const [id, list] of Object.entries(own.partRefs as Record<string, unknown>)) if (Array.isArray(list) && list.includes(ref)) parts.push(id)
  }
  return { parts }
}

export function editEpicRef(root: string | null | undefined, slug: unknown, ref: string, parts: readonly string[], add: boolean): RefEdited {
  const declined = (why: string): RefEdited => ({ outcome: 'declined', why })
  if (typeof slug !== 'string' || !SLUG.test(slug) || !root || !epicsIn(root)) return declined('There is no such epic in this project.')
  if (!ref.trim() || ref.length > 400) return declined('That is not a ref.')
  if (!projectRootExists(root)) return declined(`${MISSING_SAID} The epic was not changed.`)
  if (isReadOnlyRoot(root)) return declined(`${READ_ONLY_SAID} The epic was not changed.`)
  const path = epicFile(root, slug)
  let raw: string
  try {
    raw = readFileSync(path, 'utf8')
  } catch {
    return declined('There is no such epic in this project.')
  }
  const own = parse(raw)
  if (!own) return declined(`${slug}.json could not be read as JSON, and this host will not overwrite a file it cannot read.`)
  const known = partHeld(root, slug, readParts(root, slug)?.map((part) => part.id) ?? null)
  for (const part of parts) if (!known(part)) return declined(`The epic ${slug} has no part ${part}.`)

  const refs = Array.isArray(own.refs) ? own.refs.filter((one): one is string => typeof one === 'string') : []
  const partRefs: Record<string, string[]> = {}
  if (own.partRefs && typeof own.partRefs === 'object' && !Array.isArray(own.partRefs)) {
    for (const [id, list] of Object.entries(own.partRefs as Record<string, unknown>)) {
      if (Array.isArray(list)) partRefs[id] = list.filter((one): one is string => typeof one === 'string')
    }
  }
  const nextRefs = add ? (refs.includes(ref) ? refs : [...refs, ref]) : refs.filter((one) => one !== ref)
  const nextParts: Record<string, string[]> = {}
  for (const [id, list] of Object.entries(partRefs)) {
    const kept = add ? list : list.filter((one) => one !== ref)
    if (kept.length) nextParts[id] = kept
  }
  if (add) for (const part of parts) nextParts[part] = [...new Set([...(nextParts[part] ?? []), ref])]
  const sameRefs = JSON.stringify(nextRefs) === JSON.stringify(refs)
  const sameParts = JSON.stringify(nextParts) === JSON.stringify(partRefs)
  if (sameRefs && sameParts) return { outcome: 'unchanged', why: '' }

  let next: string | null = raw
  if (!sameRefs) next = withMember(next, 'refs', () => JSON.stringify(nextRefs))
  if (next !== null && !sameParts) next = withMember(next, 'partRefs', () => JSON.stringify(nextParts))
  if (next === null) return declined(`${slug}.json is not laid out in a way this host can change one field of without rewriting the rest of it.`)
  const beside = `${path}.tmp-${process.pid}`
  try {
    writeFileSync(beside, next, 'utf8')
    renameSync(beside, path)
    spaceStore.wrote(path, next)
  } catch (error) {
    try {
      unlinkSync(beside)
    } catch {
      /* It was never made. */
    }
    return declined(`${slug}.json could not be written: ${(error as Error).message}`)
  }
  return { outcome: 'changed', why: '' }
}

/** The refs the person adopted into an epic (`refs` in its own file), kept beside the record's own. */
function adoptedRefs(record: Record<string, unknown>, own: Record<string, unknown>): { refs?: unknown[] } {
  if (!Array.isArray(own.refs) || !own.refs.length) return {}
  const theirs = Array.isArray(record.refs) ? record.refs : []
  return { refs: [...theirs, ...own.refs.filter((one) => !theirs.includes(one))] }
}

/**
 * The list as it is written: one part to a line, so adding one is a one-line
 * diff in a repository. `indent` is the indentation of the file's own
 * members; with none to go by it is one line.
 */
function listText(parts: readonly ListedPart[], indent: string | null): string {
  const one = (part: ListedPart) => `{ "id": ${JSON.stringify(part.id)}, "name": ${JSON.stringify(part.name)} }`
  if (parts.length === 0) return '[]'
  if (indent === null) return `[${parts.map(one).join(', ')}]`
  return `[\n${parts.map((part) => `${indent}${indent}${one(part)}`).join(',\n')}\n${indent}]`
}

/**
 * The same file with one top-level member set, and every other byte where it
 * was: `withTitle`'s walk, for a member whose value is built knowing the
 * file's indentation. A member that is there has its value's span replaced;
 * one that is not is added after the last. `null` when the text is not one
 * object.
 */
export function withMember(raw: string, name: string, value: (indent: string | null) => string): string | null {
  const list = members(raw)
  if (!list) return null
  const first = list[0]
  const lead = first ? raw.slice(raw.lastIndexOf('\n', first.start) + 1, first.start) : null
  /* The file's own indentation, when its first member starts a line of its
     own; two spaces for an object with nothing in it; otherwise unknown. */
  const indent = lead !== null && /^[ \t]+$/.test(lead) ? lead : first ? null : '  '

  const found = list.find((member) => member.name === name)
  if (found) return raw.slice(0, found.valueStart) + value(indent) + raw.slice(found.valueEnd)

  const last = list[list.length - 1]
  if (!last) {
    const open = raw.indexOf('{')
    const close = raw.lastIndexOf('}')
    return `${raw.slice(0, open + 1)}\n${indent}${JSON.stringify(name)}: ${value(indent)}\n${raw.slice(close)}`
  }
  const between = indent === null ? ' ' : `\n${indent}`
  return `${raw.slice(0, last.valueEnd)},${between}${JSON.stringify(name)}: ${value(indent)}${raw.slice(last.valueEnd)}`
}

/** Text as it is quoted back in a refusal: whole when short, cut when it is a paragraph. */
function shown(text: string): string {
  return text.length > 60 ? `${text.slice(0, 60)}…` : text
}

/**
 * The same file with one field changed, and every other byte where it was.
 *
 * ## Why this is not a `JSON.stringify`
 *
 * Round-tripping through `JSON.parse` and `JSON.stringify(epic, null, 2)` would
 * in fact reproduce both of the projects on this machine exactly — that is the
 * shape the epic file's own writer writes. It would also be this host
 * asserting that shape over a file it did not write, and the first file laid
 * out any other way would come back reformatted from top to bottom with the
 * person's own name on the commit. "Change one field" should change one field.
 *
 * ## Why it is not a regular expression either
 *
 * `"title"` is not a unique key in these documents. Every step in an epic has
 * one — `the-thesis-tracks-itself.json` has dozens — so a pattern matching the
 * first `"title": "…"` in the text is a pattern that rewrites the title of a
 * step in some files and the epic in others, depending on nothing a person can
 * see. What is needed is the top-level member and only that, so the text is
 * walked rather than searched: `members` reads the outermost object's keys and
 * the exact span each value occupies, and the value's span is what is replaced.
 *
 * `null` when the file is not one object with named members — which the caller
 * turns into a refusal rather than a rewrite.
 */
export function withTitle(raw: string, title: string): string | null {
  const list = members(raw)
  if (!list) return null

  const found = list.find((member) => member.name === 'title')
  if (found) return raw.slice(0, found.valueStart) + JSON.stringify(title) + raw.slice(found.valueEnd)

  /* No title at all — which `listEpics` allows, falling back to the slug — so
     one is inserted rather than the file being rebuilt around it. It goes in
     front of the first member, at that member's own indentation, which is the
     only indentation this file has told us about. A first member that shares
     its line with the brace tells us nothing, and guessing there would be the
     reformatting this function exists to avoid. */
  const first = list[0]
  if (!first) return null
  const indent = raw.slice(raw.lastIndexOf('\n', first.start) + 1, first.start)
  if (!/^[ \t]+$/.test(indent)) return null
  return `${raw.slice(0, first.start)}"title": ${JSON.stringify(title)},\n${indent}${raw.slice(first.start)}`
}

interface Member {
  name: string
  /** Where the key's opening quote is. */
  start: number
  valueStart: number
  /** One past the last character of the value. */
  valueEnd: number
}

/**
 * The members of the outermost object, and where each value sits in the text.
 *
 * Deliberately strict and deliberately shallow: it walks the top level only,
 * skipping over nested objects and arrays as opaque spans, because the only
 * question being asked is "where is the outermost `title`". It is given text
 * that has already parsed as JSON — the caller parsed it before deciding to
 * write — so anything surprising here means the walk and the parser disagree,
 * and the honest answer to that is `null` rather than a byte offset.
 */
function members(raw: string): Member[] | null {
  let at = skip(raw, 0)
  if (raw[at] !== '{') return null
  at = skip(raw, at + 1)
  if (raw[at] === '}') return []

  const found: Member[] = []
  for (;;) {
    if (raw[at] !== '"') return null
    const start = at
    const keyEnd = endOfString(raw, at)
    if (keyEnd < 0) return null
    let name: string
    try {
      name = JSON.parse(raw.slice(start, keyEnd)) as string
    } catch {
      return null
    }

    at = skip(raw, keyEnd)
    if (raw[at] !== ':') return null
    const valueStart = skip(raw, at + 1)
    const valueEnd = endOfValue(raw, valueStart)
    if (valueEnd < 0) return null
    found.push({ name, start, valueStart, valueEnd })

    at = skip(raw, valueEnd)
    if (raw[at] === ',') {
      at = skip(raw, at + 1)
      continue
    }
    if (raw[at] === '}') return found
    return null
  }
}

/** The next index that is not whitespace. */
function skip(raw: string, from: number): number {
  let at = from
  while (at < raw.length && (raw[at] === ' ' || raw[at] === '\n' || raw[at] === '\r' || raw[at] === '\t')) at += 1
  return at
}

/** One past the closing quote of the string starting at `from`, or -1. */
function endOfString(raw: string, from: number): number {
  for (let at = from + 1; at < raw.length; at += 1) {
    /* A backslash escapes whatever follows it, including a quote and including
       another backslash. Counting the quote after `\\` as a closing one is the
       classic way a scanner like this loses its place in a document full of
       prose. */
    if (raw[at] === '\\') {
      at += 1
      continue
    }
    if (raw[at] === '"') return at + 1
  }
  return -1
}

/** One past the last character of the value starting at `from`, or -1. */
function endOfValue(raw: string, from: number): number {
  const first = raw[from]
  if (first === '"') return endOfString(raw, from)

  if (first === '{' || first === '[') {
    let depth = 0
    for (let at = from; at < raw.length; at += 1) {
      const char = raw[at]
      if (char === '"') {
        const end = endOfString(raw, at)
        if (end < 0) return -1
        /* Minus one, because the loop's own increment moves past the closing
           quote. Nested prose is why this whole walk exists: a `}` inside a
           step's body must not be counted as the end of anything. */
        at = end - 1
        continue
      }
      if (char === '{' || char === '[') depth += 1
      else if (char === '}' || char === ']') {
        depth -= 1
        if (depth === 0) return at + 1
      }
    }
    return -1
  }

  /* A number, `true`, `false` or `null`: it ends where the member does. */
  let at = from
  while (at < raw.length && !',}] \n\r\t'.includes(raw[at]!)) at += 1
  return at > from ? at : -1
}

/**
 * What the trackers last reported about one epic.
 *
 * The file is handed back close to verbatim: its four bags — `issues`, `mrs`,
 * `ghIssues`, `ghPrs` — are the shape a module reading references already
 * expects, because both sides learned it from the same source. `generated` is
 * carried with them, and it is the most important field in the answer: it is
 * the only thing that says how old this is, and a module drawing tracker state
 * with no date on it is a module presenting last week as now.
 */
export function readLive(dir: string, slug: string): Record<string, unknown> | null {
  if (!SLUG.test(slug)) return null
  return read(stateFile(dir, slug))
}

/**
 * What one epic says about its steps: `stepsSaid` of `readEpic`. `null` when
 * there is no such epic.
 *
 * Out of `readEpic` and nothing else, so `steps.list` and `epic.get` cannot
 * hand a module two different accounts of one epic. This is what `steps.list`
 * answers from.
 */
export function readStepsSaid(dir: string, slug: string): EpicSteps | null {
  const epic = readEpic(dir, slug)
  return epic ? stepsSaid(epic) : null
}

/**
 * The steps stored for one epic. `null` when there is no such epic.
 *
 * `[]` here is "none are stored here", which is two different things — see
 * `stepsSaid`. Anything that is going to SHOW or COUNT the answer asks
 * `readStepsSaid`; this is for a caller that wants the stored steps and has
 * already asked which case it is in.
 */
export function readSteps(dir: string, slug: string): unknown[] | null {
  const said = readStepsSaid(dir, slug)
  if (!said) return null
  return said.kind === 'stored' ? said.steps : []
}

function read(path: string): Record<string, unknown> | null {
  try {
    /* An epic's record in a space is kept by the store of the tree (`spaceStore.ts`): read from there, never the disk. */
    const kept = spaceStore.textAt(path)
    if (kept) return kept.text === null ? null : parse(kept.text)
    return parse(readFileSync(path, 'utf8'))
  } catch {
    /* Absent, unreadable, or not JSON. All three mean the same thing to a
       caller — there is nothing here to hand over — and none of them is worth
       an exception thrown through a wire call. */
    return null
  }
}

/**
 * Text as one JSON object, or null.
 *
 * Split out of `read` for `retitleEpic`, which has already got the text — it
 * needs the bytes as well as the values, because it writes the bytes back — and
 * must not read the same file twice to get both. Two reads of one file are two
 * different files if anything writes between them, and a refresh rewriting
 * `.kehikot/host/` under a running host is the ordinary case here, not the exotic one.
 */
function parse(text: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(text)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined
}

/**
 * The number an epic's row shows, when that can be said honestly: its parts —
 * the count the parts menu calls "all N parts" — or, with none yet, its steps,
 * or, with no steps either, what is in place and open.
 */
export function sizeOf(parts: SizeParts): number {
  return parts.parts || parts.steps || parts.exists + parts.open
}

/**
 * What the number is made from, or `null` rather than a zero when there is
 * nothing to count, because a module is required to tell "no size given" from
 * "a size of none" — the reading rules modules follow say the same thing
 * from the other end. A zero here would be this host asserting a fact it does
 * not have. `parts` is `partsHeld(...).length`, passed in so that the row and
 * the menu cannot count differently.
 */
export function sizePartsOf(epic: Record<string, unknown>, parts: number): SizeParts | null {
  /* An epic whose steps are kept elsewhere has no size this host can give.
     Its parts, `exists` and `open` could be counted, and the number would be
     about the epic with its steps left out — a row saying "4" beside an epic
     with twenty sections. No size given is the true answer, and `stepsFrom`
     on the row says why. */
  if (stepsSaid(epic).kind === 'elsewhere') return null
  const steps = Array.isArray(epic.steps) ? epic.steps.length : 0
  const exists = Array.isArray(epic.exists) ? epic.exists.length : 0
  const open = Array.isArray(epic.open) ? epic.open.length : 0
  return parts + steps + exists + open > 0 ? { parts, steps, exists, open } : null
}
