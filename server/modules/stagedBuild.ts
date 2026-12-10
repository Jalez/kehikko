/**
 * Whether a copy made beside an installed module (`gitCopy` in `installs.ts`: a git copy of a release, for an
 * installed bundle whose release has no bundle) may be swapped in, from what building it came to (`ModuleBuilds`).
 *
 * It is swapped in only with its build there: `built` now, or `current` already, or `none` for a module that has not
 * adopted ready-built copies and runs from source anyway. Anything else — failed, refused, or put off (`deferred`,
 * which a copy nothing runs must never be: `running` in `supervisorWiring.ts` judges the folder) — would start the
 * module in development mode, so the copy is not swapped in and the installed one, with its build, stays.
 *
 * Why this exists: a release with no bundle was cloned and installed beside a RUNNING module, its build asked for by
 * the module's id, put off because that module was running, and then the copy was swapped in and started with no
 * `dist/` at all — its `run.sh` fell back to Vite, silently.
 */

import type { Copy } from './moduleBuilds.ts'

const SERVABLE = new Set(['built', 'current', 'none'])

/** Why the copy may not be swapped in, in words, or null when it may. */
export function stagedUnbuilt(built: unknown, name: string, tag: string): string | null {
  const kind = typeof built === 'object' && built !== null && typeof (built as { kind?: unknown }).kind === 'string' ? (built as { kind: string }).kind : 'unknown'
  if (SERVABLE.has(kind)) return null
  const why = typeof (built as { why?: unknown } | null)?.why === 'string' ? `: ${(built as { why: string }).why}` : kind === 'deferred' ? ': it was put off' : ''
  return `${name} ${tag} was not built (${kind}${why}), so it is not put in place: the version it runs now stays until its build can be made.`
}

/**
 * Build a staged copy and say whether it may be swapped in: null when it may, or why not, with the staged copy swept.
 * With no builder (a host that builds nothing) there is nothing to wait for.
 */
export async function buildStaged(
  deps: { build?: (copy: Copy) => Promise<unknown>; bundles?: { sweepIncoming(id: string): void } | null },
  copy: Copy,
  tag: string,
  job: { say(step: 'building'): void } | null,
): Promise<string | null> {
  if (!deps.build) return null
  job?.say('building')
  const built = await deps.build(copy).catch((error: unknown) => ({ kind: 'failed', why: String(error) }))
  const unbuilt = stagedUnbuilt(built, copy.name, tag)
  if (unbuilt) deps.bundles?.sweepIncoming(copy.id)
  return unbuilt
}
