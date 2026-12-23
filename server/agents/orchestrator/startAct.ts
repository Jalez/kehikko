import { phaseOf, type StartRow } from '../agentStarts.ts'
import { LIMITED_SAID } from './outOfUsage.ts'
import type { LogRow } from './store.ts'

/*
 * A parent's start, as its act in the person's Inbox says it (Jalez/kehikko#721). The act is logged when the host has
 * sent the start, before the agent module has said what came of it: it says "Starting" then, and what the start's row
 * says once the module has — "Started" only when the module confirmed it, else why it did not. Worked out each time the
 * acts are said, from the one record of the start (`agent_starts`), so a restart of the host never leaves one at
 * "Starting".
 */

const STARTED = 'Started '
const STARTING = 'Starting '

/** What a start's act says: "Started" when its module confirmed it already, else "Starting" until it does. */
export const startActSaid = (row: Pick<StartRow, 'outcome'>, title: string, where: string, agent: string): string =>
  `${row.outcome === 'started' ? STARTED : STARTING}“${title}” in ${where} with ${agent}`

/** What start_in_space answers of a start its module has not confirmed yet. */
export const startPendingSaid = (agent: string): string =>
  `${agent} has not confirmed it yet: read_orchestration says “Started” once it has, or why it did not start.`

/** What a start's act says now, from what became of its start. Any other act, and one whose start is gone, as logged. */
export function startActNow<T extends Pick<LogRow, 'act' | 'target' | 'undo'>>(act: T, starts: { get(id: number): StartRow | null; now(): number }): T {
  const id = act.undo?.start
  if (act.act !== 'start' || typeof id !== 'number') return act
  const row = starts.get(id)
  /* A usage limit ended it, whatever its module said before (`outOfUsage.ts`). */
  if (row?.outOfUsage) return { ...act, target: `${act.target.replace(/^(Started|Starting) /, '')} ${LIMITED_SAID[row.outOfUsage]}` }
  if (!row || !act.target.startsWith(STARTING)) return act
  const what = act.target.slice(STARTING.length)
  const { phase, why } = phaseOf(row, starts.now())
  const said = (text: string) => ({ ...act, target: text })
  /* The module's reason, without the title the act already says (`reportSaid`): an act's line is short. */
  const reason = why.replace(`${row.agent.name} couldn’t start “${row.title}”: `, '').replace(/\.$/, '')
  if (phase === 'started') return said(`${STARTED}${what}`)
  if (phase === 'failed') return said(`Could not start ${what}: ${reason}`)
  if (phase === 'unknown') return said(`May not have started ${what}: ${reason}`)
  return act
}
