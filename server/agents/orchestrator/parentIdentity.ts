import { spaceOfRecord, type Here } from '../../messages/doorPlaces.ts'
import { sessionIdOf } from '../../messages/agentMessages.ts'
import type { Project } from '../../projects/projects.ts'
import type { Seen } from '../agentStarts.ts'
import type { ParentStore, QueuedStart } from './store.ts'
import { nodeOf, type SpaceNode } from 'kehikot-module-protocol'
import { rootedOnce } from '../../../src/shared/orchestrator.ts'
import { sameChat, type Address, type Delegating } from './delegating.ts'
import type { ParentRow } from './store.ts'

/** Whether a space is a parent: the root while the project has spaces, a top-level space (its plan's steps are its sub-spaces), or a space with sub-spaces. */
export function isParentSpace(tree: readonly SpaceNode[], ids: readonly string[]): boolean {
  /* Root is a node like any other: a parent while it has spaces. On the tree rooted once (`rootedOnce`): rooted again per call, the space states, the view's marks and the watch,
     which ask it of every space, copied the tree once per space and grew the host past a gigabyte (#611). */
  const node = nodeOf(rootedOnce(tree), ids)
  return node !== null && (ids.length === 1 || node.children.length > 0)
}

/**
 * The live conversation a parent's news goes to, by THE rule (see the essay): the one recorded on its row, while it is
 * live there and the person did not switch the space off; else none. With several of its agent live, only the one the
 * person picked (`chosen`). Never the newest conversation that merely happens to be placed there. Pure, so the
 * watcher's tests use it as is.
 */
export function parentConversationOf(row: Pick<ParentRow, 'off' | 'module' | 'session'>, live: readonly Address[], chosen = false): Address | null {
  if (row.off || !row.module || !row.session) return null
  if (!chosen && live.filter((one) => one.module === row.module).length !== 1) return null
  return live.find((one) => sameChat(row, one)) ?? null
}

/** The same of a conversation the person looked at or put away, whose question still reaches it: `attached` counts those too. */
export const idleParentOf = (row: ParentRow | null, chosen: (row: ParentRow) => boolean, attached: () => Address[]): Address | null =>
  row?.token ? parentConversationOf(row, attached(), chosen(row)) : null

/** A start whose conversation stopped being the one that hands out the space's work while it was on its way. */
export const MOVED = 'Nothing was started: another conversation hands out this space’s work now, or the person has yet to say which. read_orchestration says who.'

function matches(value: unknown, owner: Address | null): boolean {
  if (!owner) return value === null
  return !!value && typeof value === 'object' && 'module' in value && 'session' in value && value.module === owner.module && value.session === owner.session
}

/** The space a door call's conversation is in: its record's, or the root (`[]`) for one placed at the project with no space. */
export const spaceOfHere = (here: Pick<Here, 'space' | 'epic' | 'parts'>): string[] => (here.space && here.space.length ? [...here.space] : (spaceOfRecord({ epic: here.epic, parts: here.parts }) ?? []))

type LiveIn = (project: number, space: readonly string[]) => Address[]

export function claimParent(store: ParentStore, tree: (path: string) => readonly SpaceNode[], liveIn: LiveIn, here: Here | null | undefined, delegating: Delegating): { ok: true; project: Project; row: ParentRow; space: string[]; seen: Seen } | { ok: false; why: 'placed' | 'leaf' | 'off' | 'owner'; space?: string[]; ambiguousOwner?: ParentRow } {
  if (!here || here.via !== 'token' || !here.module || !here.conversation || !here.token) return { ok: false, why: 'placed' }
  const project = here.project.id
  const space = spaceOfHere(here)
  if (!isParentSpace(tree(here.project.path), space)) return { ok: false, why: 'leaf', space }
  let had = store.find(project, space)
  if (had?.off) return { ok: false, why: 'off', space }
  const me = { module: here.module, session: sessionIdOf(here.conversation, here.token) }
  if (me.session !== here.conversation) return { ok: false, why: 'owner', space }
  /* The primary agent's conversation, or its stand-in's: known by its own token from here on, whoever's turn it is. */
  const role = delegating.role(project, space)
  if (role) {
    had ??= store.of(project, space)
    store.known(had.id, me.module, me.session, here.token)
    had = delegating.settle(had, me)
  }
  if (had?.module ? !matches(had, me) : role) return { ok: false, why: 'owner', space }
  const peers = liveIn(project, space)
  if (!(had && delegating.chosen(had)) && peers.some(one => one.module === me.module && !sameChat(me, one))) {
    // Only the unchanged, authenticated incumbent may still check its own accepted starts.
    const ambiguousOwner = had && sameChat(had, me) && had.token === here.token && had.stoppedAt === null ? had : undefined
    return { ok: false, why: 'owner', space, ...(ambiguousOwner && { ambiguousOwner }) }
  }
  const row = had ?? store.of(project, space)
  store.seen(row.id, me.module, me.session, here.token)
  const claimed = { ...row, ...me, token: here.token }
  return { ok: true, project: here.project, row: claimed, space, seen: { module: here.module, conversation: here.conversation, token: here.token } }
}

/**
 * The person's press in a space's header: this conversation hands out its work, and what waits with another one comes
 * along only when the press named exactly that (`transfer`).
 */
export function chooseParent(store: ParentStore, project: number, space: string[], live: Address[], next: unknown, expected: unknown, transfer: unknown) {
  const row = store.find(project, space)
  const owner = row?.module && row.session ? { module: row.module, session: row.session } : null
  const selected = live.find(one => matches(next, one))
  if (!matches(expected, owner) || !selected) return { ok: false as const, why: 'Something changed since this was shown. Look again and choose.' }
  const queued = row ? store.queued(row.id).filter(one => !(one.start.owner?.project === project && sameChat(one.start.owner, selected))).map(one => one.id) : []
  const watches = row ? store.openWatches(row.id).filter(one => !sameChat(one.owner, selected)).map(one => one.id) : []
  if (row && (queued.length || watches.length)) {
    const consent = transfer as Record<string, unknown> | undefined
    if (!consent || consent.project !== project || !matches(consent.from, owner) || !matches(consent.to, selected) ||
        JSON.stringify([consent.space, consent.queued, consent.watches]) !== JSON.stringify([space, queued, watches]))
      return { ok: false as const, why: 'What waits here changed since this was shown. Look again and choose.' }
    for (const id of queued) {
      store.db.query("update parent_events set body = json_set(body, '$.owner', json(?)) where parent = ? and id = ? and kind = 'queued'")
        .run(JSON.stringify({ project, ...selected }), row.id, id)
    }
    for (const id of watches) store.giveWatch(id, selected)
  }
  const at = row ?? store.of(project, space)
  store.pick(at.id, selected.module, selected.session)
  /* Never another's token: its own when it was seen here, else its work waits for its next authenticated call. */
  if (!matches(owner, selected)) store.seen(at.id, selected.module, selected.session, store.delegates(at.id).find(one => sameChat(one, selected))?.token ?? null)
  return { ok: true as const }
}

export function queueConflict(store: ParentStore, row: ParentRow, ask: QueuedStart, id?: number) {
  if (id === undefined) return
  const grant = store.queued(row.id).find(one => one.id === id)
  if (!grant || ask.owner?.project !== row.project || !sameChat(row, ask.owner) || JSON.stringify(grant.start) !== JSON.stringify(ask)) return MOVED
}

/** Why a start may not go on: its conversation is no longer the space's, or the agent it goes to already works there. */
export function startConflict(current: ParentRow | null, who: Seen, liveIn: LiveIn, chosen: boolean, target?: { recorded?: ParentRow | null; space: string[]; module: string; agent: string; leftBehind(one: Address): boolean }) {
  if (!current || current.off || current.stoppedAt !== null || current.token !== who.token || current.module !== who.module ||
    current.session !== who.conversation ||
    (!chosen && liveIn(current.project, current.space).some(one => one.module === who.module && !sameChat(current, one)))) return MOVED
  if (!target) return
  const attached = liveIn(current.project, target.space).filter(one => one.module === target.module && !target.leftBehind(one))
  const owner = target.recorded
  if (owner?.module === target.module && owner.session) {
    if (owner.token && !owner.off && owner.stoppedAt === null && attached.some(one => sameChat(owner, one)))
      return `Nothing was started: use send_message to resume the recorded conversation (module ${owner.module}, session ${owner.session}).`
    return 'Nothing was started: resume the recorded parent conversation in that space or ask the person to choose its replacement in the space’s header.'
  }
  if (attached.length) return `Nothing was started: ${target.agent} already has a conversation in that space. Confirm the original session before using send_message.`
}
