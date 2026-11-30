import { WORK_QUEUE, serviceDescriptor } from 'kehikot-module-protocol'

import type { Presence } from './discover.ts'
import type { Registration } from './registrations.ts'
import type { HolderSeen } from './restartHold.ts'

/**
 * What this host sees of the module that holds an app restart (`restartHold.ts`, `check`): its own
 * states, and one look at the module where its registration says now.
 *
 * What the host states is not enough to call a holder stopped: "stopped by the person" outlives a start
 * in a terminal. So that, and a failure, count only when nothing answers as the module, and a module
 * answering as itself is there whatever is stated. `sleeping` is not read: a holder is needed while it
 * holds (`wantedNow` in `server.ts`), so the host does not stop it for being idle, and one that sleeps
 * all the same does not answer.
 */
export interface HolderDeps {
  /** The host is starting, installing, updating or restarting it, or is about to. */
  inHand(module: string): boolean
  /** It is not started on its own: the person stopped it, or its process ended and the host gave up. */
  stopped(module: string): boolean
  /** The host's own record says it was uninstalled. */
  uninstalled(module: string): boolean
  /** Its registration as it is on disk; null when there is none, or it could not be read. */
  registration(module: string): Promise<Registration | null>
  /** One look at it, bounded (`look` in `discover.ts`, `HOLD_LOOK_MS`). */
  look(registration: Registration): Promise<Pick<Presence, 'condition' | 'module'>>
}

export function holderLook(deps: HolderDeps): (module: string) => Promise<HolderSeen> {
  return async (module) => {
    if (deps.inHand(module)) return 'in-hand'
    const registration = await deps.registration(module)
    if (!registration && deps.uninstalled(module)) return 'uninstalled'
    const presence = registration ? await deps.look(registration).catch(() => null) : null
    /* Taken in hand while it was looked at: not answering is the host's own doing. */
    if (deps.inHand(module)) return 'in-hand'
    if (presence?.condition !== 'ready') return deps.stopped(module) ? 'stopped' : 'silent'
    const services = presence.module?.services ?? {}
    const holds = Object.hasOwn(services, WORK_QUEUE) && serviceDescriptor(WORK_QUEUE, services[WORK_QUEUE])?.hold
    return holds ? 'answers' : 'withdrawn'
  }
}
