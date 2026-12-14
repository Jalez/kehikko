// @ts-check
/**
 * The allow list of UI violations that were there when the gate went up (`test/ui/allowlist.json`), and
 * the one way to ask it. It only shrinks: `test/ui/allowlist.test.ts` fails a branch that adds to it.
 *
 * An entry is `{ rule, where, why, ref? }`: `where` is the `where` a violation is reported with
 * (`test/ui/invariants.js`), or the same with `*` for any run of characters. `why` says why it is still
 * there; `ref` is the issue or space that will take it off.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ALLOWLIST = join(dirname(fileURLToPath(import.meta.url)), 'allowlist.json')

/** @typedef {{ rule: string, where: string, why: string, ref?: string }} Allowed */

/** @returns {Allowed[]} */
export function readAllowlist(text = readFileSync(ALLOWLIST, 'utf8')) {
  const parsed = JSON.parse(text)
  if (!Array.isArray(parsed.allowed)) throw new Error('test/ui/allowlist.json: no "allowed" list')
  return parsed.allowed
}

const glob = (pattern) => new RegExp(`^${pattern.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`)

/** Does the list hold this violation? */
export function allowedBy(list, one) {
  return list.find((entry) => entry.rule === one.rule && (entry.where === one.where || (entry.where.includes('*') && glob(entry.where).test(one.where)))) ?? null
}

let cached = null
/** Against the list on disk, read once. */
export function allowed(one) {
  cached ??= readAllowlist()
  return Boolean(allowedBy(cached, one))
}
