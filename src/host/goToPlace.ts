import { nodeAt, placeIsRoot, type SpaceNode } from 'kehikot-module-protocol'

import type { Place } from '../shared/inbox.ts'
import { spacePathNow } from '../shared/spaces.ts'
import { spaceOfNamed } from '../shared/spaceAddress.ts'
import { positional } from '../shared/spaceHeld.ts'
import { isHostEntry, moduleSaid } from '../shared/hostIds.ts'
import { TRACKER_NOTICES_MODULE } from '../shared/trackerNotices.ts'

/**
 * Where pressing an Inbox item takes the person: the steps from where they are
 * to where the item happened, decided here and carried out by the page
 * (`useGoToPlace`) with the same functions the project, kehikko and epic
 * pickers use.
 *
 * An item's place is an epic slug, the parts it is about, and a kehikko KEY.
 * The order is the order a person would go in: project, kehikko, epic and
 * parts, then the module's container is lit on that kehikko. A step already
 * true is left out, so an item of the open kehikko and epic only lights its
 * container.
 *
 * Never a container somewhere else instead (#561), one rule for every module:
 *  - an item with no place (or one whose place did not resolve when it was
 *    reported, held without it) goes nowhere: its place is unknown, nothing is
 *    lit or opened, and `note` says so;
 *  - a place's space is gone to by its whole path (`space`, at any depth), and
 *    a space the project does not have stops the go before anything is lit;
 *  - with a kehikko named, that kehikko; with none, the kehikko open — never
 *    another one because the module happens to be on it;
 *  - the module's container is lit (and told which item) only on that kehikko,
 *    in that space. Where it is not there, `note` says why it stopped.
 */

/** A kehikko of the item's project, as far as going there needs. */
export interface KehikkoAt {
  key: string
  name: string
  /** The modules placed on it. */
  modules: readonly string[]
}

/** Where the person is now. */
export interface Here {
  project: number | null
  epic: string | null
  parts: readonly string[]
  /** The open kehikko's key. */
  kehikko: string | null
  /** The open space by its path of ids, when it is deeper than epic and parts say. */
  space?: readonly string[]
  /** `'project'`: the person stands in Root, the whole project. */
  scope?: 'epic' | 'project'
}

/** What is known of the project the item belongs to. */
export interface Target {
  project: number
  kehikot: readonly KehikkoAt[]
  /** Its epics' slugs, or null while they are not read (another project's are read on arrival). */
  epics: readonly string[] | null
  /** Its tree of spaces, when read: a space said by its path is found where it is now (`spacePathNow`). */
  tree?: readonly SpaceNode[] | null
}

export type GoStep =
  | { kind: 'project'; project: number }
  | { kind: 'kehikko'; key: string }
  /** The place's space: its epic and parts, and its whole path (`space`, first id the epic; `[]` and no epic for Root). */
  | { kind: 'epic'; epic: string | null; parts: string[]; space?: string[] }
  | { kind: 'highlight'; module: string }
  /** Pick these refs as the project's selection, after any move (a new epic clears it). */
  | { kind: 'pick'; refs: string[] }
  /** No kehikko here takes a picked ref: show the item's page instead (a module that shows pages, or the person's browser). */
  | { kind: 'outside' }

/** The reaction that makes a kehikko the place to pick a ref on: a module on it reacts to what is picked. */
export const PICKS = 'selection'

export interface GoPlan {
  steps: GoStep[]
  /** A short line for the person when the plan stops short of the container, or the item named no place. */
  note: string | null
}

/** An item that names no place it can be gone to (#561). */
export const placeUnknown = (who: string): string => `${who} did not say which space this is in, so its place is unknown and nothing was opened.`
const NO_EPIC = 'No space of this project names it.'

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((one) => b.includes(one))

/**
 * The steps from `here` to the place of an item of `module`, in `target`'s project.
 *
 * A tracker notice (the host's own, on no kehikko) is about a ref, so it goes where that ref can be
 * looked at: a kehikko of the project with a module that reacts to what is picked (`reactsOf`
 * answers a module's manifest `reacts`; never chosen by a module's name) — this one first — and
 * picks the ref there. With none, `outside`: the page offers the item's page through the host's
 * own way of showing an address.
 */
export function planGo(
  item: { module: string; origin?: string; name?: string; action?: string; place?: Place; refs?: readonly string[] },
  here: Here,
  target: Target,
  reactsOf?: (module: string) => readonly string[] | undefined,
): GoPlan {
  const who = moduleSaid(item.module, item.name)
  const place = item.place
  const steps: GoStep[] = []
  const elsewhere = target.project !== here.project
  if (elsewhere) steps.push({ kind: 'project', project: target.project })
  /* After a project switch nothing of `here` holds: every step is needed. */
  const at: Here = elsewhere ? { project: target.project, epic: null, parts: [], kehikko: null } : here

  /* The host's own tracker notices are on no kehikko: they go to the epic naming the ref, and light nothing. */
  const own = isHostEntry(item) && item.module === TRACKER_NOTICES_MODULE
  if (own) return planNotice(item, at, target, steps, reactsOf)
  /* A space to go to: Root (`space: []`), or the place's epic with its parts or its whole path. No space, no go: never a guess. */
  const root = placeIsRoot(place)
  if (!place || (!root && place.epic === undefined)) return { steps: [], note: placeUnknown(who) }
  const goneSaid = (what: string): GoPlan => ({ steps: [], note: `This project has no space ${what} any more, so the place of ${who}’s item is unknown and nothing was opened.` })
  /* A space said by its path: where it is now, after any move — the same rule the server checked it by. */
  const said = place.space && place.space.length && place.space[0] === place.epic ? place.space : null
  const found = root ? null : placeInTree(place as Place & { epic: string }, said, target)
  if (found === false) return goneSaid(place.epic!)

  const notes: string[] = []
  const space = said ? spacePathNow(said, place, target.tree) : found
  if (said && space === null) return goneSaid(said.join('/'))
  const ids = root ? [] : space
  const epic = ids ? (ids[0] ?? null) : place.epic!
  const parts = ids ? ids.slice(1, 2) : [...new Set(place.parts ?? [])]
  const atIds = at.scope === 'project' ? [] : (at.space ?? [at.epic, ...at.parts].filter((one): one is string => Boolean(one)))
  const there = ids !== null ? atIds.join('/') === ids.join('/') && (ids.length > 0 || at.scope === 'project') : epic === at.epic && sameSet(parts, at.parts)
  const epicStep: GoStep | null = there ? null : { kind: 'epic', epic, parts, ...(ids ? { space: [...ids] } : {}) }

  /* The kehikko it names, else the one open: the module is lit only there. */
  let lit: KehikkoAt | null = null
  if (place.kehikko !== undefined) {
    const kehikko = target.kehikot.find((one) => one.key === place.kehikko) ?? null
    if (kehikko === null) {
      notes.push(`The kehikko ${who} spoke from is gone, so nothing is lit.`)
    } else {
      if (kehikko.key !== at.kehikko) steps.push({ kind: 'kehikko', key: kehikko.key })
      if (kehikko.modules.includes(item.module)) lit = kehikko
      else notes.push(`${who} is not on ${kehikko.name} any more, so nothing is lit.`)
    }
  } else {
    const open = target.kehikot.find((one) => one.key === at.kehikko) ?? null
    if (open?.modules.includes(item.module)) lit = open
    else notes.push(`${who} is not on ${open ? open.name : 'the kehikko open'}, so nothing is lit.`)
  }
  if (epicStep) steps.push(epicStep)
  if (lit) steps.push({ kind: 'highlight', module: item.module })
  return { steps, note: notes.length ? notes.join(' ') : null }
}

/**
 * Whether the space a place names is there, and its path when that is not what its epic and parts say by position:
 * the tree's to say, at any depth — an epic record is not needed (a space moved up from a part has none). Its epic and
 * parts, held or by position, find it. A place said by its path is `spacePathNow`'s. Without the tree, by the epics
 * read. `false`: no such space.
 */
function placeInTree(place: Place & { epic: string }, said: readonly string[] | null, target: Target): string[] | null | false {
  const tree = target.tree && target.tree.length ? target.tree : null
  if (!tree) return target.epics !== null && !target.epics.includes(place.epic) ? false : null
  if (said) return null
  const named = spaceOfNamed(tree, place.epic, [...new Set(place.parts ?? [])])
  if (named) return positional(tree, named.ids) ? null : named.ids
  return nodeAt(tree, [place.epic]) ? null : false
}

/** A tracker notice: the kehikko that takes a picked ref, its epic when one names it, and the pick. */
function planNotice(
  item: { action?: string; place?: Place; refs?: readonly string[] },
  at: Here,
  target: Target,
  steps: GoStep[],
  reactsOf?: (module: string) => readonly string[] | undefined,
): GoPlan {
  const ref = item.refs?.[0]
  const notes: string[] = []
  /*
   * A ref no epic names: no kehikko shows it — every module there narrows to an epic — so picking it
   * would lead nowhere. It goes to the change itself: a module here that shows pages, else the
   * person's browser (`outsideHow`).
   */
  if (ref !== undefined && item.place?.epic === undefined) {
    steps.push({ kind: 'outside' })
    return { steps, note: null }
  }
  // The secondary destination of a review is the space itself, even without a picker or conversation.
  if (item.place?.space?.length) {
    const space = spacePathNow(item.place.space, item.place, target.tree)
    if (!space) return { steps: [], note: NO_EPIC }
    const here = at.space ?? [at.epic, ...at.parts]
    if (here.join('/') !== space.join('/')) steps.push({ kind: 'epic', epic: space[0]!, parts: space.slice(1, 2), space })
    if (item.action === 'review') return { steps, note: null }
  }
  const takes = (one: KehikkoAt) => one.modules.some((module) => reactsOf?.(module)?.includes(PICKS) === true)
  const pickers = ref !== undefined && reactsOf ? target.kehikot.filter(takes) : []
  const on = pickers.find((one) => one.key === at.kehikko) ?? pickers[0] ?? null
  if (on && on.key !== at.kehikko) steps.push({ kind: 'kehikko', key: on.key })
  const epic = item.place?.epic
  if (epic !== undefined && !item.place?.space?.length) {
    if (target.epics !== null && !target.epics.includes(epic)) notes.push(`This project has no space ${epic} any more.`)
    else if (epic !== at.epic) steps.push({ kind: 'epic', epic, parts: [] })
  }
  if (on && ref !== undefined) steps.push({ kind: 'pick', refs: [ref] })
  else if (ref !== undefined) steps.push({ kind: 'outside' })
  else if (epic === undefined) notes.push(NO_EPIC)
  return { steps, note: notes.length ? notes.join(' ') : null }
}

/**
 * Where a notice's page goes when its step is `outside`: into a module on the open kehikko that shows
 * pages (`readers`), else straight to the person's browser when the address may open there — the
 * person pressed Open on it, so it is not offered a second time — else the offer.
 */
export function outsideHow(readers: readonly string[], url: string, opensOutside: (url: string) => boolean): 'reader' | 'browser' | 'offer' {
  if (readers.length > 0) return 'reader'
  return opensOutside(url) ? 'browser' : 'offer'
}
