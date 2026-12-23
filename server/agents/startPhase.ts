import type { StartPhase } from '../../src/shared/serviceCalls.ts'
import { STARTING_MOST_MS } from './agentSession.ts'

/** What a start's row says of it, as far as how far it got and whether it is load go (`StartRow` in `agentStarts.ts`). */
interface StartSeen {
  outcome: 'making' | 'starting' | 'accepted' | StartPhase
  at: number
  why: string
  agent: { name: string }
  conversation: string | null
  token: string | null
  outOfUsage?: 'nothing' | 'worked'
}

/** A start whose module has not said what became of it in all this time. */
const notSaid = (row: Pick<StartSeen, 'outcome' | 'at'>, now: number): boolean => (row.outcome === 'starting' || row.outcome === 'accepted') && now - row.at > STARTING_MOST_MS

/** How far a start got, worked out on the read. */
export function phaseOf(row: Pick<StartSeen, 'outcome' | 'at' | 'why' | 'agent'>, now: number): { phase: StartPhase; why: string } {
  if (notSaid(row, now)) return { phase: 'unknown', why: `${row.agent.name} has not said whether it started. Look in its container.` }
  if (row.outcome === 'making' || row.outcome === 'starting' || row.outcome === 'accepted') return { phase: 'starting', why: '' }
  return { phase: row.outcome, why: row.why }
}

/**
 * A run that never started (#721, #737): no conversation of it is known — none bound to the start, no place token
 * issued for it — and its module said it failed, or never said it started. It is no load: nothing of it runs. Should
 * its conversation turn up after all, it is bound to the start (`AgentStarts.saw`) and is counted again from then.
 */
export function neverStarted(row: StartSeen, now: number): boolean {
  if (row.outOfUsage) return row.outOfUsage === 'nothing' // its agent's usage limit ended it: a conversation was opened and did nothing (#1175)
  if (row.conversation !== null || row.token !== null) return false
  const { phase } = phaseOf(row, now)
  return phase === 'failed' || phase === 'unknown'
}
