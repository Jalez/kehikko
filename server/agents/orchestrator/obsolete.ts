import { createHash } from 'node:crypto'
import { DECISION_EVENT, nodeOf, type SpaceNode } from 'kehikot-module-protocol'
import { isPermissionPrompt, permissionAsked } from '../../../src/shared/conversationPrompt.ts'
import { isReservedId } from '../../../src/shared/hostIds.ts'
import { isAskable, type Entry } from '../../../src/shared/inbox.ts'
import { rootedOnce } from '../../../src/shared/orchestrator.ts'
import { sameIds } from '../../../src/shared/refile.ts'
import { spaceOfPlace } from '../../../src/shared/spaces.ts'
import type { ClearingDesk } from '../../inbox/clearing.ts'
import { ownerOf } from '../../inbox/owner.ts'
import type { Here } from '../../messages/doorPlaces.ts'
import type { AgentStarts } from '../agentStarts.ts'
import type { ParentRow } from './store.ts'

// The original turn slot, agent-kit UUIDs and upgraded timestamp-only records.
function decisionId(session: string, id: string) {
  const slot = session + ':decision'
  return id === slot || (id.startsWith(slot + ':') &&
    /^(?:legacy-\d+|[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})$/i.test(id.slice(slot.length + 1)))
}

/** Rebuild from durable starts and current items on both read and write. A
 * revision detects replacement. Authority requires the original caller and a current direct child. */
export function childRequests(starts: Pick<AgentStarts, 'since'>, entries: readonly Entry[], here: Here | null | undefined, parent: Pick<ParentRow, 'id' | 'space'>, tree: readonly SpaceNode[]) {
  const owner = ownerOf(here)
  if ('why' in owner || owner.session !== here?.conversation) return []
  const rooted = rootedOnce(tree)
  let rows: ReturnType<AgentStarts['since']> | undefined
  return entries.flatMap(entry => {
    const { module, session, id, question } = entry
    if (!session || isReservedId(module) || entry.origin !== 'activity' || !isAskable(entry) || entry.named?.id !== DECISION_EVENT ||
        !decisionId(session, id) || question?.to?.module !== module || question.to.session !== session ||
        entry.action || isPermissionPrompt(entry) || [question.text, entry.detail, entry.label].some(text => permissionAsked(text))) return []
    const space = spaceOfPlace(entry.place, tree)
    if (!space || !sameIds(space.slice(0, -1), parent.space) || !sameIds(nodeOf(rooted, space)?.ids ?? null, space)) return []
    rows ??= starts.since(owner.project, 0)
    const matches = rows.filter(row => row.agent.module === module && (row.conversation === session || row.handle === session))
    const run = matches[0]
    if (matches.length !== 1 || !run || run.conversation !== session || run.outcome !== 'started' ||
        run.parent !== parent.id || run.project !== owner.project || run.asker?.module !== owner.module ||
        run.asker.session !== owner.session || run.stopped !== null) return []
    // A refile can update the durable start before the module refreshes its Inbox.
    if (run.space && !sameIds(spaceOfPlace({ space: run.space }, tree), space)) return []
    const revision = createHash('sha256').update(JSON.stringify([
      owner, parent.id, space, run.id, module, session, id, entry.opened, entry.entered, entry.label, entry.detail, question,
    ])).digest('hex')
    return [{ start: run.id, entry, revision }]
  })
}

export type RetireDesk = Pick<ClearingDesk, 'retire'>

export function retireRequest(starts: AgentStarts, entries: readonly Entry[], here: Here | null | undefined,
  parent: ParentRow, tree: readonly SpaceNode[], args: Record<string, unknown>, clearing?: RetireDesk) {
  const match = childRequests(starts, entries, here, parent, tree)
    .find(one => one.start === args.start && one.revision === args.retire)
  if (!match || !clearing || Object.keys(args).some(key => !['start', 'retire', 'why'].includes(key)))
    return { failed: true, text: 'No matching current request. Check read_orchestration. Nothing changed.' }
  return clearing.retire(here, match.start, match.entry, args.why)
}
