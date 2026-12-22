import { spaceOfRecord, type Here } from '../../messages/doorPlaces.ts'
import { sessionIdOf } from '../../messages/agentMessages.ts'
import type { Project } from '../../projects/projects.ts'
import type { Seen } from '../agentStarts.ts'
import type { ParentStore, QueuedStart } from './store.ts'
import { LIMITS, nodeOf, type SpaceNode } from 'kehikot-module-protocol'
import { rootedOnce } from '../../../src/shared/orchestrator.ts'
import type { ParentRow } from './store.ts'

/** Whether a space is a parent: the root while the project has spaces, a top-level space (its plan's steps are its sub-spaces), or a space with sub-spaces. */
export function isParentSpace(tree: readonly SpaceNode[], ids: readonly string[]): boolean {
  /* Root is a node like any other: a parent while it has spaces. On the tree rooted once (`rootedOnce`): rooted again per call, the space states, the view's marks and the watch,
     which ask it of every space, copied the tree once per space and grew the host past a gigabyte (#611). */
  const node = nodeOf(rootedOnce(tree), ids)
  return node !== null && (ids.length === 1 || node.children.length > 0)
}

/**
 * The live conversation a parent's news goes to, by THE rule (see the essay): the first claimant or explicitly chosen successor
 * (recorded on its row), while it is live there and the person did not switch the space off; else none.
 * Never the newest conversation that merely happens to be placed there. Pure, so the watcher's tests use it as is.
 */
export function parentConversationOf(row: Pick<ParentRow, 'off' | 'module' | 'session'>, live: readonly { module: string; session: string }[]): { module: string; session: string } | null {
  if (row.off || !row.module || !row.session) return null
  const session = row.session.slice(0, LIMITS.SHOW_ID)
  if (live.filter(one => one.module === row.module).length !== 1) return null
  return live.find((one) => one.module === row.module && one.session.slice(0, LIMITS.SHOW_ID) === session) ?? null
}

export const repair = 'Choose the attached chat in the agent module, then choose its parent conversation in Project settings › Sub-space runs. Existing private messages stay with their recipients.'
type Address = { module: string; session: string }
function matches(value: unknown, owner: Address | null): boolean {
  if (!owner) return value === null
  return !!value && typeof value === 'object' && 'module' in value && 'session' in value && value.module === owner.module && value.session === owner.session
}

/** The space a door call's conversation is in: its record's, or the root (`[]`) for one placed at the project with no space. */
export const spaceOfHere = (here: Pick<Here, 'space' | 'epic' | 'parts'>): string[] => (here.space && here.space.length ? [...here.space] : (spaceOfRecord({ epic: here.epic, parts: here.parts }) ?? []))

type LiveIn = (project: number, space: readonly string[]) => Address[]

export function claimParent(store: ParentStore, tree: (path: string) => readonly SpaceNode[], liveIn: LiveIn, here: Here | null | undefined): { ok: true; project: Project; row: ParentRow; space: string[]; seen: Seen } | { ok: false; why: 'placed' | 'leaf' | 'off' | 'owner'; space?: string[] } {
  if (!here || here.via !== 'token' || !here.module || !here.conversation || !here.token) return { ok: false, why: 'placed' }
  const project = here.project.id
  const space = spaceOfHere(here)
  if (!isParentSpace(tree(here.project.path), space)) return { ok: false, why: 'leaf', space }
  const had = store.find(project, space)
  if (had?.off) return { ok: false, why: 'off', space }
  const session = sessionIdOf(here.conversation, here.token)
  // Door traffic can refresh the owner's token, never select a successor.
  if (had?.module && !matches(had, { module: here.module, session })) return { ok: false, why: 'owner', space }
  const peers = liveIn(project, space)
  if (peers.some(one => one.module === here.module && one.session !== session)) return { ok: false, why: 'owner', space }
  const row = had ?? store.of(project, space)
  store.seen(row.id, here.module, session, here.token)
  const claimed = { ...row, module: here.module, session, token: here.token }
  return { ok: true, project: here.project, row: claimed, space, seen: { module: here.module, conversation: here.conversation, token: here.token } }
}

export function chooseParent(store: ParentStore, project: number, space: string[], live: Address[], next: unknown, expected: unknown, transfer: unknown) {
  const row = store.find(project, space)
  const owner = row?.module && row.session ? { module: row.module, session: row.session } : null
  const selected = live.find(one => matches(next, one))
  if (!matches(expected, owner) || !selected || live.filter(one => one.module === selected.module).length !== 1)
    return { ok: false as const, why: 'Ownership changed or is ambiguous. Reload settings. ' + repair }
  // Never inherit a token. Queued work waits for this chat's authenticated call.
  if (row && (!matches(owner, selected) || heldQueue(store, row))) {
    const queued = store.queued(row.id).map(one => one.id)
    const watches = store.openWatches(row.id).map(one => one.id)
    const consent = transfer as Record<string, unknown> | undefined
    if ((queued.length || watches.length) && (!consent || consent.project !== project ||
        !matches(consent.from, owner) || !matches(consent.to, selected) ||
        JSON.stringify([consent.space, consent.queued, consent.watches]) !== JSON.stringify([space, queued, watches])))
      return { ok: false as const, why: 'Confirm the exact queued briefs and watches for this chat. Reload settings if they changed.' }
    for (const id of queued) {
      store.db.query("update parent_events set body = json_set(body, '$.owner', json(?)) where parent = ? and id = ? and kind = 'queued'")
        .run(JSON.stringify({ project, ...selected }), row.id, id)
    }
  }
  if (!matches(owner, selected)) {
    store.seen((row ?? store.of(project, space)).id, selected.module, selected.session, null)
  }
  return { ok: true as const }
}

export function authorized(row: ParentRow, ask: QueuedStart) {
  return !!ask.owner && ask.owner.project === row.project && matches(row, ask.owner)
}

export function heldQueue(store: ParentStore, row: ParentRow) {
  return store.queued(row.id).some(one => !authorized(row, one.start))
}

export function queueFields(store: ParentStore, row: ParentRow | null) {
  const queue = row ? store.queued(row.id) : []
  return { queued: queue.length, queueIds: queue.map(one => one.id), heldQueue: row && queue.some(one => !authorized(row, one.start)) || false }
}

export function queueConflict(store: ParentStore, row: ParentRow, ask: QueuedStart, id?: number) {
  if (id === undefined) return
  const grant = store.queued(row.id).find(one => one.id === id)
  if (!grant || !authorized(row, ask) || JSON.stringify(grant.start) !== JSON.stringify(ask)) return repair
}

export function startConflict(current: ParentRow | null, who: Seen, liveIn: LiveIn, target: string[], targetModule?: string) {
  if (!current || current.off || current.stoppedAt !== null || current.token !== who.token || current.module !== who.module ||
    current.session !== sessionIdOf(who.conversation, who.token) ||
    liveIn(current.project, current.space).some(one => one.module === who.module && one.session !== current.session)) return repair
  if (targetModule && liveIn(current.project, target).some(one => one.module === targetModule))
    return 'This agent already has a chat in that space. Use send_message to continue with the authorized child. If ownership is unclear, ask the person to select the attached chat first.'
}
