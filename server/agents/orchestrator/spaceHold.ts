import { LIMITS, sameSpace } from 'kehikot-module-protocol'

import type { StartRow } from '../agentStarts.ts'

/**
 * One start at a time per space, whichever parent asks (Jalez/kehikko#675). A space listed under several parents may
 * be started in from any of them; the first start holds it, and another parent's start there is refused with words
 * naming who holds it, until that run is over. A parent's own runs never hold the space against itself: that is the
 * same parent working on, as before.
 *
 * A run holds its space while it is being made (`making`, `starting`, `accepted`: no conversation yet to be seen
 * live), and once started while its conversation is live in that space (the Inbox's open entries, `liveIn`). A run
 * that ended, failed or is no longer known holds nothing. Pure.
 */

/** The run of another parent's tree that holds `space`, or null when none does. */
export function holderOf(
  runs: readonly StartRow[],
  space: readonly string[],
  mine: number,
  live: readonly { module: string; session: string }[],
): StartRow | null {
  const here = new Set(live.map((one) => `${one.module}\n${one.session}`))
  for (const run of runs) {
    if (run.parent === null || run.parent === mine || run.stopped !== null) continue
    if (!sameSpace(run.space ?? run.place?.space ?? [], space)) continue
    if (run.outcome === 'making' || run.outcome === 'starting' || run.outcome === 'accepted') return run
    if (run.outcome !== 'started') continue
    const ids = [run.conversation, run.handle].filter((id): id is string => id !== null).map((id) => `${run.agent.module}\n${id.slice(0, LIMITS.SHOW_ID)}`)
    if (ids.some((key) => here.has(key))) return run
  }
  return null
}

/** What a start refused for a held space says: where, whose run holds it, and what to do instead. */
export function heldSaid(where: string, run: StartRow, parent: string): string {
  return `Nothing was started: ${where} is held by a run ${parent}’s conversation started there (start ${run.id}, “${run.title.slice(0, 80)}”, with ${run.agent.name}). One start at a time per space: watch it (watch about this space, when done) or send_message to that run, and start again once it is over.`
}
