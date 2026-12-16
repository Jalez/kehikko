import type { SpaceNode } from 'kehikot-module-protocol'

import { relocate } from './spaceHeld.ts'
import { placeSpaceKey } from './spaceKehikot.ts'
import { ROOT_SPACE_NAME } from './spaces.ts'

/**
 * An agent jumping the person's view, and the walk to a step.
 *
 * ## The jump (#208)
 *
 * The person asked for an agent to be able to jump them to another epic,
 * part, project or kehikko. So the host's door has `jump { project?,
 * kehikko?, epic?, parts?, step? }` (`server/mcp/mcp.ts`), and this file holds
 * every rule the page keeps when it carries one out. What is left out stays
 * where the person is: a jump naming only a step turns the kehikko to that
 * step and moves nothing else; one naming only parts picks them in the epic
 * that is open; one naming another project goes there as the person's own
 * switch does (`onProject`, the calm switch) and then to the kehikko, epic
 * and parts in it, exactly as a module's 2.28 `view.goto { project }` does.
 *
 * Bounds, which are what keep the view the person's:
 *
 *  - It acts on the page on screen. No page, nothing moves.
 *  - It is marked: "Jumped here by an agent" on the kehikko, and **Go back**
 *    puts back exactly where the person was — project, kehikko, epic (or all
 *    epics), parts and step. Go back is the page's Back (`host/placeHistory.ts`):
 *    every jump is one step of the page's history, so one press undoes one
 *    jump, and two jumps in a row are undone by two. The way back is the
 *    history's, never a copy of it in the mark.
 *  - It is paced: jumps are at least `JUMP_MIN_INTERVAL_MS` apart (the server
 *    holds it), and a jump to where the person already is is ignored
 *    (`planJump`).
 *  - It changes nothing but the view: no arrangement, no data, and not the
 *    conversation's own place (`my_place`), which stays what it was recorded
 *    as until somebody calls `set_my_place`.
 *
 * ## The walk to a step
 *
 * A step is a place on a module's own page — a step's card, a section of a
 * document — and the host has no page with anchors of its own. What it has is
 * the walk: `kehikot.goto { epic, step }`, posted to a framed module, which
 * answers whether it found that step. Turning the kehikko to a step is walking
 * every container on it there and hearing who found it; a module that does
 * not follow a walk answers "not found" (its client's backstop does it), so
 * "the containers that follow `kehikot.goto`" are the ones that said found.
 * A module's `view.goto { epic, step }` — a person's press on a step in a
 * module that shows steps — walks every OTHER container the same way.
 *
 * The mark is the page's alone, like a fold's (`folds.ts`): never stored, gone
 * with a reload, with Go back, or once the person is somewhere else.
 *
 * ## A go from the Inbox leaves the same mark
 *
 * Every go from the Inbox — a row, "Go to next", Alt+Shift+N, an offer's "Take
 * me there" — moves at once and leaves this mark too, saying where the person
 * came from (`goMark`). One mark, never two. The rules that differ from a jump:
 *
 *  - A go that lands where the person already is (the same view, step and
 *    picks) leaves none, and a mark that stood stays.
 *  - A go made while a mark stands REPLACES it: Go back is to where the person
 *    was before THAT go, which is what they saw last — the history's step
 *    before, as for a jump.
 *  - A move the person makes themselves (a picker, a pinned place, a module's
 *    press) leaves none, and takes a standing one away. It is a step of the
 *    history all the same: Back goes back over it.
 */


/** The least time between two agents' jumps. Long enough to read what arrived, short enough to follow a conversation. */
export const JUMP_MIN_INTERVAL_MS = 2500

/** Who signs a jump. The fold mark's word: `SIGNED` in `server/mcp/mcp.ts`. */
export const JUMP_SIGNED = 'an agent'

/** Where the person is: what a jump moves, and what Go back restores. */
export interface Place {
  project: number
  /** The kehikko's key; null when the page has none open. */
  kehikko: string | null
  epic: string | null
  /** `'project'` is "All epics": then `epic` is null and that is not "no epic". */
  scope?: 'epic' | 'project'
  parts: string[]
  /** The space by its path of ids, when it is deeper than epic and parts say (protocol 2.89.0). */
  space?: string[]
  /** The children picked in `space`, when there are several. Restored by Go back; not part of where a view is. */
  spacePicked?: string[]
  /** The refs picked, restored by Go back. Not part of where a view is (`sameView`). */
  selection?: string[]
  /** The step the kehikko was last turned to on this epic, or null. */
  step: number | null
}

/** What an agent asked for. Anything left out is where the person is. */
export interface JumpAsk {
  project?: number
  kehikko?: string
  epic?: string
  parts?: string[]
  /** A space deeper than a part, by its path of ids; its first id is `epic`. `[]` is Root, the whole project, with no epic. */
  space?: string[]
  step?: number
  /** The step's title, when the server could read it, for the mark. */
  title?: string
}

/** What the page knows when an agent's jump comes in. */
export interface JumpFacts {
  projects: readonly { id: number; name: string; missing?: boolean }[]
  /** The kehikot of a project, by key. */
  kehikotOf(project: number): readonly { key: string; name: string }[]
  /** What a project is about now: where a jump into it lands when it names no epic. */
  subjectOf(project: number): { epic: string | null; scope?: 'epic' | 'project'; parts: readonly string[] }
  /**
   * The key of the kehikko last looked at in a place's space, when it is still one of its project's
   * (`shared/spaceKehikot.ts`); null for none. A jump naming no kehikko into another space, or another
   * project, opens it.
   */
  remembered?(place: Omit<Place, 'kehikko' | 'step'>): string | null
}

export type JumpPlan = { kind: 'go'; target: Place } | { kind: 'ignored'; why: string } | { kind: 'refused'; why: string }

const sameParts = (a: readonly string[], b: readonly string[]) => [...a].sort().join('+') === [...b].sort().join('+')

/** Whether two places are the same, step aside. */
export function sameView(a: Place, b: Place): boolean {
  return (
    a.project === b.project
    && a.kehikko === b.kehikko
    && (a.scope === 'project') === (b.scope === 'project')
    && a.epic === b.epic
    && sameParts(a.parts, b.parts)
    && (a.space ?? []).join('/') === (b.space ?? []).join('/')
  )
}

/**
 * Whether two places show the same view, by the project's tree: the same space however it is said — by its path, by
 * its position, or by the epic and part it holds (a space moved up from a part is said as that part on screen, and
 * as its own id by a pin). Without a tree, `sameView`.
 */
export function sameViewIn(tree: readonly SpaceNode[], a: Place, b: Place): boolean {
  if (sameView(a, b)) return true
  if (!tree.length || a.project !== b.project || a.kehikko !== b.kehikko || (a.scope === 'project') !== (b.scope === 'project')) return false
  if (a.scope === 'project' || a.epic === null || b.epic === null) return false
  const at = (one: Place) => relocate(tree, { epic: one.epic, parts: one.parts, space: one.space ?? null })
  const x = at(a)
  const y = at(b)
  return !!x && !!y && x.ids.join('/') === y.ids.join('/') && sameParts(x.picked, y.picked)
}

/**
 * Where an agent's jump lands, from where the person is: each thing asked for
 * replaces what is there, and the rest stays. Into another project, what is
 * not named is where that project is (its epic and parts; its own kehikko).
 * The server resolved names and checked existence; this checks again against
 * what the page holds, and never guesses.
 */
export function planJump(ask: JumpAsk, now: Place, facts: JumpFacts): JumpPlan {
  const project = ask.project ?? now.project
  const held = facts.projects.find((one) => one.id === project)
  if (!held) return { kind: 'refused', why: 'This page does not hold that project, so nothing moved.' }
  if (held.missing) return { kind: 'refused', why: `The folder of ${held.name} is gone, so nothing moved.` }
  const away = project !== now.project
  if (ask.kehikko !== undefined && !facts.kehikotOf(project).some((one) => one.key === ask.kehikko)) {
    return { kind: 'refused', why: `${held.name} has no such kehikko on this page, so nothing moved.` }
  }
  const there = away ? facts.subjectOf(project) : { epic: now.epic, scope: now.scope, parts: now.parts }
  /* Root, asked as `space: []`, is the whole project: "All spaces", the same place the person's picker calls Root. */
  const root = ask.space !== undefined && ask.space.length === 0
  const scope: 'epic' | 'project' = root ? 'project' : ask.epic !== undefined ? 'epic' : there.scope === 'project' ? 'project' : 'epic'
  const epic = root ? null : (ask.epic ?? (scope === 'project' ? null : there.epic))
  const parts = root ? [] : (ask.parts ?? (ask.epic === undefined || ask.epic === there.epic ? [...there.parts] : []))
  if ((ask.step !== undefined || ask.parts !== undefined) && epic === null) {
    return {
      kind: 'refused',
      why: `${scope === 'project' ? 'All epics are' : 'No epic is'} open there, and parts and steps are an epic's: name the epic too. Nothing moved.`,
    }
  }
  const sameEpic = !away && epic === now.epic
  const where: Omit<Place, 'kehikko' | 'step'> = {
    project,
    epic,
    ...(scope === 'project' ? { scope } : {}),
    parts: scope === 'project' ? [] : parts,
    ...(scope !== 'project' && ask.space && ask.space[0] === epic
      ? { space: [...ask.space] }
      : scope !== 'project' && ask.epic === undefined && ask.parts === undefined && !away && now.space
        ? { space: [...now.space] }
        : {}),
  }
  /* What is left out stays — but the kehikko of another space is the one last looked at there, when
     there is one (`shared/spaceKehikot.ts`); staying in the space, the kehikko stays. */
  const moves = away || placeSpaceKey(where) !== placeSpaceKey(now)
  const kehikko = ask.kehikko ?? ((moves ? facts.remembered?.(where) : null) || (away ? null : now.kehikko))
  const target: Place = {
    ...where,
    kehikko,
    step: ask.step ?? (sameEpic && kehikko === now.kehikko ? now.step : null),
  }
  /* Into another project the project picks its own kehikko: never "already there". */
  if (!away && sameView(target, now) && (ask.step === undefined || ask.step === now.step)) {
    return { kind: 'ignored', why: 'The person is already there, so nothing moved.' }
  }
  return { kind: 'go', target }
}

/**
 * What a jump left on the kehikko: where it went and who. Where the person was before it is NOT here: it is
 * the page's history, one step back (`host/placeHistory.ts`), which Go back goes to and the mark's words read.
 */
export interface JumpMark {
  to: Place
  /** The step's title, when the server could read it. Text only. */
  title?: string
  by: string
  /** Only the step changed: said as a move to the step, not a jump. */
  stepOnly: boolean
  /** The person went here on an agent's offer from the Inbox (protocol 2.87.0): `by` is whose. */
  offer?: boolean
  /** The person went here from the Inbox (a row, Next): theirs, not an agent's. */
  inbox?: boolean
  /** Only what is picked changed: the mark is about that, and goes once they pick something else. */
  pickOnly?: boolean
  /** Why the go stopped short, said in the mark so that one go is one line. Text only. */
  note?: string
}

/** What a place's things were called, kept so that a mark can say where the person was once they are gone. */
export interface PlaceNames {
  project: string
  /** The space by its path of names, or null for the root space (the whole project, or no space): it is called Root. */
  space: string | null
  kehikko: string | null
}

export interface Scroll {
  top: number
  left: number
}

/** Where the person is as a go begins: what Go back puts back, and what it is called. */
export interface Origin {
  place: Place
  names: PlaceNames
  scroll?: Scroll
}

const samePicks = (a: Place, b: Place) => sameParts(a.selection ?? [], b.selection ?? [])

/** Whether a mark still describes where the person is. Once they are elsewhere, it is no mark. */
export function markStands(mark: JumpMark | null, now: Place | null): JumpMark | null {
  if (!mark || !now) return null
  return sameView(mark.to, now) && (!mark.pickOnly || samePicks(mark.to, now)) ? mark : null
}

/** The mark an agent's jump from `now` to `to` leaves. Its way back is the history's step before. */
export function markAfter(now: Place, to: Place, title?: string, by = JUMP_SIGNED): JumpMark {
  return { to, ...(title ? { title } : {}), by, stepOnly: sameView(now, to) }
}

/**
 * The mark a go the person made from the Inbox leaves, or null when it landed where they already
 * were. `offer` is whose offer they took. An older mark is dropped.
 */
export function goMark(from: Pick<Origin, 'place'>, to: Place, said: { offer?: string; title?: string; note?: string | null } = {}): JumpMark | null {
  const back = from.place
  const still = sameView(back, to)
  const stepOnly = still && to.step !== null && back.step !== to.step
  if (still && !stepOnly && samePicks(back, to)) return null
  return {
    to,
    by: said.offer ?? '',
    stepOnly,
    ...(said.title ? { title: said.title } : {}),
    ...(said.offer !== undefined ? { offer: true } : { inbox: true }),
    ...(still && !stepOnly ? { pickOnly: true } : {}),
    ...(said.note ? { note: said.note } : {}),
  }
}

/** Where the person came from (`back`, the history's step before), in words: the project when it is another, the space, the kehikko and the step. */
export function cameFrom(back: Pick<Origin, 'place' | 'names'> | null, to: Place): string {
  if (!back) return ''
  const { names, place } = back
  const away = place.project !== to.project
  const where = [away ? names.project : '', names.space ?? ROOT_SPACE_NAME].filter(Boolean).join(' › ')
  return `You were at ${where}${names.kehikko ? ` · ${names.kehikko}` : ''}${place.step !== null ? `, step ${place.step}` : ''}.`
}

/** What is left of a way back once a project or kehikko of it is gone: the words, and how far Back still goes. */
export interface BackGone {
  words: string
  target: Place | null
}

/**
 * Null while the whole way to `back` (a step of the history) is there, from `to`, where the person is. The
 * project gone, or its folder: no way back. The kehikko gone: the rest of it.
 */
export function backGone(way: Pick<Origin, 'place'> & { names?: PlaceNames }, to: Place, facts: Pick<JumpFacts, 'projects' | 'kehikotOf'>): BackGone | null {
  const { place: back, names } = way
  const project = facts.projects.find((one) => one.id === back.project)
  if (!project) return { words: `${names?.project ?? 'The project you were in'} is no longer a project here, so there is no going back.`, target: null }
  if (project.missing) return { words: `The folder of ${project.name} is gone, so there is no going back.`, target: null }
  if (back.kehikko === null || facts.kehikotOf(back.project).some((one) => one.key === back.kehikko)) return null
  const which = names?.kehikko ? `The kehikko ${names.kehikko}` : 'The kehikko you were on'
  const rest: Place = { ...back, kehikko: null, step: null }
  if (sameView({ ...rest, kehikko: to.kehikko }, to)) return { words: `${which} is gone, so there is no going back.`, target: null }
  return { words: `${which} is gone; Go back returns to the rest.`, target: rest }
}

/** The mark's line, with where the person was (`back`, the history's step before; null: not said). Text only. */
export function jumpMarkText(mark: JumpMark, back: Pick<Origin, 'place' | 'names'> | null = null): string {
  const step = mark.to.step !== null ? `step ${mark.to.step}${mark.title ? ` (${mark.title})` : ''}` : ''
  const from = (said: string) => [said, cameFrom(back, mark.to)].filter(Boolean).join(' ')
  if (mark.offer) return from(`Went here on ${mark.by}’s offer${step ? `, at ${step}` : ''}.`)
  if (mark.pickOnly) {
    const picked = (place: Place | undefined) => (place?.selection ?? []).join(', ') || 'nothing'
    return `Picked ${picked(mark.to)} from the Inbox. You had ${picked(back?.place)} picked.`
  }
  if (mark.inbox) return from('Went here from the Inbox.')
  if (mark.stepOnly && step) return `Moved to ${step} by ${mark.by}.`
  return `Jumped here by ${mark.by}${step ? `, at ${step}` : ''}.`
}

/**
 * What an agent's offer asks for when the person takes it (protocol 2.87.0): what the agent named, as
 * its `jump` would have — the kehikko, epic and parts its place holds, the step it carries, and the
 * project its record is in when that is not the one on screen. What it left out stays where the
 * person is then.
 */
export function offerAsk(
  entry: { place?: { kehikko?: string; epic?: string; parts?: readonly string[]; space?: readonly string[] }; go?: { step?: number; title?: string } },
  project: number,
  onScreen: number,
): JumpAsk {
  const place = entry.place
  return {
    ...(project !== onScreen ? { project } : {}),
    ...(place?.kehikko ? { kehikko: place.kehikko } : {}),
    ...(place?.epic ? { epic: place.epic } : {}),
    ...(place?.parts ? { parts: [...place.parts] } : {}),
    ...(place?.space && (place.space.length === 0 || place.space[0] === place.epic) ? { space: [...place.space] } : {}),
    ...(entry.go?.step !== undefined ? { step: entry.go.step } : {}),
    ...(entry.go?.title ? { title: entry.go.title } : {}),
  }
}

/** One container told of a walk: whether it found the step, and its sentence when it did not. */
export interface Told {
  module: string
  found: boolean
  why: string
}

/** More containers than a kehikko holds, and the bound on a sentence carried back. */
export const TOLD_MAX = 64
export const TOLD_WHY_MAX = 300

/** Who is told of a walk: every container on the kehikko whose frame is standing, but the one that asked. */
export function walkersOf(placed: readonly string[], standing: (id: string) => boolean, except?: string): string[] {
  return [...new Set(placed)].filter((id) => id !== except && standing(id))
}

/** A walk's answer, for an agent: who followed and who was told and did not. */
export function toldWords(told: readonly Told[], names: (id: string) => string): string {
  const found = told.filter((one) => one.found)
  const not = told.filter((one) => !one.found)
  const said: string[] = []
  said.push(
    found.length
      ? `Followed the step: ${found.map((one) => `${names(one.module)} (${one.module})`).join(', ')}.`
      : 'No container on the kehikko followed the step: none answered that it found it.',
  )
  if (not.length) {
    said.push(`Told and did not follow: ${not.map((one) => `${names(one.module)} (${one.module})${one.why ? ` — ${one.why}` : ''}`).join('; ')}.`)
  }
  return said.join(' ')
}

/** Why the server will not pass a jump on yet, or null. `last` is when an agent last jumped the view. */
export function paceRefusal(last: number | undefined, now: number, min = JUMP_MIN_INTERVAL_MS): string | null {
  if (last === undefined || now - last >= min) return null
  const wait = Math.ceil((min - (now - last)) / 100) / 10
  return `The view was jumped a moment ago; jumps are at least ${min / 1000} seconds apart so the person can follow. Nothing moved. Ask again in ${wait} s, and only when there is somewhere new to go.`
}

/** A list of told containers off the wire, bounded, or null for anything else. */
export function toldIn(value: unknown): Told[] | null {
  if (!Array.isArray(value) || value.length > TOLD_MAX) return null
  const out: Told[] = []
  for (const one of value) {
    if (typeof one !== 'object' || one === null) return null
    const { module, found, why } = one as Record<string, unknown>
    if (typeof module !== 'string' || !module || module.length > 64 || typeof found !== 'boolean') return null
    out.push({ module, found, why: typeof why === 'string' ? why.slice(0, TOLD_WHY_MAX) : '' })
  }
  return out
}
