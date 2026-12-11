import { spaceAt, spaceSaid, strictlyBelow } from 'kehikot-module-protocol'

import type { Project } from '../../projects/projects.ts'
import { spaceTree } from '../../projects/spaces.ts'
import { swapSpaceKehikko } from '../../projects/swapSpaceKehikko.ts'
import type { Door } from '../door.ts'
import { planIn } from './kehikkoPlan.ts'

/**
 * `edit_space` swap (Jalez/kehikko#726): a parent space's conversation swaps the kehikko of a space under it, at any
 * depth — to one of the project's kehikot, or to a new one made from a template, as create takes it. Never its own
 * space's, never one outside its subtree, never while the person has stopped its running of its sub-spaces. The swap is
 * the person's writer (`server/projects/swapSpaceKehikko.ts`), logged as the parent's act: an Inbox item with Take
 * back, which puts back exactly the kehikko that was there. Paced as an agent's links are (`spaceMap.ts`).
 */

export const SWAPS_PER_CONVERSATION_HOUR = 20
export const SWAPS_PER_PROJECT_DAY = 200
const HOUR = 3_600_000
const DAY = 24 * HOUR

export const SWAP_PROPERTY = {
  swap: {
    type: 'object',
    description:
      'A parent space’s conversation only: swap the kehikko of a space under yours (any depth; never your own space’s). '
      + '{ path, kehikko: { use } } one of this project’s kehikot (key, exact name or id), or { path, kehikko: { from: '
      + '{ project?, kehikko }, take?, name? } } a new one made from a template (name names the new copy only). The person '
      + 'sees it in their Inbox and takes it back with one press, which restores exactly the kehikko it had. No kehikko is renamed.',
    properties: {
      path: { type: 'array', items: { type: 'string' } },
      kehikko: { type: 'object' },
    },
    required: ['path', 'kehikko'],
  },
} as const

export const SWAP_SAID =
  'swap: { path, kehikko } — a parent space’s conversation swaps the kehikko of a space under its own (any depth), to '
  + '{ use } one of the project’s kehikot or { from: { project?, kehikko }, take?, name? } a new one made from a template; '
  + 'the person sees it in their Inbox and takes it back with one press. Never your own space’s, never while your running '
  + 'of sub-spaces is stopped; any other conversation offers the person a jump instead.'

export const SWAP_SAYS = {
  shape: 'nothing was changed — swap is { path: the space’s path of ids, kehikko: { use } | { from: { project?, kehikko }, take?, name? } }.',
  notParent:
    'nothing was changed — only a parent space’s conversation swaps the kehikko of a space under it, and this conversation '
    + 'is not one (my_place says what it is). Offer the person a jump to the kehikko instead (offer_jump); they swap it.',
  stopped: 'nothing was changed — the person stopped this space’s running of its sub-spaces, so it swaps no kehikko until they start it again.',
  held: 'nothing was changed — the person stopped the space that started this work, so it swaps no kehikko.',
  own: 'nothing was changed — a conversation never swaps its own space’s kehikko; the person does (offer them a jump instead).',
  outside: (name: string) => `nothing was changed — that space is not under ${name}; a parent swaps only the kehikko of a space in its own subtree.`,
  noSpace: (path: readonly string[]) => `nothing was changed — there is no space ${path.join('/') || '(Root)'} in this project.`,
  unseen: 'nothing was changed — this host cannot show the swap in the person’s Inbox, so it makes none.',
  slowMine: `You swapped ${SWAPS_PER_CONVERSATION_HOUR} kehikot in the last hour; ask the person before more. Nothing was changed.`,
  slowOurs: `Agents swapped ${SWAPS_PER_PROJECT_DAY} kehikot in this project today; ask the person before more. Nothing was changed.`,
} as const

type Said = { text: string; failed: boolean }

/** `swap` in edit_space, made and told; null when it is not asked. */
export function swapSpaceAt(project: Project, args: Record<string, unknown>, door: Door): Said | null {
  if (args.swap === undefined || args.swap === null) return null
  const ask = args.swap as { path?: unknown; kehikko?: unknown }
  if (typeof ask !== 'object' || !Array.isArray(ask.path) || !ask.path.every((id) => typeof id === 'string') || !ask.kehikko || typeof ask.kehikko !== 'object') {
    return { text: SWAP_SAYS.shape, failed: true }
  }
  const path = ask.path as string[]
  const here = door.here && door.here.project.id === project.id ? door.here : null
  const caller = here ? door.orchestration?.who(here) : undefined
  if (caller?.role === 'tree') return { text: caller.held ? SWAP_SAYS.held : SWAP_SAYS.notParent, failed: true }
  if (!here || caller?.role !== 'parent') return { text: SWAP_SAYS.notParent, failed: true }
  if (!caller.on) return { text: SWAP_SAYS.stopped, failed: true }
  const tree = spaceTree(project.path)
  const steps = path.length ? spaceAt(tree, path) : null
  if (!steps) return { text: SWAP_SAYS.noSpace(path), failed: true }
  if (path.length === caller.space.length && path.every((id, at) => caller.space[at] === id)) return { text: SWAP_SAYS.own, failed: true }
  const mine = caller.space.length ? spaceAt(tree, caller.space) : null
  if (!strictlyBelow(caller.space, path)) return { text: SWAP_SAYS.outside(mine ? spaceSaid(mine) : 'Root'), failed: true }
  if (!door.parentLog) return { text: SWAP_SAYS.unseen, failed: true }
  const who = `${here.module ?? 'session'}:${here.conversation ?? ''}`
  const slow = paceRefusal(door.swaps, who, project.id, Date.now())
  if (slow) return { text: slow, failed: true }
  const plan = planIn(door, project.id, ask.kehikko)
  if (!plan.ok) return { text: `nothing was changed — ${plan.why}`, failed: true }
  const done = swapSpaceKehikko(door.db, project.id, path, plan.plan)
  if (!done.ok) return { text: done.why, failed: false }
  counted(door.swaps, who, project.id, Date.now())
  const names = steps.map((one) => one.name).join(' › ')
  door.parentLog.log(caller.parent, 'kehikko', `Swapped the kehikko of ${names} to ${done.canvas.name}`, { ...done.undo })
  door.wake(done.canvas.id)
  door.spaceKehikotChanged?.()
  return { text: `Done: ${spaceSaid(steps)} (${path.join('/')}). ${done.said} The person sees it in their Inbox and can take it back.`, failed: false }
}

function paceRefusal(paces: Map<string, number[]> | undefined, who: string, project: number, now: number): string | null {
  if (!paces) return null
  const mine = (paces.get(`session:${who}`) ?? []).filter((at) => now - at < HOUR)
  const ours = (paces.get(`project:${project}`) ?? []).filter((at) => now - at < DAY)
  if (mine.length >= SWAPS_PER_CONVERSATION_HOUR) return SWAP_SAYS.slowMine
  if (ours.length >= SWAPS_PER_PROJECT_DAY) return SWAP_SAYS.slowOurs
  return null
}

function counted(paces: Map<string, number[]> | undefined, who: string, project: number, now: number): void {
  if (!paces) return
  for (const key of [`session:${who}`, `project:${project}`]) paces.set(key, [...(paces.get(key) ?? []).filter((at) => now - at < DAY), now])
}
