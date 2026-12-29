import { moveBeside } from './moveBeside.ts'
import { epicPartsOf, nodeAt, spaceFromEpicParts, spaceIdsById, type SpaceNode } from 'kehikot-module-protocol'
import { z } from 'zod'

import type { Place } from './jump.ts'
import { placeOfHeld } from './spaceHeld.ts'
import { ROOT_SPACE_NAME } from './spaces.ts'

/**
 * Pinned places: the person's own quick way back to a place.
 *
 * The person's words: "Next to the Project > Epic > Parts > Kehikko would be
 * pinned instances for quick access. Make it so users can also unpin from that
 * dropdown, and put next to it the pin-this-kehikko button."
 *
 * A PLACE is what the bar's breadcrumb shows: a project, a kehikko of it, an
 * epic (or "All epics") and the parts picked in it. A pin remembers one, and
 * picking it goes there the way the person's own pickers go (`goPlace` in
 * `App.tsx`, the path an agent's `jump` and Go back take too), including into
 * another project with the calm switch.
 *
 * Pins are this person's on this machine and span projects, so they live in
 * `frame.sqlite` (`server/projects/pinnedPlaces.ts`), never in a project. Only the page
 * pins, unpins and orders them (`POST /host/pinned-places`, `PAGE_ONLY`); an
 * agent reads them in `my_place` and can `jump` to one when asked, and no
 * door tool changes them.
 *
 * Everything that decides is here, pure, and shared by the server (what a
 * stored pin resolves to now) and the page (the label, whether the place on
 * screen is pinned, the order after a move). `test/pinned-places.test.ts` is
 * its table.
 *
 * ## A pin follows its space
 *
 * A pin names a space by its path of ids, and a space keeps its id when it is
 * renamed or moved (under another space, to the top, at any depth). So a pin
 * is resolved against the project's tree of spaces as it stands now
 * (`spaceTreeView`): its own path while the tree has it, else the one space
 * with its last id wherever that now sits, and the store writes the new place
 * back. A space is gone only when no space of that tree has its id. Never by
 * the list of epic records: a space moved up from a part has none, and was
 * said to be gone while it could be opened.
 *
 * A pin that cannot be gone to says why, and offers the nearest place that
 * still stands (`instead`: the space it was in, the project's Root, or the
 * space without its kehikko); the person repins there with one press, or
 * unpins it.
 */

/** The most pins kept. More than anyone scans in a menu; a cap so a loop cannot fill the database. */
export const PINNED_MAX = 50

/** Where a pin goes. `scope: 'project'` is "All epics": then `epic` is null and `parts` empty. */
export interface PinTarget {
  project: number
  /** The kehikko's key; null when the place had none open. */
  kehikko: string | null
  epic: string | null
  scope: 'epic' | 'project'
  parts: string[]
  /** The space's path of ids, only when it is deeper than epic and parts say (more than two levels). */
  space?: string[]
}

/** The names a pin was made with, kept so a pin whose things are gone can still say what it was. */
export interface PinNames {
  project: string
  kehikko: string | null
  epic: string | null
  /** Each part's heading, by id. */
  parts: Record<string, string>
  /** The name of each space on a deeper path, by id. */
  spaces?: Record<string, string>
}

/** One pin as the page and the door read it. */
export interface PinnedPlace {
  id: number
  /** Where picking it goes now: a part that is gone is left out. */
  target: PinTarget
  /** "Shop › web › checkout · Wide". Text, never markup. */
  label: string
  /**
   * The same label in its pieces, for the row the space picker draws (`SpaceRow`): the names above the space
   * (the project first), the space's own name (Root for the project), and the kehikko's name (null for none).
   * Absent from an older host's answer: then the row says the label whole.
   */
  crumbs?: PinCrumbs
  /** Why it cannot be gone to (project, kehikko, epic or every part gone), or null. Greyed, and still unpinnable. */
  stale: string | null
  /** A sentence when some parts are gone and the rest are kept, or null. */
  note: string | null
  /** For a stale pin, the nearest place that still stands, to pin instead; null when there is none. */
  instead?: { target: PinTarget; label: string } | null
}

/** The words. Text only; no module and no vendor. */
export const PINNED_SAYS = {
  menu: 'Pinned places',
  pin: 'Pin this place',
  unpin: 'Unpin this place',
  unpinRow: (label: string) => `Unpin ${label}`,
  /** The key that unpins a row, drawn as keys are: never the word for deleting, as unpinning deletes nothing. */
  unpinKey: '⌫ / Del',
  instead: (label: string) => `Pin ${label} instead`,
  upRow: (label: string) => `Move ${label} up`,
  downRow: (label: string) => `Move ${label} down`,
  noEpic: 'no space',
  projectGone: (name: string) => `${name} is no longer a project here.`,
  folderGone: (name: string) => `The folder of ${name} is gone.`,
  kehikkoGone: (name: string) => `The kehikko ${name} is gone.`,
  epicGone: (name: string) => `The space ${name} is gone.`,
  allPartsGone: (names: readonly string[]) => `${listed(names)} ${names.length === 1 ? 'is' : 'are'} gone from the space.`,
  somePartsGone: (names: readonly string[]) =>
    `${listed(names)} ${names.length === 1 ? 'is' : 'are'} gone from the space; the rest are kept.`,
  noPlace: 'Open a project to pin a place.',
} as const

function listed(names: readonly string[]): string {
  if (names.length <= 1) return names.join('')
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

/** The shortcut that pins or unpins the place on screen: Alt+Shift+P (by `code`). Alt+Shift+N is the Inbox's. */
export const PIN_CHORD = { code: 'KeyP', said: 'Alt+Shift+P', aria: 'Alt+Shift+P' } as const

/** Whether a key press is the pin chord. */
export function isPinChord(event: { altKey: boolean; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean; code: string }): boolean {
  return event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && event.code === PIN_CHORD.code
}

const SEP = ' › '

/** The space a target names, by its path of ids, and the children picked in it (several parts). `[]` for Root. */
export function spaceOf(target: Pick<PinTarget, 'scope' | 'epic' | 'parts' | 'space'>): { ids: string[]; picked: string[] } {
  if (target.scope === 'project' || target.epic === null) return { ids: [], picked: [] }
  if (target.space && target.space.length > 2) return { ids: [...target.space], picked: [] }
  return spaceFromEpicParts(target.epic, target.parts) ?? { ids: [target.epic], picked: [...target.parts] }
}

/** The target of a space at a path (and children picked in it), spelled as a place spells it. */
function targetAt(project: number, kehikko: string | null, ids: readonly string[], picked: readonly string[] = []): PinTarget {
  if (!ids.length) return { project, kehikko, epic: null, scope: 'project', parts: [] }
  const { epic, parts } = epicPartsOf({ path: ids.map((id) => ({ id })), picked: [...picked] })
  return normalTarget({ project, kehikko, epic, scope: 'epic', parts, ...(ids.length > 2 ? { space: [...ids] } : {}) })
}

/** A pin's label in pieces: the names above its space (the project first), the space's own, and its kehikko's. */
export interface PinCrumbs {
  above: string[]
  name: string
  kehikko: string | null
}

/** The pieces of a place's label, from its names. */
export function crumbsOf(target: Pick<PinTarget, 'scope' | 'epic' | 'parts' | 'kehikko' | 'space'>, names: PinNames): PinCrumbs {
  const crumbs = [names.project]
  /* The whole project is its root space, called Root: the project's name (a pin may be in any project), then Root. */
  const { ids, picked } = spaceOf(target)
  if (ids.length) {
    ids.forEach((id, i) => crumbs.push((i === 0 ? names.epic : i === 1 ? names.parts[id] : undefined) ?? names.spaces?.[id] ?? id))
    if (picked.length) crumbs.push(picked.map((id) => names.parts[id] ?? id).join(', '))
  } else crumbs.push(ROOT_SPACE_NAME)
  return { above: crumbs.slice(0, -1), name: crumbs[crumbs.length - 1]!, kehikko: target.kehikko === null ? null : (names.kehikko ?? target.kehikko) }
}

/** The label of a place, from its names: "Shop › web › checkout, results · Wide". */
export function labelOf(target: Pick<PinTarget, 'scope' | 'epic' | 'parts' | 'kehikko' | 'space'>, names: PinNames): string {
  const { above, name, kehikko } = crumbsOf(target, names)
  return `${[...above, name].join(SEP)}${kehikko === null ? '' : ` · ${kehikko}`}`
}

const sorted = (parts: readonly string[]) => [...new Set(parts)].sort()

/** A target in its one spelling: parts unique and sorted, none on "All epics" or with no epic; a path only when deeper than epic and parts say. */
export function normalTarget(target: PinTarget): PinTarget {
  const all = target.scope === 'project'
  const deep = !all && target.epic !== null && target.space && target.space.length > 2 && target.space[0] === target.epic ? [...target.space] : null
  return {
    project: target.project,
    kehikko: target.kehikko,
    epic: all ? null : target.epic,
    scope: all ? 'project' : 'epic',
    parts: all || target.epic === null ? [] : sorted(target.parts),
    ...(deep ? { space: deep } : {}),
  }
}

/** Whether two targets are the same place. */
export function sameTarget(a: PinTarget, b: PinTarget): boolean {
  const x = normalTarget(a)
  const y = normalTarget(b)
  return (
    x.project === y.project &&
    x.kehikko === y.kehikko &&
    x.scope === y.scope &&
    x.epic === y.epic &&
    x.parts.join('+') === y.parts.join('+') &&
    (x.space ?? []).join('/') === (y.space ?? []).join('/')
  )
}

/** The place on screen as a pin's target, or null with no project open. */
export function targetOf(place: Place | null): PinTarget | null {
  if (!place) return null
  return normalTarget({
    project: place.project,
    kehikko: place.kehikko,
    epic: place.epic,
    scope: place.scope === 'project' ? 'project' : 'epic',
    parts: place.parts,
    ...(place.space && place.space.length > 2 ? { space: [...place.space] } : {}),
  })
}

/** Where a pin takes the person, as `goPlace` takes it: no step. */
export function placeOf(target: PinTarget): Place {
  return {
    project: target.project,
    kehikko: target.kehikko,
    epic: target.epic,
    ...(target.scope === 'project' ? { scope: 'project' as const } : {}),
    parts: [...target.parts],
    ...(target.space ? { space: [...target.space] } : {}),
    step: null,
  }
}

/** The pin of the place on screen, or null when it is not pinned. */
export function pinnedHere(pins: readonly PinnedPlace[], here: PinTarget | null): PinnedPlace | null {
  if (!here) return null
  return pins.find((pin) => sameTarget(pin.target, here)) ?? null
}

/** The order after moving one pin by one row (`by` -1 up, 1 down); the same order at an end. */
export function movedBy(ids: readonly number[], id: number, by: -1 | 1): number[] {
  const from = ids.indexOf(id)
  const to = from + by
  if (from < 0 || to < 0 || to >= ids.length) return [...ids]
  const out = [...ids]
  ;[out[from], out[to]] = [out[to]!, out[from]!]
  return out
}

/** The order after dragging one pin onto the row of another: it takes that row, the rest shift. */
export function movedOnto(ids: readonly number[], id: number, onto: number): number[] {
  const from = ids.indexOf(id)
  const to = ids.indexOf(onto)
  if (from < 0 || to < 0 || from === to) return [...ids]
  return moveBeside(ids, id, onto, from < to)
}

/** What is known about the place a stored pin names, now. Null for what is not there. */
export interface PinFacts {
  /** The project, or null when no project of this host has that id (or permanent id). */
  project: { id: number; name: string; missing: boolean } | null
  /** The project's kehikot, by key. */
  kehikot: ReadonlyMap<string, string>
  /**
   * The project's tree of spaces as it stands now, deleted ones left out; null when it cannot be read. A tree
   * that cannot be read says nothing is gone: only a tree that was read and has no such id does.
   */
  tree: readonly SpaceNode[] | null
}

/** A pin as stored. */
export interface StoredPin {
  id: number
  target: PinTarget
  names: PinNames
}

/**
 * Where a path of ids stands in the tree now: its own path while the tree has it; else the one space with
 * its last id (ids are unique in a project), wherever it was moved; else, for a pin that kept no path, the
 * space holding its epic and part (`placeOfHeld`). Null when no space of the tree is it. Pure.
 */
function located(tree: readonly SpaceNode[], ids: readonly string[], target: PinTarget): string[] | null {
  if (!ids.length) return []
  if (nodeAt(tree, ids)) return [...ids]
  const byId = spaceIdsById(tree, ids.at(-1)!)
  if (byId) return byId
  if (!target.space) {
    const held = placeOfHeld(tree, target.epic, target.parts)
    if (held && nodeAt(tree, held.ids) && held.ids.at(-1) === ids.at(-1)) return held.ids
  }
  return null
}

/** The names along a path of the tree, as a pin keeps them. */
function namesAlong(tree: readonly SpaceNode[], ids: readonly string[], picked: readonly string[], names: PinNames): void {
  const spaces: Record<string, string> = { ...(names.spaces ?? {}) }
  ids.forEach((id, i) => {
    const node = nodeAt(tree, ids.slice(0, i + 1))
    if (!node) return
    if (i === 0) names.epic = node.name
    else if (i === 1) names.parts[id] = node.name
    if (i >= 2) spaces[id] = node.name
    if (i === ids.length - 1)
      for (const child of node.children) if (picked.includes(child.id)) names.parts[child.id] = child.name
  })
  if (Object.keys(spaces).length) names.spaces = spaces
}

/** What a stored pin is now, and the pin as it should be stored when its space moved or was renamed (else null). */
export function followPin(stored: StoredPin, facts: PinFacts): { place: PinnedPlace; follow: StoredPin | null } {
  const t = normalTarget(stored.target)
  const names: PinNames = { ...stored.names, parts: { ...stored.names.parts }, ...(stored.names.spaces ? { spaces: { ...stored.names.spaces } } : {}) }
  /* `keep`: what is stored from now on — the place as it now stands, with every part it named, gone or not. */
  let keep: PinTarget = t
  const out = (target: PinTarget, stale: string | null, note: string | null, instead: PinTarget | null = null): { place: PinnedPlace; follow: StoredPin | null } => {
    const place: PinnedPlace = {
      id: stored.id,
      target,
      /* A pin with some parts gone is still named by every part it was made with (the note says which are gone). */
      label: labelOf(note ? keep : target, names),
      crumbs: crumbsOf(note ? keep : target, names),
      stale,
      note,
      ...(stale ? { instead: instead ? { target: instead, label: labelOf(instead, names) } : null } : {}),
    }
    /* Written back only when the place moved, or a name it says changed. */
    const changed = !sameTarget(keep, stored.target) || JSON.stringify(names) !== JSON.stringify(stored.names)
    return { place, follow: facts.project && changed ? { id: stored.id, target: keep, names } : null }
  }
  if (!facts.project) return out(t, PINNED_SAYS.projectGone(names.project), null)
  names.project = facts.project.name
  const project = facts.project.id
  const at = { ...t, project }
  keep = at
  if (t.kehikko !== null) {
    const kehikko = facts.kehikot.get(t.kehikko)
    if (kehikko !== undefined) names.kehikko = kehikko
  }
  if (facts.project.missing) return out(at, PINNED_SAYS.folderGone(names.project), null)

  const { ids, picked } = spaceOf(t)
  const tree = facts.tree
  /* Unread: nothing is said gone, and the pin goes where it said. */
  const now = tree ? located(tree, ids, t) : ids
  if (tree && now) namesAlong(tree, now, picked, names)
  const kehikkoGone = t.kehikko !== null && !facts.kehikot.has(t.kehikko)

  if (!now) {
    let nearest: string[] = ids.slice(0, -1)
    while (nearest.length && !nodeAt(tree!, nearest)) nearest = nearest.slice(0, -1)
    if (nearest.length) namesAlong(tree!, nearest, [], names)
    const instead = targetAt(project, kehikkoGone ? null : t.kehikko, nearest)
    const leaf = ids.at(-1)!
    const leafName = (ids.length === 1 ? names.epic : ids.length === 2 ? names.parts[leaf] : names.spaces?.[leaf]) ?? leaf
    return out(at, PINNED_SAYS.epicGone(leafName), null, instead)
  }
  keep = targetAt(project, t.kehikko, now, picked)
  const gone = tree && picked.length ? picked.filter((id) => !nodeAt(tree, [...now, id])) : []
  const target = targetAt(project, t.kehikko, now, picked.filter((id) => !gone.includes(id)))
  if (kehikkoGone) return out(target, PINNED_SAYS.kehikkoGone(names.kehikko ?? t.kehikko!), null, { ...target, kehikko: null })
  if (!gone.length) return out(target, null, null)
  const goneNames = gone.map((id) => names.parts[id] ?? id)
  if (gone.length === picked.length) return out(target, PINNED_SAYS.allPartsGone(goneNames), null, targetAt(project, t.kehikko, now))
  return out(target, null, PINNED_SAYS.somePartsGone(goneNames))
}

/* ---- The wire ---- */

export const targetSchema = z
  .object({
    project: z.number().int().positive(),
    kehikko: z.string().min(1).max(200).nullable(),
    epic: z.string().min(1).max(200).nullable(),
    scope: z.enum(['epic', 'project']),
    parts: z.array(z.string().min(1).max(200)).max(64),
    space: z.array(z.string().min(1).max(200)).max(64).optional(),
  })
  .strict()


export const pinnedPlaceSchema = z.object({
  id: z.number(),
  target: targetSchema,
  label: z.string(),
  crumbs: z.object({ above: z.array(z.string()), name: z.string(), kehikko: z.string().nullable() }).optional(),
  stale: z.string().nullable(),
  note: z.string().nullable(),
  instead: z.object({ target: targetSchema, label: z.string() }).nullable().optional(),
})

/** The pins as lines for an agent: read-only, with what `jump` takes to go to each. */
export function pinnedWords(pins: readonly PinnedPlace[], projectOf: (id: number) => string | null): string {
  if (!pins.length) return 'The person has pinned no places.'
  const lines = pins.map((pin, i) => {
    const t = pin.target
    const go = [
      `project: ${JSON.stringify(projectOf(t.project) ?? String(t.project))}`,
      t.kehikko !== null ? `kehikko: ${JSON.stringify(t.kehikko)}` : null,
      t.epic !== null ? `epic: ${JSON.stringify(t.epic)}` : null,
      t.epic !== null ? `parts: ${JSON.stringify(t.parts)}` : null,
      t.space ? `space: ${JSON.stringify(t.space)}` : null,
    ].filter(Boolean)
    const state = pin.stale ? ` — cannot be gone to: ${pin.stale}` : pin.note ? ` — ${pin.note}` : ''
    const how = pin.stale || t.scope === 'project' ? '' : ` (jump { ${go.join(', ')} })`
    return `${i + 1}. ${pin.label}${state}${how}`
  })
  return [
    'The person’s pinned places (theirs; read-only — jump to one only when they ask, and never pin or unpin):',
    ...lines,
  ].join('\n')
}
