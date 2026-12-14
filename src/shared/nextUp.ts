import type { SpaceChain } from 'kehikot-module-protocol'

/**
 * When a parent is told "Next up" (`nextUpLine`, the Inbox's next-up item, my_place): ONE rule for all of them (#697).
 *
 * - Only when its sub-spaces form a chain: at least one link among them. Siblings with no link between them are areas,
 *   not steps, and their tree order is no order: naming the first one "next" was a guess.
 * - Never a space a run or a conversation is already live in (`busy`, the watcher's held state: `runIn` in
 *   `server/agents/orchestrator/nextUp.ts`): start_in_space handed it out, and "Next up … Hand it out" came right after.
 */

/** Whether its sub-spaces are linked at all: some sub-space comes after a sibling. */
export const chained = (chain: SpaceChain): boolean => chain.after.some((one) => one.length > 0)

/** The chain as next up is said from it: its `next` dropped when there is no chain, or when that space is busy. */
export function chainToSay(chain: SpaceChain | null, busy: (space: readonly string[]) => boolean = () => false): SpaceChain | null {
  if (!chain || chain.done !== false || !chain.next) return chain
  return chained(chain) && !busy(chain.next) ? chain : { ...chain, next: null }
}
