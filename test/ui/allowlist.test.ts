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

test('every entry names a rule of docs/ui-rules.md, where it is, and why it is still there', () => {
  const rules = readFileSync(join(import.meta.dir, '..', '..', 'docs', 'ui-rules.md'), 'utf8')
  for (const one of list) {
    const known = RULES.includes(one.rule) || one.rule.startsWith('axe:') || one.rule.startsWith('lint:')
    expect(known, `${one.rule} is not a rule`).toBe(true)
    const named = one.rule.startsWith('axe:') ? 'axe' : one.rule
    expect(rules.includes(`\`${named}\``), `${named} is not in docs/ui-rules.md`).toBe(true)
    expect(one.where.length > 0, `${one.rule}: no where`).toBe(true)
    expect((one.why ?? '').length > 10, `${one.rule} — ${one.where}: say why it is allowed`).toBe(true)
  }
  const keys = list.map((one) => `${one.rule}|${one.where}`)
  expect(keys.length).toBe(new Set(keys).size)
})

test('the allow list only shrinks: nothing on it that main’s does not hold', () => {
  const run = Bun.spawnSync(['git', 'show', 'origin/main:test/ui/allowlist.json'], { cwd: import.meta.dir, stdout: 'pipe', stderr: 'pipe' })
  /* Before the list is on main (the change that brings it) there is nothing to shrink from. */
  if (run.exitCode !== 0) return
  const main = new Set(readAllowlist(run.stdout.toString()).map((one) => `${one.rule}|${one.where}`))
  const added = list.filter((one) => !main.has(`${one.rule}|${one.where}`)).map((one) => `${one.rule} — ${one.where}`)
  expect(added, 'fix these instead of allowing them').toEqual([])
})
