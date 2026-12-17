import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { readAllowlist } from './allow.mjs'
import { RULES } from './invariants.js'

/*
 * `test/ui/allowlist.json` holds the UI violations that were there when the gate went up, and only shrinks:
 * an entry is taken off when what it allows is fixed, and a branch never adds one. A new violation is fixed,
 * not listed. (A rule that is wrong is changed in `test/ui/invariants.js` and `docs/ui-rules.md` instead,
 * where a reviewer reads it.)
 */

const list = readAllowlist()
/* An entry's key. Main's list may still be the older shape, keyed on `where`. */
const keyOf = (one: { rule: string; who?: string; where?: string; within?: string }) => `${one.rule}|${one.who ?? one.where ?? ''}|${one.within ?? ''}`

test('every entry names a rule of docs/ui-rules.md, what it is, and why it is still there', () => {
  const rules = readFileSync(join(import.meta.dir, '..', '..', 'docs', 'ui-rules.md'), 'utf8')
  for (const one of list) {
    const known = RULES.includes(one.rule) || one.rule.startsWith('axe:') || one.rule.startsWith('lint:')
    expect(known, `${one.rule} is not a rule`).toBe(true)
    const named = one.rule.startsWith('axe:') ? 'axe' : one.rule
    expect(rules.includes(`\`${named}\``), `${named} is not in docs/ui-rules.md`).toBe(true)
    /* What the element is, never the path it sits on: the same element rendered in another place is the same finding. */
    expect(typeof one.who === 'string' && one.who.length > 0, `${one.rule}: no who`).toBe(true)
    expect('where' in one, `${one.rule} — ${one.who}: say who and within, not a where path`).toBe(false)
    expect(one.who.includes(' › ') || (one.within ?? '').includes(' › '), `${one.rule} — ${one.who}: who and within are one element each`).toBe(false)
    expect((one.why ?? '').length > 10, `${one.rule} — ${one.who}: say why it is allowed`).toBe(true)
  }
  const keys = list.map(keyOf)
  expect(keys.length).toBe(new Set(keys).size)
})

test('the allow list only shrinks: no rule and issue holds more entries than on main', () => {
  /* Against the list where this branch left main (its merge base), not main now: main shrinking the list after
     a branch was cut is not the branch growing it. On a merge commit the merge base is main itself. */
  const git = (...args: string[]) => Bun.spawnSync(['git', ...args], { cwd: import.meta.dir, stdout: 'pipe', stderr: 'pipe' })
  const base = git('merge-base', 'HEAD', 'origin/main')
  const from = base.exitCode === 0 ? base.stdout.toString().trim() : 'origin/main'
  const run = git('show', `${from}:test/ui/allowlist.json`)
  /* Before the list is on main (the change that brings it) there is nothing to shrink from. */
  if (run.exitCode !== 0) return
  const before = readAllowlist(run.stdout.toString())
  const had = new Set(before.map(keyOf))
  /* An entry may be said again more exactly (where the checker learned to say it), under the same rule and issue:
     what may not grow is how many entries a rule and its issue hold. */
  const count = (entries: readonly { rule: string; ref?: string }[]) => {
    const out = new Map<string, number>()
    for (const one of entries) out.set(`${one.rule}|${one.ref ?? ''}`, (out.get(`${one.rule}|${one.ref ?? ''}`) ?? 0) + 1)
    return out
  }
  const mainCount = count(before)
  const grown = [...count(list)].filter(([key, n]) => n > (mainCount.get(key) ?? 0)).map(([key, n]) => `${key}: ${n}, main has ${mainCount.get(key) ?? 0}`)
  expect(grown, `fix these instead of allowing them (compared with ${from.slice(0, 8)}, where this branch left main; if you did not add them, merge main in)`).toEqual([])
  /* And a respelled entry keeps a reason. */
  for (const one of list.filter((entry) => !had.has(keyOf(entry)))) expect((one.ref ?? '').length > 0, `${one.rule} — ${one.who}: a respelled entry names its issue`).toBe(true)
})

test('focus-not-lost is never allowed: the page keeps focus off the body itself (src/host/focusKeep.ts, gh#845)', () => {
  /* Every press puts focus somewhere meaningful through one mechanism; a press it misses is fixed there or by a
     `data-focus-return` on the control, never listed — not even as a wildcard for a whole role such as menuitem*. */
  const listed = list.filter((one) => one.rule === 'focus-not-lost').map((one) => `${one.who}${one.within ? ` within ${one.within}` : ''}`)
  expect(listed).toEqual([])
})
