// @ts-check
/**
 * The allow list of UI violations that were there when the gate went up (`test/ui/allowlist.json`), and
 * the one way to ask it. It only shrinks: `test/ui/allowlist.test.ts` fails a branch that adds to it.
 *
 * An entry is `{ rule, who, within?, why, ref? }`, matched against what the element IS, never the path it sits
 * on (the same switch in a tab panel and in a scroll area is the same finding):
 *
 *  - `who` is a violation's `who` (`test/ui/invariants.js`: its role or tag, then its `data-testid` or else its
 *    accessible name), or the same with `*` for any run of characters;
 *  - `within`, if given, is one of its named ancestors (any of the violation's `inside`), with `*` the same way —
 *    to say "anything in the app footer" or "the step line of the failed module's row".
 *
 * `why` says why it is still there; `ref` is the issue or space that will take it off.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ALLOWLIST = join(dirname(fileURLToPath(import.meta.url)), 'allowlist.json')

/** @typedef {{ rule: string, who: string, within?: string, why: string, ref?: string }} Allowed */

/** @returns {Allowed[]} */
export function readAllowlist(text = readFileSync(ALLOWLIST, 'utf8')) {
  const parsed = JSON.parse(text)
  if (!Array.isArray(parsed.allowed)) throw new Error('test/ui/allowlist.json: no "allowed" list')
  return parsed.allowed
}

const glob = (pattern) => new RegExp(`^${pattern.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`)

const globs = new Map()
const matches = (pattern, text) => {
  if (!pattern.includes('*')) return pattern === text
  if (!globs.has(pattern)) globs.set(pattern, glob(pattern))
  return globs.get(pattern).test(text)
}

/** Does the list hold this violation? */
export function allowedBy(list, one) {
  const inside = Array.isArray(one.inside) ? one.inside : []
  return (
    list.find(
      (entry) => entry.rule === one.rule && matches(entry.who, String(one.who ?? one.where ?? '')) && (!entry.within || inside.some((up) => matches(entry.within, up))),
    ) ?? null
  )
}

let cached = null
/** Against the list on disk, read once. */
export function allowed(one) {
  cached ??= readAllowlist()
  return Boolean(allowedBy(cached, one))
}
