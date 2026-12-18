/**
 * Bun's allocator thread (mimalloc's "scavenger"), off in the module host, and in the app's host by the desktop shell.
 * It wakes once for nearly every wake of the process, idle included, and memory settles at the same size without it.
 *
 * mimalloc reads the variable only as a process starts, so it is the environment's, and it is dropped from this
 * process's own as soon as it runs (here, on import; in the module host, `moduleHost/main.ts`): nothing either starts
 * may inherit it. An agent's session is a Bun program of the person's, and its memory is not ours to decide.
 */
export const ALLOCATOR_ENV = 'MIMALLOC_SCAVENGER'

/** The value this host was started with, taken out of its environment. */
const own = process.env[ALLOCATOR_ENV]
delete process.env[ALLOCATOR_ENV]

/** What the module host is started with: off, unless this host was given a value of its own. */
export function allocatorEnv(given: string | undefined = own): Record<string, string> {
  return { [ALLOCATOR_ENV]: given || '0' }
}
