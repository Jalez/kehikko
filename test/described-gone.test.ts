import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { DescribedWatch, LISTENING_MS, whenFolderGone } from '../server/projects/describedWatch.ts'

/* A project folder moved away is heard at once by its parent's watch: the host follows it then, not on a 5 s clock. */
describe('a watched folder heard gone', () => {
  const made: string[] = []
  afterEach(() => {
    for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  test('tells whoever listens, with its path, and stops watching it', async () => {
    const parent = mkdtempSync(join(tmpdir(), 'described-gone-'))
    made.push(parent)
    const path = join(parent, 'project')
    mkdirSync(path)
    const watch = new DescribedWatch<string>()
    const heard: string[] = []
    const stop = whenFolderGone((one) => heard.push(one))
    expect(watch.watched(path)).not.toBeNull()
    await Bun.sleep(LISTENING_MS * 2)
    renameSync(path, join(parent, 'moved'))
    for (let waited = 0; waited < 5_000 && !heard.length; waited += 50) await Bun.sleep(50)
    stop()
    watch.unwatchAll()
    expect(heard).toEqual([path])
    expect(watch.of(path)).toBeUndefined()
  })
})
