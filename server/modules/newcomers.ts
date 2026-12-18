/**
 * Whether a module is registered here: one registered a moment ago is looked for on disk before it is told no.
 * `server.ts` makes ONE of these (`registeredNow`), and every route that refuses an id it does not know asks it — a
 * module's server (`/host/server-ask`, `/host/news`), the page relaying a frame (`/host/call`), messages, the
 * spaces' edits, notices and service calls (#1087). A route that checks `callers` alone brings this race back.
 *
 * What the host knows is what its last sweep read, and the next comes when the registry's watch has settled
 * (`registryWatch.ts`), later still on macOS. A module asks as soon as it is up, so one just installed was told
 * `unknown-module`, which means "never" and not "ask again" (`answers.ts`). It only did not happen to the first module
 * of all: a host that knew none swept before it answered.
 *
 * A sweep follows only when the registry does name the module, so a made-up id costs one look at a folder, and none
 * again for `AGAIN_MS`.
 */
export interface NewcomerDeps {
  /** Whether the last sweep read it (`ModuleBook.callers`). */
  has(id: string): boolean
  /** Whether the registry names it now (`readRegistrations`). */
  onDisk(id: string): Promise<boolean>
  /** A sweep that began now or later, never one already out: that one may have read the registry before. */
  sweep(): Promise<unknown>
  /* Seam, for tests: the clock. */
  now?: () => number
}

/** How long a module that was not on disk is not looked for again. */
export const AGAIN_MS = 1_000
/** How many such ids are kept; a program that makes up more is only looked up again. */
const KEPT = 64

export function newcomers(deps: NewcomerDeps): (id: string) => Promise<boolean> {
  const now = deps.now ?? Date.now
  const missed = new Map<string, number>()
  return async (id) => {
    if (deps.has(id)) return true
    const at = missed.get(id)
    if (at !== undefined && now() - at < AGAIN_MS) return false
    if (await deps.onDisk(id)) await deps.sweep()
    if (deps.has(id)) {
      missed.delete(id)
      return true
    }
    if (missed.size >= KEPT) missed.clear()
    missed.set(id, now())
    return false
  }
}
