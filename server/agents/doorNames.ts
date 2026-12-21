import { tailOf } from './agents.ts'
import { type Presence } from '../modules/discover.ts'
import { HOST_ID } from '../projects/kehikot.ts'

/**
 * What the server will be called.
 *
 * The id's last segment, so `kehikot.checklist` becomes `checklist`. Two
 * reasons, and neither is brevity for its own sake. A tool reaches the agent as
 * `mcp__<server>__<tool>`, so the server name is read constantly and in full by
 * whoever is looking at a tool call. And `agents.ts` already matches on the
 * tail for exactly this reason — `claude mcp add` is usually given a short
 * name — so writing the long one would mean the host registering under a name
 * its own reader treats as the second-best match.
 *
 * The cost is a name that can collide with something unrelated somebody already
 * has. That collision is not silent: it arrives as `elsewhere`, the modal says
 * a server of that name points somewhere else, and repointing it is its own
 * press with its own sentence.
 */
export function serverName(id: string): string {
  return tailOf(id)
}

/**
 * What a module's door is called: the name its manifest declares (`mcp.as`,
 * protocol 1.3.0), and `serverName(id)` when it declares none.
 *
 * The host names no module. `kehikot.claude` derives `claude`, which in Claude
 * Code's own list of servers reads as something else entirely, and the fix is
 * not a table of better names here: the module says what it is called, in the
 * one document it already says everything else in. The protocol holds the
 * shape — lowercase, no whitespace, cannot start with `-` — so what arrives
 * here is already safe to hand to `claude mcp add` as an argument.
 *
 * Every reader of a door's name goes through this: `doorFor` for the writer,
 * `awarenessOf` (which is given the declared name) for the reader, and the
 * sweep and the two endpoints in `server.ts` through those.
 */
export function doorName(id: string, declared?: string | null): string {
  return declared || serverName(id)
}

/**
 * The name another registered module's door holds, as far as this host can
 * tell — or `null` when it has no door to hold one.
 *
 * A module that is answering says: its declared name, the derived one, or no
 * MCP door at all. A module that is NOT answering cannot say, and is taken to
 * hold the name its id derives: it held that name the last time this host
 * registered it, and a name is not freed by its owner being asleep.
 */
export function heldName(presence: Pick<Presence, 'id' | 'module'> | undefined, id: string): string | null {
  if (!presence?.module) return serverName(id)
  return presence.module.mcp ? doorName(id, presence.module.mcp.as) : null
}

/**
 * Why a DECLARED name cannot be used, in one sentence — or `null` when it can.
 *
 * Only a declared name is refused. A derived name that collides is the old
 * behaviour and stays what it was: it arrives as `elsewhere`, and the window
 * says where the entry points. A module that ASKS for a name is different: it
 * is asking for the host's own, or for one another module's door already has,
 * and granting it would have two doors taking turns at one entry in somebody's
 * configuration. So that module's door is refused — the module still frames;
 * it is its door that is not registered — and when two modules declare the
 * same name both are, since neither asked first in any sense this host keeps.
 *
 * `others` maps every OTHER registered module's id to the name it holds
 * (`heldName`).
 */
export function nameRefusal(id: string, declared: string | null | undefined, others: ReadonlyMap<string, string | null>): string | null {
  if (!declared) return null
  if (declared === HOST_ID) {
    return `${id} asks for its door to be connected as "${declared}", which is this host's own door, so its door is not connected. The module has to declare another name in its manifest (mcp.as).`
  }
  for (const [other, held] of others) {
    if (other === id || held !== declared) continue
    return `${id} asks for its door to be connected as "${declared}", which is the name of ${other}'s door, so its door is not connected. One of the two has to declare another name in its manifest (mcp.as).`
  }
  return null
}
