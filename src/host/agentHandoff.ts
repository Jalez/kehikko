import { type Placement, place } from '../shared/canvases.ts'
import { pressed, tiledTo } from '../shared/columns.ts'

/**
 * Handing something to an agent, the page's half (the host's is `startAgentSession` in
 * `server/agents/agentSession.ts`): the agent module's container on the kehikko and open, when the person
 * asks to see the conversation there. Starting one moves nothing.
 *
 * `shownFor`: the arrangement with the module's container added where a new one goes (`place`) when
 * it is missing, unfolded when folded, and restored when it is a tile. Null when it is already on the
 * kehikko and open: nothing to write.
 */
export function shownFor(placements: readonly Placement[], module: string): Placement[] | null {
  const on = placements.find((one) => one.i === module)
  if (!on) return place(placements, module)
  if (on.tiled) return tiledTo(placements, { untile: [module] })
  if (on.collapsed) return pressed(placements, module, false)
  return null
}
