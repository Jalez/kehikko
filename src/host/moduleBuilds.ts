import { z } from 'zod'

/**
 * How an installed module is said to run, in words — the page's side of
 * `server/modules/moduleBuilds.ts`, which builds them. Pure.
 *
 * An installed copy that can be built is built once, on this machine, when it
 * is installed or updated; its `run.sh` then serves that build ("ready-built")
 * while it is the commit checked out, and the module's source through Vite
 * otherwise ("from source"). A build that does not finish is never an error a
 * person has to act on: the module works, from source, and the words say so
 * plainly and point at the log.
 */

/** What the Updates menu is told about one module's build: only the two worth a line. */
export const buildToldSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('preparing') }),
  z.object({ state: z.literal('failed'), why: z.string() }),
  /* Started from source because its build was missing; built beside it, served from its next start (#782). */
  z.object({ state: z.literal('unbuilt'), built: z.boolean().default(false) }),
])

export type BuildTold = z.infer<typeof buildToldSchema>

/** How an installed copy runs, for its details. Mirrors `buildOf` in `server/server.ts`. */
export const buildDetailsSchema = z.object({
  ready: z.boolean(),
  /** Read from what the running process said at its start, or (a module the host did not start) from the disk. */
  seen: z.enum(['running', 'disk']).default('disk'),
  preparing: z.boolean().default(false),
  failed: z.object({ why: z.string(), lines: z.array(z.string()).default([]), log: z.string() }).nullable().default(null),
})

export type BuildDetails = z.infer<typeof buildDetailsSchema>

/** While it is being built, after an install or an update. */
export function preparingSaid(name: string): string {
  return `Preparing ${name}…`
}

/** Its build did not finish: it works, from source. */
export function fromSourceSaid(name: string): string {
  return `${name} works, but its build didn't finish. The log says why.`
}

/** Started from source because its build was not there: never tried yet, being made, or made and served from its next start. */
export function unbuiltSaid(name: string, built: boolean): string {
  return built
    ? `${name} runs from source until its next start, which serves the build just made.`
    : `${name} runs from source: its build was never made. It is being built now, and its next start serves it.`
}

/** The module's details: which of the two it runs as. */
export function runsAsSaid(details: Pick<BuildDetails, 'ready'>): string {
  return details.ready ? 'Ready-built' : 'Running from source'
}
