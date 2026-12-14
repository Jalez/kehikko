import { describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { sourceSoon } from '../server/modules/source.ts'

/* Where a module runs from, said by a sweep without waiting for it (`sourceSoon` in `server/modules/source.ts`). */

const none = { listenerOf: async () => null, cwdOf: async () => null }

function checkout(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'kehikot-source-soon-')))
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' })
  git('init', '-q', '-b', 'main')
  writeFileSync(join(dir, 'a'), 'a')
  git('add', '.')
  git('-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'a')
  return dir
}

describe('a sweep does not wait for where a module runs from', () => {
  test('the first sweep says what was kept (nothing), reads beside it, and says it moved once the reading is in', async () => {
    const dir = checkout()
    let moved = 0
    const first = sourceSoon('kehikot.soon', 'http://127.0.0.1:1', dir, false, none, () => moved++)
    expect(first).toBeNull()
    const until = Date.now() + 5000
    while (moved === 0 && Date.now() < until) await Bun.sleep(10)
    expect(moved).toBe(1)
    const next = sourceSoon('kehikot.soon', 'http://127.0.0.1:1', dir, false, none, () => moved++)
    expect(next?.branch).toBe('main')
    await Bun.sleep(20)
    expect(moved).toBe(1)
  })

  test('a reading that says the same as before is no news', async () => {
    const dir = join(tmpdir(), 'kehikot-source-soon-not-there')
    let moved = 0
    expect(sourceSoon('kehikot.gone', 'http://127.0.0.1:2', dir, false, none, () => moved++)).toBeNull()
    await Bun.sleep(50)
    expect(moved).toBe(0)
  })
})
