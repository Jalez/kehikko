import { afterEach, describe, expect, test } from 'bun:test'
import { chmodSync, mkdirSync, mkdtempSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { forgetRegistrations, readRegistrations } from '../server/modules/registrations.ts'

/*
 * What each registration file said is kept in memory with its inode, size and time (`readRegistrations`):
 * forty places ask, and each used to read and stat every file one after another. A call stats the files at
 * once and reads only one that changed — on macOS a watch's event can arrive after the next call, so the
 * stats, not the watch, decide.
 */

const made: string[] = []
afterEach(() => {
  forgetRegistrations()
  for (const one of made.splice(0)) {
    chmodSync(one, 0o755)
    rmSync(one, { recursive: true, force: true })
  }
})

function folder(): string {
  const dir = mkdtempSync(join(tmpdir(), 'registrations-kept-'))
  made.push(dir)
  return dir
}
const register = (dir: string, id: string, port: number) => writeFileSync(join(dir, `${id}.json`), JSON.stringify({ port }))
const urls = async (dir: string) => (await readRegistrations(dir)).registrations.map((one) => `${one.id} ${one.url}`)

describe('the registrations, kept', () => {
  test('a file that did not change is not read again', async () => {
    const dir = folder()
    register(dir, 'kehikot.alpha', 4001)
    /* Older than a moment: a file changed just now is always read again. */
    utimesSync(join(dir, 'kehikot.alpha.json'), new Date(Date.now() - 60_000), new Date(Date.now() - 60_000))
    expect(await urls(dir)).toEqual(['kehikot.alpha http://127.0.0.1:4001'])
    /* Unreadable now, and unchanged: what it said is still known, so it was not read. */
    chmodSync(join(dir, 'kehikot.alpha.json'), 0o000)
    expect(await urls(dir)).toEqual(['kehikot.alpha http://127.0.0.1:4001'])
    chmodSync(join(dir, 'kehikot.alpha.json'), 0o644)
  })

  test('a file rewritten in place is read again at once, before any watch could say so', async () => {
    const dir = folder()
    register(dir, 'kehikot.alpha', 4001)
    expect(await urls(dir)).toEqual(['kehikot.alpha http://127.0.0.1:4001'])
    register(dir, 'kehikot.alpha', 4002)
    expect(await urls(dir)).toEqual(['kehikot.alpha http://127.0.0.1:4002'])
  })

  test('a copy is handed out: a caller changing it changes nothing kept', async () => {
    const dir = folder()
    register(dir, 'kehikot.alpha', 4001)
    const first = await readRegistrations(dir)
    first.registrations[0]!.url = 'changed by a caller'
    expect(await urls(dir)).toEqual(['kehikot.alpha http://127.0.0.1:4001'])
  })

  test('a registration renamed into place or removed — how the host writes — is read at once', async () => {
    const dir = folder()
    register(dir, 'kehikot.alpha', 4001)
    expect(await urls(dir)).toEqual(['kehikot.alpha http://127.0.0.1:4001'])
    writeFileSync(join(dir, 'kehikot.beta.json.tmp'), JSON.stringify({ port: 4003 }))
    renameSync(join(dir, 'kehikot.beta.json.tmp'), join(dir, 'kehikot.beta.json'))
    expect(await urls(dir)).toEqual(['kehikot.alpha http://127.0.0.1:4001', 'kehikot.beta http://127.0.0.1:4003'])
    rmSync(join(dir, 'kehikot.alpha.json'))
    expect(await urls(dir)).toEqual(['kehikot.beta http://127.0.0.1:4003'])
  })

  test('many files are read, in order; one that will not read is said', async () => {
    const dir = folder()
    for (let i = 0; i < 40; i++) register(dir, `kehikot.m${String(i).padStart(2, '0')}`, 5000 + i)
    writeFileSync(join(dir, 'broken.json'), '{')
    mkdirSync(join(dir, 'not-a-file.json'))
    const swept = await readRegistrations(dir)
    expect(swept.registrations.length).toBe(40)
    expect(swept.registrations.map((one) => one.id)).toEqual([...swept.registrations.map((one) => one.id)].sort())
    expect(swept.rejected.map((one) => one.file.split('/').pop()).sort()).toEqual(['broken.json', 'not-a-file.json'])
  })
})
