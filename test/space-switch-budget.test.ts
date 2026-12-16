import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/*
 * The space switch's ceilings (`dev/perf/space-switch-budget.json`, held by `dev/space-switch.drive.mjs`
 * in CI's browser job) only go down: against `origin/main`'s, none is removed and none is raised. Made a
 * number better? Lower its `max` with a line of `history`. Over one? Make it better again.
 */

type Budget = { id: string; engine: string; reading: string; reducedMotion?: boolean; max: number; history: { on: string; max: number; why: string }[] }
const FILE = 'dev/perf/space-switch-budget.json'
const root = join(import.meta.dir, '..')
const now: Budget[] = JSON.parse(readFileSync(join(root, FILE), 'utf8')).budgets

test('every space-switch budget says what it holds, and its history ends at its max', () => {
  const ids = new Set<string>()
  for (const one of now) {
    expect(ids.has(one.id)).toBe(false)
    ids.add(one.id)
    expect(['chromium', 'webkit']).toContain(one.engine)
    expect(typeof one.reading).toBe('string')
    expect(one.max).toBeGreaterThanOrEqual(0)
    expect(one.history.at(-1)?.max).toBe(one.max)
  }
})

test("no space-switch budget is removed or raised against main's", () => {
  const read = Bun.spawnSync(['git', 'show', `origin/main:${FILE}`], { cwd: root, stdout: 'pipe', stderr: 'pipe' })
  /* Main has none yet (the change that adds them): nothing to hold this one to. */
  if (read.exitCode !== 0) return
  const was: Budget[] = JSON.parse(read.stdout.toString()).budgets
  for (const one of was) {
    const kept = now.find((other) => other.id === one.id)
    expect(kept ? `${one.id} kept` : `${one.id} removed`).toBe(`${one.id} kept`)
    expect(kept!.max).toBeLessThanOrEqual(one.max)
  }
})
