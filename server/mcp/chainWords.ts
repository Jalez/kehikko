import { LIMITS, chainOf, nextUpLine, sameSpace, spaceAt, spaceSaid, unconnectedLine, type SpaceChain, type SpaceNode } from 'kehikot-module-protocol'

import { rootedOnce } from '../../src/shared/orchestrator.ts'
import { chainToSay } from '../../src/shared/nextUp.ts'
import { sessionIdOf } from '../messages/agentMessages.ts'
import type { Project } from '../projects/projects.ts'
import { spaceTreeView } from '../projects/spaces.ts'
import type { AgentWho } from '../answers/spaceMap.ts'
import type { Door } from './door.ts'

/**
 * A space's sub-spaces as an ordered chain to done (Jalez/kehikko#579; protocol 2.145.0's `chainOf`), the same at Root
 * (`[]`) and at every depth: what my_place says of it (next up, and the sub-spaces linked to no sibling), and the link
 * `edit_space`'s `follows` / `precedes` makes. The ONE "after" relation is `spaces.links`' blocks edges — the links and
 * the plans' order together — and its one writer is `SpaceMap.edit`; nothing here keeps a second set or walks the tree.
 */

type ChainDoor = Pick<Door, 'spaceLinks' | 'spaceStates'>
/** What reading a chain needs: `spaces.links` and `spaces.states` as the host answers them. The watcher's next up reads through the same (`watch.ts`). */
export type ChainReads = { spaceLinks?: Pick<NonNullable<Door['spaceLinks']>, 'links'>; spaceStates?: Door['spaceStates'] }

/** The "after" edges of a project, as `spaces.links` says them (links and plans' order). */
function edgesOf(door: ChainReads, root: string): { from: string[]; to: string[] }[] {
  return (door.spaceLinks?.links(root)?.edges ?? []).filter((edge) => edge.kind === 'blocks').map((edge) => ({ from: [...edge.from], to: [...edge.to] }))
}

/**
 * A space's chain now: its sub-spaces' order, the unconnected ones, what is next and whether it is done. A sub-space
 * is done when its state is, or when it was finished (`finish_space`, the person's Finish; #866): a finished space
 * whose state still reads otherwise — its last conversation ended its turn, say — is never named next up again.
 */
export async function chainAt(door: ChainReads, root: string, space: readonly string[]): Promise<{ tree: readonly SpaceNode[]; chain: SpaceChain | null }> {
  const tree = spaceTreeView(root)
  const states = (await door.spaceStates?.states(root, space).catch(() => null)) ?? null
  const done = new Set((states?.states ?? []).filter((row) => row.state === 'done' || row.finished === true).map((row) => row.space.join('/')))
  return { tree, chain: chainOf(rootedOnce(tree), edgesOf(door, root), space, (ids) => done.has(ids.join('/'))) }
}

/** What my_place says of a space's chain: "Next up: …" and the sub-spaces linked to no sibling. Empty when there is nothing to say. */
export async function chainWords(door: ChainDoor, root: string, space: readonly string[]): Promise<string> {
  if (!door.spaceLinks) return ''
  try {
    const { tree, chain } = await chainAt(door, root, space)
    /* "Next up" only of a chain, as the parent's own note says it (`nextUp.ts`). */
    return [nextUpLine(tree, chainToSay(chain)), unconnectedLine(tree, chain)].filter(Boolean).join('\n')
  } catch {
    return ''
  }
}

/**
 * Where a space goes in its parent's chain, as edit_space is asked: after one sibling (`follows`), before one
 * (`precedes`), or both; and `why` it waits there, in the caller's words — the same `why` link_spaces takes, kept on
 * each link made, so the Map and the Inbox say the reason instead of the tool that was called.
 */
export interface ChainAsk {
  follows?: string
  precedes?: string
  why?: string
}

/** Why a link was made, as `spaces.link` takes it: one line, at most `LIMITS.SPACE_LINK_WHY` characters. */
const WHY_SAYS = `why is one line saying why it waits for that sibling, at most ${LIMITS.SPACE_LINK_WHY} characters.`

/**
 * `follows` / `precedes` / `why` of an edit_space body: each of the first two a sibling's id, `why` one line. Null for
 * none; a sentence for a value that is not one, or a `why` with no link to say it of.
 */
export function chainAskIn(body: unknown): ChainAsk | string | null {
  const said = body && typeof body === 'object' ? (body as { follows?: unknown; precedes?: unknown; why?: unknown }) : {}
  const ask: ChainAsk = {}
  for (const key of ['follows', 'precedes'] as const) {
    const value = said[key]
    if (value === undefined || value === null) continue
    if (typeof value !== 'string' || !value.trim()) return `${key} is the id of a sibling space, as read_canvas prints it.`
    ask[key] = value.trim()
  }
  const linked = ask.follows !== undefined || ask.precedes !== undefined
  if (said.why !== undefined && said.why !== null) {
    if (typeof said.why !== 'string') return WHY_SAYS
    const why = said.why.replace(/\s+/g, ' ').trim()
    if (why.length > LIMITS.SPACE_LINK_WHY) return WHY_SAYS
    if (why && !linked) return 'why says why a space waits for a sibling: give it with follows or precedes.'
    if (why) ask.why = why
  }
  return linked ? ask : null
}

/** Why a chain ask cannot be met under `parent` (the new or moved space's parent), before anything is changed; null when it can. */
export function chainAskRefusal(tree: readonly SpaceNode[], parent: readonly string[], ask: ChainAsk): string | null {
  for (const id of [ask.follows, ask.precedes]) {
    if (id === undefined) continue
    if (!spaceAt(tree, [...parent, id])) return `there is no sibling ${id} under ${parent.length ? parent.join('/') : 'Root'} to put it after or before.`
  }
  if (ask.follows !== undefined && ask.follows === ask.precedes) return 'follows and precedes name the same sibling.'
  return null
}

/** Who a link made through the door is: the conversation's module and session when Kehikot placed it, else the door itself. Always an agent's: the person keeps or takes it back. */
export function doorWho(door: Pick<Door, 'here'>, fallback: string): AgentWho {
  const here = door.here
  if (here?.via === 'token' && here.module && here.token) return { kind: 'agent', module: here.module, session: sessionIdOf(here.conversation, here.token) }
  return { kind: 'agent', module: 'kehikko', session: fallback }
}

/**
 * Put `path` in its parent's chain as asked: a blocks link from the sibling it follows, and to the one it precedes, each
 * through the links' one writer as an agent's (Take back on the map and in the Inbox). Then, whatever was asked, say if it
 * is still linked to no sibling, with where it would fit — a suggestion, never forced. Words to add to the answer.
 */
export async function placeInChain(door: ChainDoor & Pick<Door, 'here'>, project: Project, path: readonly string[], ask: ChainAsk | null, fallback: string): Promise<string> {
  if (!door.spaceLinks || !path.length) return ''
  const parent = path.slice(0, -1)
  const who = doorWho(door, fallback)
  const said: string[] = []
  const name = (ids: readonly string[]): string => {
    const at = spaceAt(spaceTreeView(project.path), ids)
    return `${at ? spaceSaid(at) : ids.join(' › ')} (${ids.join('/')})`
  }
  const link = (from: readonly string[], to: readonly string[], words: string): void => {
    /* The caller's own why, or none: never a sentence about the tool, which says nothing of why one waits for the other. */
    const done = door.spaceLinks!.edit(project, { act: 'add', from: [...from], to: [...to], kind: 'blocks', ...(ask?.why ? { why: ask.why } : {}) }, who)
    said.push(done.outcome === 'declined' ? `It was not linked ${words}: ${done.why}` : `It comes ${words} in the chain${done.outcome === 'changed' ? ' (an agent’s link: the person keeps it or takes it back)' : ''}.`)
  }
  if (ask?.follows !== undefined) link([...parent, ask.follows], path, `after ${name([...parent, ask.follows])}`)
  if (ask?.precedes !== undefined) link(path, [...parent, ask.precedes], `before ${name([...parent, ask.precedes])}`)
  try {
    const { tree, chain } = await chainAt(door, project.path, parent)
    const alone = chain ? chain.unconnected.filter((one) => sameSpace(one.space, path)) : []
    const line = chain && alone.length ? unconnectedLine(tree, { ...chain, unconnected: alone }) : null
    if (line) said.push(line)
  } catch {
    /* The suggestion is only a suggestion: nothing is said when it cannot be worked out. */
  }
  return said.join(' ')
}
