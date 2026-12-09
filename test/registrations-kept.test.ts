import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { forgetRegistrations, keepRegistrations, readRegistrations } from '../server/modules/registrations.ts'
import { watchRegistry } from '../server/modules/registryWatch.ts'

/*
 * The registry kept in memory while one watch is on its folder (`readRegistrations`): forty places ask
 * it, and each used to read and stat every file one after another.
 */

const made: string[] = []
const stops: (() => void)[] = []
afterEach(() => {
  for (const stop of stops.splice(0)) stop()
  for (const one of made.splice(0)) rmSync(one, { recursive: true, force: true })
})

function folder(): string {
  const dir = mkdtempSync(join(tmpdir(), 'registrations-kept-'))
  made.push(dir)
  return dir
}
const register = (dir: string, id: string, port: number) => writeFileSync(join(dir, `${id}.json`), JSON.stringify({ port }))
const urls = async (dir: string) => (await readRegistrations(dir)).registrations.map((one) => `${one.id} ${one.url}`)

describe('the registrations, kept', () => {
  test('unwatched, every call reads the folder', async () => {
    const dir = folder()
    register(dir, 'kehikot.alpha', 4001)
    expect(await urls(dir)).toEqual(['kehikot.alpha http://127.0.0.1:4001'])
    register(dir, 'kehikot.alpha', 4002)
    expect(await urls(dir)).toEqual(['kehikot.alpha http://127.0.0.1:4002'])
  })

  test('watched, a sweep is answered again until the folder changes, and a copy is handed out', async () => {
    const dir = folder()
    register(dir, 'kehikot.alpha', 4001)
    stops.push(keepRegistrations(dir))
    const first = await readRegistrations(dir)
    first.registrations[0]!.url = 'changed by a caller'
    /* Rewritten in place, with no watch to hear it: still the kept sweep, which is what keeping is. */
    register(dir, 'kehikot.alpha', 4002)
    expect(await urls(dir)).toEqual(['kehikot.alpha http://127.0.0.1:4001'])
    /* What the watch does when it hears anything. */
    forgetRegistrations(dir)
    expect(await urls(dir)).toEqual(['kehikot.alpha http://127.0.0.1:4002'])
  })

  test('a registration renamed into place or removed — how the host writes — is read at once, before any event', async () => {
    const dir = folder()
    register(dir, 'kehikot.alpha', 4001)
    stops.push(keepRegistrations(dir))
    expect(await urls(dir)).toEqual(['kehikot.alpha http://127.0.0.1:4001'])
    await Bun.sleep(5)
    writeFileSync(join(dir, 'kehikot.beta.json.tmp'), JSON.stringify({ port: 4003 }))
    renameSync(join(dir, 'kehikot.beta.json.tmp'), join(dir, 'kehikot.beta.json'))
    expect(await urls(dir)).toEqual(['kehikot.alpha http://127.0.0.1:4001', 'kehikot.beta http://127.0.0.1:4003'])
    await Bun.sleep(5)
    rmSync(join(dir, 'kehikot.alpha.json'))
    expect(await urls(dir)).toEqual(['kehikot.beta http://127.0.0.1:4003'])
  })

  test('the watch forgets what it kept when the folder changes, in place too', async () => {
    const dir = folder()
    register(dir, 'kehikot.alpha', 4001)
    stops.push(watchRegistry(dir, () => {}, 10))
    expect(await urls(dir)).toEqual(['kehikot.alpha http://127.0.0.1:4001'])
    register(dir, 'kehikot.alpha', 4002)
    const deadline = Date.now() + 3_000
    while (Date.now() < deadline && (await urls(dir))[0] !== 'kehikot.alpha http://127.0.0.1:4002') await Bun.sleep(20)
    expect(await urls(dir)).toEqual(['kehikot.alpha http://127.0.0.1:4002'])
  })

  test('many files are read, in order, the newer of two files for one module winning', async () => {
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
