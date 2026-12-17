import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { machineBaseFor } from '@/shared/moduleAddress.ts'
import { tagOf } from '../server/base/traffic.ts'
import { ensureDoorPlaces, issue, keepSaid, PLACE_PARAM } from '../server/messages/doorPlaces.ts'
import { tokenCaller } from '../server/messages/tokenCaller.ts'
import { DOOR_REASON, ModuleProxy } from '../server/modules/moduleProxy.ts'
import { createCanvas, open } from '../server/projects/canvases.ts'
import { addProject, projectById, type Project } from '../server/projects/projects.ts'

/*
 * A call nothing names is held until an `lsof` finds its process. A module's door never named the session its place
 * token belongs to, which cost one lookup per connection until every door answer ended its connection: then each call
 * waited for one, 1 ms became 16 (bee, dev/perf/door-bench.mjs).
 */

const MODULE = 'stand.agent'
const TOKEN = `token-${'1'.padStart(26, '0')}`
const nameOf = () => 'Agent'

let folder: string
let db: Database
let project: Project

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'token-caller-')))
  db = open(join(folder, 'frame.sqlite'))
  ensureDoorPlaces(db)
  const added = addProject(db, folder)
  project = projectById(db, (added as { project: Project }).project.id)!
  issue(db, TOKEN, MODULE, project.uid!)
})
afterEach(() => {
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

describe('who a place token names', () => {
  test('the session of the module that issued it, before its module said a place', () => {
    expect(tokenCaller(db, TOKEN, nameOf)).toEqual({ by: MODULE, via: 'process', caller: { kind: 'session', name: 'Agent session', how: 'token' } })
  })

  test('in the place its module last said, the kehikko by its name', () => {
    const canvas = createCanvas(db, 'Wide', project.id)
    keepSaid(db, TOKEN, { epic: 'methods', parts: [], kehikko: canvas.key })
    expect(tokenCaller(db, TOKEN, nameOf)?.caller).toEqual({ kind: 'session', name: 'Agent session on Wide · methods', how: 'token', place: 'Wide · methods' })
  })

  test('nobody for a token this host never issued: that caller is still looked up', () => {
    expect(tokenCaller(db, `token-${'2'.padStart(26, '0')}`, nameOf)).toBeNull()
    expect(tokenCaller(db, null, nameOf)).toBeNull()
  })
})

describe('a call at a module’s door', () => {
  const ask = async (token: string | null, path = '/mcp') => {
    const proxy = new ModuleProxy({ port: 4170, target: async () => null, caller: (said) => tokenCaller(db, said, nameOf) })
    const url = new URL(`${machineBaseFor('kehikot.notes', 4170)}${path}`)
    if (token) url.searchParams.set(PLACE_PARAM, token)
    const request = new Request(url, { method: 'POST', body: '{}', headers: { host: '127.0.0.1:4170' } })
    await proxy.handle(request, { upgrade: () => false }, new Set(['127.0.0.1:4170']))
    return tagOf(request)
  }

  test('is named by its token, so its process is never looked up', async () => {
    expect(await ask(TOKEN)).toMatchObject({ by: MODULE, caller: { kind: 'session', how: 'token' }, reason: DOOR_REASON })
  })

  test('is named by nothing when its token is not one of this host’s, or it has none', async () => {
    for (const token of [null, `token-${'2'.padStart(26, '0')}`]) expect(await ask(token)).toEqual({ reason: DOOR_REASON })
  })
})
