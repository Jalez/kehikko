import { expect } from 'bun:test'
import { join } from 'node:path'
import { browserTest } from './browser-gate.ts'
browserTest('diag: bar layout dump', () => {
  const root = join(import.meta.dir, '..')
  const run = Bun.spawnSync([process.env.NODE ?? 'node', join(root, 'diag/bar-dump.mjs')], { cwd: root, stdout: 'pipe', stderr: 'pipe', timeout: 200_000 })
  console.error(run.stdout.toString() + run.stderr.toString())
  expect('dumped').toBe('see above')
}, 220_000)
