import { spaceAt, spaceSaid, strictlyBelow } from 'kehikot-module-protocol'

import type { Project } from '../../projects/projects.ts'
import { spaceTree } from '../../projects/spaces.ts'
import { swapSpaceKehikko, type SwapUndo } from '../../projects/swapSpaceKehikko.ts'
import type { Door } from '../door.ts'
import { planIn } from './kehikkoPlan.ts'

/**
 * `edit_space` swap (Jalez/kehikko#726): a parent space's conversation swaps the kehikko of a space under it, at any
 * depth — to one of the project's kehikot, or to a new one made from a template, as create takes it. Never its own
 * space's, never one outside its subtree, never while the person has stopped its running of its sub-spaces. The swap is
 * the person's writer (`server/projects/swapSpaceKehikko.ts`), logged as the parent's act: an Inbox item with Take
 * back, which puts back exactly the kehikko that was there. Several spaces may be swapped in one call (`paths`): one
 * act, one Inbox item, one Take back that puts back each space's own. Not paced (the person, 11 Dec 2026: "I dont see
 * why there need to be a swap limit at all"); every other guard holds.
 */

/** The most spaces one call swaps. */
export const SWAP_PATHS_MAX = 64

export const SWAP_PROPERTY = {
  swap: {
    type: 'object',
    description:
      'A parent space’s conversation only: swap the kehikko of a space under yours (any depth; never your own space’s). '
      + '{ path, kehikko: { use } } one of this project’s kehikot (key, exact name or id), or { path, kehikko: { from: '
      + '{ project?, kehikko }, take?, name? } } a new one made from a template (name names the new copy only). paths '
      + `instead of path swaps several spaces (at most ${SWAP_PATHS_MAX}) to one shared kehikko in one act — a template is copied once. The person `
      + 'sees it in their Inbox as one item and takes it back with one press, which restores exactly the kehikko each space had. No kehikko is renamed.',
    properties: {
      path: { type: 'array', items: { type: 'string' } },
      paths: { type: 'array', items: { type: 'array', items: { type: 'string' } } },
      kehikko: { type: 'object' },
    },
    required: ['kehikko'],
  },
} as const

export const SWAP_SAID =
  'swap: { path or paths, kehikko } — a parent space’s conversation swaps the kehikko of a space (or several, one act) under its own (any depth), to '
  + '{ use } one of the project’s kehikot or { from: { project?, kehikko }, take?, name? } a new one made from a template; '
  + 'the person sees it in their Inbox and takes it back with one press. Never your own space’s, never while your running '
  + 'of sub-spaces is stopped; any other conversation offers the person a jump instead.'

export const SWAP_SAYS = {
  shape: `nothing was changed — swap is { path: the space’s path of ids, or paths: 1 to ${SWAP_PATHS_MAX} of them, kehikko: { use } | { from: { project?, kehikko }, take?, name? } }.`,
  notParent:
    'nothing was changed — only a parent space’s conversation swaps the kehikko of a space under it, and this conversation '
    + 'is not one (my_place says what it is). Offer the person a jump to the kehikko instead (offer_jump); they swap it.',
  stopped: 'nothing was changed — the person stopped this space’s running of its sub-spaces, so it swaps no kehikko until they start it again.',
  delegated: 'Nothing was changed — a parent started this conversation. Choosing it to delegate work does not lift the layout restriction. Ask the person to make this change or use an independently opened parent conversation.',
  held: 'nothing was changed — the person stopped the space that started this work, so it swaps no kehikko.',
  own: 'nothing was changed — a conversation never swaps its own space’s kehikko; the person does (offer them a jump instead).',
  outside: (name: string) => `nothing was changed — that space is not under ${name}; a parent swaps only the kehikko of a space in its own subtree.`,
  noSpace: (path: readonly string[]) => `nothing was changed — there is no space ${path.join('/') || '(Root)'} in this project.`,
  unseen: 'nothing was changed — this host cannot show the swap in the person’s Inbox, so it makes none.',
  same: (name: string) => `nothing was changed — every space named uses the kehikko ${name} already.`,
} as const

type Said = { text: string; failed: boolean }

const isPath = (one: unknown): one is string[] => Array.isArray(one) && one.every((id) => typeof id === 'string')

/** The paths a swap names: `path`, or `paths` (each once); null when it is not a swap's shape. */
function pathsIn(ask: { path?: unknown; paths?: unknown; kehikko?: unknown }): string[][] | null {
  if (!ask.kehikko || typeof ask.kehikko !== 'object') return null
  if ((ask.path === undefined) === (ask.paths === undefined)) return null
  if (ask.path !== undefined) return isPath(ask.path) ? [ask.path] : null
  if (!Array.isArray(ask.paths) || !ask.paths.length || ask.paths.length > SWAP_PATHS_MAX || !ask.paths.every(isPath)) return null
  const seen = new Set<string>()
  return (ask.paths as string[][]).filter((one) => !seen.has(one.join('/')) && seen.add(one.join('/')))
}

/** `swap` in edit_space, made and told; null when it is not asked. */
export function swapSpaceAt(project: Project, args: Record<string, unknown>, door: Door): Said | null {
  if (args.swap === undefined || args.swap === null) return null
  const ask = args.swap as { path?: unknown; paths?: unknown; kehikko?: unknown }
  const paths = typeof ask === 'object' ? pathsIn(ask) : null
  if (!paths) return { text: SWAP_SAYS.shape, failed: true }
  const here = door.here && door.here.project.id === project.id ? door.here : null
  const caller = here ? door.orchestration?.who(here) : undefined
  if (caller?.role === 'tree') return { text: caller.held ? SWAP_SAYS.held : SWAP_SAYS.delegated, failed: true }
  if (!here || caller?.role !== 'parent') return { text: SWAP_SAYS.notParent, failed: true }
  if (!caller.on) return { text: SWAP_SAYS.stopped, failed: true }
  const tree = spaceTree(project.path)
  const mine = caller.space.length ? spaceAt(tree, caller.space) : null
  const named: { path: string[]; steps: NonNullable<ReturnType<typeof spaceAt>> }[] = []
  /* Every space checked before anything is swapped: one refused, none swapped. */
  for (const path of paths) {
    const steps = path.length ? spaceAt(tree, path) : null
    if (!steps) return { text: SWAP_SAYS.noSpace(path), failed: true }
    if (path.length === caller.space.length && path.every((id, at) => caller.space[at] === id)) return { text: SWAP_SAYS.own, failed: true }
    if (!strictlyBelow(caller.space, path)) return { text: SWAP_SAYS.outside(mine ? spaceSaid(mine) : 'Root'), failed: true }
    named.push({ path, steps })
  }
  if (!door.parentLog) return { text: SWAP_SAYS.unseen, failed: true }
  const plan = planIn(door, project.id, ask.kehikko)
  if (!plan.ok) return { text: `nothing was changed — ${plan.why}`, failed: true }
  let given = plan.plan
  const undos: SwapUndo[] = []
  const swapped: string[] = []
  let canvas: { id: number; name: string } | null = null
  for (const one of named) {
    const done = swapSpaceKehikko(door.db, project.id, one.path, given)
    if (!done.ok) {
      if (named.length === 1) return { text: done.why, failed: false }
      continue
    }
    /* A template is copied once: the other spaces share the copy. */
    given = { kind: 'use', canvas: done.canvas }
    canvas = done.canvas
    undos.push(done.undo)
    swapped.push(`${spaceSaid(one.steps)} (${one.path.join('/')})`)
    if (named.length === 1) {
      door.parentLog.log(caller.parent, 'kehikko', `Swapped the kehikko of ${one.steps.map((step) => step.name).join(' › ')} to ${done.canvas.name}`, { ...done.undo })
      door.wake(done.canvas.id)
      door.spaceKehikotChanged?.()
      return { text: `Done: ${spaceSaid(one.steps)} (${one.path.join('/')}). ${done.said} The person sees it in their Inbox and can take it back.`, failed: false }
    }
  }
  if (!canvas) return { text: SWAP_SAYS.same(given.kind === 'use' ? given.canvas.name : 'named'), failed: false }
  door.parentLog.log(caller.parent, 'kehikko', `Swapped the kehikko of ${undos.length} spaces to ${canvas.name}`, { swaps: undos })
  door.wake(canvas.id)
  door.spaceKehikotChanged?.()
  const left = named.length - undos.length
  return {
    text: `Done: ${undos.length} spaces use the kehikko ${canvas.name} now — ${swapped.join(', ')}.${left ? ` ${left} used it already.` : ''} The person sees it in their Inbox as one item and can take it all back with one press.`,
    failed: false,
  }
}
