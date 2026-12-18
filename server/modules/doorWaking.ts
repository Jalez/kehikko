/**
 * What the host does for a call at a module's MCP door that found nothing answering and nothing bringing the
 * module up (`ProxyDeps.wake` in `moduleProxy.ts`; the rule is `doorWake` in `lifecycle.ts`).
 *
 * #707: after an app restart, a running conversation's door calls were refused "nothing answers" though the
 * module could be started. The rule was judged from the last sweep's registrations (`book.registered`), and a
 * restarted host has none until its first sweep ends — seconds, with every module asked at once. So the
 * module's own registration is read from the registry when the book does not hold it yet (one async read, only
 * for a call that found nothing answering) and kept where a sweep keeps it, so the start finds it too. A module
 * whose start failed is refused in words saying what failed, never with the bare "nothing answers".
 *
 * After a restart every conversation comes back at once, to every module: each module is begun once, in a turn of its
 * own (`startTurn`), or twenty starts in one go hold the host while the calls it is being started for wait.
 */
import { oncePerKey } from '../base/atOnce.ts'
import { startTurn } from '../base/startTurn.ts'
import { doorWake, failedDoorLine, personStoppedDoorLine } from './lifecycle.ts'
import type { Registration } from './registrations.ts'

export type Woken = { ok: true } | { ok: false; why: string } | null

export interface DoorWakingDeps {
  /** The last sweep's registrations (`book.registered`): read here, and added to when the registry has one it lacks. */
  registered: Map<string, Registration>
  /** The registration on disk. */
  registrationOf(id: string): Promise<Registration | null>
  personStopped(id: string): boolean
  /** What the host's last failed start of it said, if it failed. */
  failure(id: string): { line: string } | undefined
  startable(registration: Registration | null): { ok: boolean }
  name(id: string): string
  begin(id: string, why: string): void
  isStarting(id: string): boolean
}

export function doorWaking(deps: DoorWakingDeps): (id: string) => Promise<Woken> {
  const beginning = oncePerKey<void>()
  return async (id) => {
    if (!deps.registered.has(id)) {
      const registration = await deps.registrationOf(id)
      if (registration && !deps.registered.has(id)) deps.registered.set(id, registration)
    }
    const failed = deps.failure(id)
    const rule = doorWake({ personStopped: deps.personStopped(id), failed: failed !== undefined, registered: deps.registered.has(id), startable: deps.startable(deps.registered.get(id) ?? null).ok })
    if (rule === 'refuse') return { ok: false, why: personStoppedDoorLine(deps.name(id)) }
    if (rule === 'none' && failed) return { ok: false, why: failedDoorLine(deps.name(id), failed.line) }
    if (rule !== 'start') return null
    await beginning(id, async () => {
      await startTurn()
      if (!deps.isStarting(id)) deps.begin(id, 'an agent used its tools')
    })
    return deps.isStarting(id) ? { ok: true } : null
  }
}
