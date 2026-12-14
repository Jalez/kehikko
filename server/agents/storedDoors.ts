import type { Database } from 'bun:sqlite'

import { knownDoors, rememberedMcp } from '../projects/known.ts'
import type { DoorSeen } from './placeRoutes.ts'

/**
 * The MCP doors `POST /host/place` hands a session, from what this host keeps (#691): each registered module's door as
 * its last manifest declared it (`knownDoors`, replaced on every sweep that reads one), at the address its registration
 * gives now (`rememberedMcp`), on its stable address (`stable`, the server's `agentDoorUrl`).
 *
 * It replaced a live sweep. An agent module asks for a conversation's doors when it starts or resumes one, and waits
 * 1.5 s (the agent kit's `hostPlace`); the host answered only after sweeping every registered module, each manifest given
 * 2.5 s. On a restarted host — every module starting at once — that was never in time, so the module gave up and the
 * conversation was resumed with no Kehikot doors of its own: no place token, so no longer known as a session, at Root
 * and at every depth. A sweep says which modules ANSWER now; a door is where a module answers when it does, and the
 * stable address wakes one that sleeps. So what is handed needs no sweep, and the answer waits for none.
 *
 * One `known_doors` read; no network, no file read. A module never seen running has no door kept, and none is handed
 * until its first manifest is read — as before, when only answering modules had one.
 */
export function storedDoors(
  db: Database,
  registrations: readonly { id: string; url: string }[],
  stable: (id: string, url: string) => string,
): DoorSeen[] {
  const kept = knownDoors(db)
  return registrations.flatMap((registration) => {
    const door = rememberedMcp(kept.get(registration.id), registration.url)
    if (!door) return []
    return [{ module: registration.id, declared: door.as ?? null, url: stable(registration.id, door.url), transport: door.transport === 'sse' ? ('sse' as const) : ('http' as const) }]
  })
}
