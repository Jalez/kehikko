import type { Presence } from './discover.ts'
import { startable } from './launch.ts'
import type { Registration } from './registrations.ts'
import type { Staleness } from './stale.ts'
import { generationsOf, proveListener, systemProcesses, within } from './takeover.ts'

interface KeptDeps {
  registered: ReadonlyMap<string, Registration>
  /** The last sweep's reading; none before the first. */
  presences(): Promise<readonly Presence[]>
  /** Whether this host holds the module's process. */
  holds(id: string): boolean
  staleness: Staleness
  spokenName(id: string): string
}

/**
 * The running modules set to keep running that this host can restart: the ones whose row offers
 * "Restart now". Held by this host, or proven to be the module (`proveListener`, its folder or the
 * generation before it) — a copy somebody runs from their own folder is not, and "Restart now" would
 * only be refused there: that one is `outside`. Asks the system only about kept modules this host does not hold.
 */
export async function keptAndRunning({ registered, presences, holds, staleness, spokenName }: KeptDeps): Promise<{ kept: string[]; outside: string[] }> {
  const out: string[] = []
  const outside: string[] = []
  for (const presence of await presences()) {
    const registration = registered.get(presence.id)
    if (!presence.reached || registration?.keep !== true) continue
    if (holds(presence.id)) {
      out.push(presence.id)
      continue
    }
    const can = startable(registration)
    const proof = can.ok ? await proveListener(can.run, systemProcesses) : null
    if (!can.ok || proof?.kind !== 'proven') {
      /* Answering as the module, from somewhere this host cannot prove: somebody's own copy. */
      if (presence.module && proof?.kind === 'unproven') outside.push(presence.id)
      continue
    }
    out.push(presence.id)
    /* Proven, and running from the folder an update moved aside: the version before, said as stale
       (`Staleness.leftBehind`), which the row shows with "Restart now". Forgotten at its next start. */
    const pid = can.run.port === null ? null : await systemProcesses.listenerOf(can.run.port).catch(() => null)
    const cwd = pid === null ? null : await systemProcesses.cwdOf(pid)
    const before = generationsOf(can.run.dir)[1]
    if (cwd !== null && before !== undefined && within(cwd, before) && staleness.staleness(presence.id) === null) {
      staleness.leftBehind(presence.id, `${spokenName(presence.id)} still runs the version from before its last update, from ${before}.`)
    }
  }
  return { kept: out, outside }
}
