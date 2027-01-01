import { createHash } from 'node:crypto'
import { DECISION_EVENT } from 'kehikot-module-protocol'
import { isPermissionPrompt, permissionAsked } from '../../../src/shared/conversationPrompt.ts'
import { isReservedId } from '../../../src/shared/hostIds.ts'
import { needsPerson, type Entry } from '../../../src/shared/inbox.ts'
import type { ClearingDesk } from '../../inbox/clearing.ts'
import { ownerOf } from '../../inbox/owner.ts'
import type { Here } from '../../messages/doorPlaces.ts'
import type { AgentStarts } from '../agentStarts.ts'

// The original turn slot, agent-kit UUIDs and upgraded timestamp-only records.
function decisionId(session: string, id: string) {
  const slot = session + ':decision'
  return id === slot || (id.startsWith(slot + ':') &&
    /^(?:legacy-\d+|[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})$/i.test(id.slice(slot.length + 1)))
}

/** Rebuild from durable starts and current items on both read and write. A
 * revision detects replacement. Authority comes only from the caller and start. */
export function childRequests(starts: Pick<AgentStarts, 'since'>, entries: readonly Entry[], here: Here | null | undefined, parent: number) {
  const owner = ownerOf(here)
  if ('why' in owner || owner.session !== here?.conversation) return []
  let rows: ReturnType<AgentStarts['since']> | undefined
  return entries.flatMap(entry => {
    const { module, session, id, question } = entry
    if (!session || isReservedId(module) || entry.origin !== 'activity' || !needsPerson(entry) || entry.named?.id !== DECISION_EVENT ||
        !decisionId(session, id) || question?.to?.module !== module || question.to.session !== session ||
        entry.action || isPermissionPrompt(entry) || [question.text, entry.detail, entry.label].some(text => permissionAsked(text))) return []
    rows ??= starts.since(owner.project, 0)
    const matches = rows.filter(row => row.agent.module === module && (row.conversation === session || row.handle === session))
    const run = matches[0]
    if (matches.length !== 1 || !run || run.conversation !== session || run.outcome !== 'started' ||
        run.parent !== parent || run.project !== owner.project || run.asker?.module !== owner.module ||
        run.asker.session !== owner.session || run.stopped !== null) return []
    const revision = createHash('sha256').update(JSON.stringify([
      owner, parent, run.id, module, session, id, entry.opened, entry.entered, entry.label, entry.detail, question,
    ])).digest('hex')
    return [{ start: run.id, entry, revision }]
  })
}

export type RetireDesk = Pick<ClearingDesk, 'retire'>

export function retireRequest(starts: AgentStarts, entries: readonly Entry[], here: Here | null | undefined,
  parent: number, args: Record<string, unknown>, clearing?: RetireDesk) {
  const match = childRequests(starts, entries, here, parent)
    .find(one => one.start === args.start && one.revision === args.retire)
  if (!match || !clearing || Object.keys(args).some(key => !['start', 'retire', 'why'].includes(key)))
    return { failed: true, text: 'No matching current request. Check read_orchestration. Nothing changed.' }
  return clearing.retire(here, match.start, match.entry, args.why)
}
