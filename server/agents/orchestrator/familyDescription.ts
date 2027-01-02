import { sameSpace } from 'kehikot-module-protocol'
import { spaceStore } from '../../base/spaceStore.ts'
import type { Here } from '../../messages/doorPlaces.ts'
import type { AgentStarts } from '../agentStarts.ts'

/** The start record supplies the reply address even after a space chooses a new coordinator. */
export function starterReceipt(starts: Pick<AgentStarts, 'rowOf'>, here: Here): string | null {
  if (here.via !== 'token' || !here.module || !here.conversation || !here.token) return null
  const run = starts.rowOf({ module: here.module, conversation: here.conversation, token: here.token })
  if (!run?.asker || run.parent === null || run.project !== here.project.id || run.agent.module !== here.module) return null
  return `Start ${run.id} was requested by module ${run.asker.module}, session ${run.asker.session}. Send its handoff or questions to that session.`
}

/**
 * What a sub-space is for, in one line: the outcomes its planners keep as its own (`own.doneWhen`, protocol 2.138.0),
 * the open ones first, at most three. Empty when none says.
 */
export function subSpacePurpose(root: string, ids: readonly string[]): string {
  try {
    const outcomes = spaceStore
      .plansUnder(root, ids)
      .filter((one) => sameSpace(one.ids, ids))
      .flatMap((one) => one.own?.doneWhen ?? [])
    const open = [...outcomes.filter((one) => !one.done), ...outcomes.filter((one) => one.done)]
    const said = open.slice(0, 3).map((one) => one.text.replace(/\s+/g, ' ').trim()).filter(Boolean)
    return said.length ? `${said.join('; ')}${open.length > 3 ? '; …' : ''}` : ''
  } catch {
    return ''
  }
}
