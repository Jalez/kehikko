import type { Occupied } from './portTaken.ts'

/**
 * What stopping a module so it can be started again comes to, decided before anything is stopped.
 *
 * `haltForRestart` in `server/supervisor/restarts.ts` asks this and then does what it says; the
 * lifecycle model (`test/lifecycle/model.ts`) asks the same function about every state it reaches. So the
 * order of the refusals — "Restart module" is held to the child this host holds, a port somebody
 * else holds is moved off, `keep` is not stopped without a person's two presses — is written once,
 * and the model checks the code rather than a copy of it.
 *
 *  - `not-running`: nothing answers; a hung child of this host's is stopped first.
 *  - `refuse`: nothing is stopped. `started-outside` is `STARTED_OUTSIDE` (also a kept module's port
 *    answered by a copy this host can neither hold nor prove); `plain-foreign` is a
 *    plain restart that will not move a module off a port another program holds; `kept` is
 *    `keptSentence`.
 *  - `move`: another program holds the port; the module goes to another one (`portTaken.ts`).
 *  - `stop-anyway`: kept, and a person pressed Restart anyway twice (`anyway.ts`).
 *  - `halt`: the held child is stopped, or, when this host holds none, the listener is taken over
 *    only if it is proven to be the module (`takeOver` in `takeover.ts`).
 */
export type HaltPlan =
  | { do: 'not-running' }
  | { do: 'refuse'; refusal: 'started-outside' | 'plain-foreign' | 'kept' }
  | { do: 'move' }
  | { do: 'stop-anyway' }
  | { do: 'halt' }

export interface HaltFacts {
  /** Something answers at the registration's address. */
  reached: boolean
  /** There is a registration on disk (a restart of an id with none judges no port). */
  registered: boolean
  /** "Restart module": held to the child this host started. */
  heldOnly: boolean
  /** This host holds a live child for it (`Nursery.holds`). */
  holds: boolean
  /** Its registration says `keep`. */
  keep: boolean
  /** A plain restart (`restartPlain`): never moves the module. */
  plain: boolean
  /** A person's second press on Restart anyway. */
  anyway: boolean
  /** Who holds the port, asked only when it matters (`judge` over `proveListener`). */
  occupied(): Promise<Occupied>
}

export async function planHalt(f: HaltFacts): Promise<HaltPlan> {
  if (!f.reached) return { do: 'not-running' }
  if (f.heldOnly && !f.holds) return { do: 'refuse', refusal: 'started-outside' }
  /* Before `keep`, because nothing of the module's is stopped by a move; except a kept module whose
     own process this host still holds, which is not stopped to do it. */
  if (f.registered && !(f.keep && f.holds)) {
    const occupied = (await f.occupied()).kind
    if (occupied === 'foreign') return f.plain ? { do: 'refuse', refusal: 'plain-foreign' } : { do: 'move' }
    /* Kept, answering as the module, and neither held nor proven: somebody's own copy. Saying "set to
       stay running" there would send them to Restart now, which refuses it too; this names their act. */
    if (occupied === 'held' && f.keep && !f.holds && !f.anyway) return { do: 'refuse', refusal: 'started-outside' }
  }
  if (f.keep) return f.anyway ? { do: 'stop-anyway' } : { do: 'refuse', refusal: 'kept' }
  return { do: 'halt' }
}
