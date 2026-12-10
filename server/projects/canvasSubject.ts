import type { Database } from 'bun:sqlite'
import { LIMITS, epicPartsOf, spaceAgrees } from 'kehikot-module-protocol'
import { partIdsIn } from '../../src/shared/parts.ts'
import { deepSpace, heldSpaceOf } from '../../src/shared/spaces.ts'
import { heldPlace, placeOfHeld, positional } from '../../src/shared/spaceHeld.ts'
import { spaceTree } from './spaces.ts'
/* The one rule for when a write leaves "All epics", shared with the page. */
import { scopeAfter } from '../../src/shared/subject.ts'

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

/** An epic slug as it arrives, trimmed and bounded. */
function subject(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim().slice(0, 80)
  return trimmed || null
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
