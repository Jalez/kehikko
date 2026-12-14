import { describe, expect, test } from 'bun:test'

import { ModuleBuilds, type Built, type Copy } from '../server/modules/moduleBuilds.ts'
import { UNBUILT_SAYS, UnbuiltStarts, type UnbuiltDeps } from '../server/modules/unbuiltStarts.ts'
import { buildToldSchema, fromSourceSaid, unbuiltSaid } from '../src/host/moduleBuilds.ts'

/*
 * #782: an installed copy started without its build (Vite, slow to start) was said to be "built when it next stops",
 * and the only stops were the app quitting, after which nothing builds — so it never was. Now it is built at once,
 * beside the process that runs its source (which never reads dist/), and its next start serves the build.
 */

const copy: Copy = { id: 'kehikot.monitor', name: 'Monitor', dir: '/installed/kehikot.monitor' }
const A = 'a'.repeat(40)
const B = 'b'.repeat(40)
const settle = () => new Promise((done) => setTimeout(done, 0))

function world(over: Partial<UnbuiltDeps> = {}) {
  const warned: string[] = []
  const asked: Copy[] = []
  const deps: UnbuiltDeps = {
    head: async () => A,
    adopted: () => true,
    builtAt: () => false,
    failedAt: () => false,
    build: async (one) => {
      asked.push(one)
      return { kind: 'built', commit: A }
    },
    warn: (line) => warned.push(line),
    ...over,
  }
  return { unbuilt: new UnbuiltStarts(deps), warned, asked }
}

describe('a copy started without its build', () => {
  test('is built at once, beside the running process — never put off until a stop that is only ever the app quitting', async () => {
    /* The host's own rule for "running" (`supervisorWiring.ts`): a process that started from source does not count. */
    const stamped = new Set<string>()
    const nursery = new Set([copy.id])
    let unbuilt: UnbuiltStarts | null = null
    const builds = new ModuleBuilds({
      build: async () => {
        stamped.add(A)
        return { ok: true, lines: [] }
      },
      head: async () => A,
      stamp: (_dir, commit) => stamped.has(commit),
      hasScript: () => true,
      running: async ({ id }) => !unbuilt?.fromSource(id) && nursery.has(id),
      log: () => {},
    })
    const warned: string[] = []
    unbuilt = new UnbuiltStarts({
      head: async () => A,
      adopted: () => true,
      builtAt: (_dir, commit) => stamped.has(commit),
      failedAt: (id, commit) => builds.failure(id)?.commit === commit,
      build: (one) => builds.build(one),
      warn: (line) => warned.push(line),
    })
    expect(await unbuilt.started(copy)).toBe(true)
    for (let i = 0; i < 20 && !stamped.has(A); i++) await settle()
    expect(stamped.has(A)).toBe(true)
    expect(builds.owes(copy.id)).toBe(false)
    await settle()
    expect(warned).toEqual([UNBUILT_SAYS.log('Monitor', A, copy.dir), UNBUILT_SAYS.built('Monitor', A)])
    expect(unbuilt.said()).toEqual({ [copy.id]: { state: 'unbuilt', built: true } })
    /* Its next start finds the build: nothing is said any more, and a build under it would be put off again. */
    expect(await unbuilt.started(copy)).toBe(false)
    expect(unbuilt.said()).toEqual({})
    expect(unbuilt.fromSource(copy.id)).toBe(false)
  })

  test('said once per commit; a build that failed for this commit in this host run is not asked again at each start', async () => {
    let head = A
    let failed = false
    const w = world({
      head: async () => head,
      failedAt: () => failed,
      build: async (one): Promise<Built> => {
        w.asked.push(one)
        return { kind: 'failed', why: 'vite build exited 1' }
      },
    })
    await w.unbuilt.started(copy)
    failed = true
    await w.unbuilt.started(copy)
    await settle()
    expect(w.asked).toHaveLength(1)
    expect(w.warned).toEqual([UNBUILT_SAYS.log('Monitor', A, copy.dir)])
    expect(w.unbuilt.said()).toEqual({ [copy.id]: { state: 'unbuilt', built: false } })
    /* Another commit: said again, and tried. */
    head = B
    failed = false
    await w.unbuilt.started(copy)
    await settle()
    expect(w.warned).toEqual([UNBUILT_SAYS.log('Monitor', A, copy.dir), UNBUILT_SAYS.log('Monitor', B, copy.dir)])
    expect(w.asked).toHaveLength(2)
  })

  test('a module that has not adopted ready-built copies, or is built already: nothing said, nothing built', async () => {
    for (const over of [{ adopted: () => false }, { builtAt: () => true }]) {
      const w = world(over)
      expect(await w.unbuilt.started(copy)).toBe(false)
      expect(w.warned).toEqual([])
      expect(w.asked).toEqual([])
      expect(w.unbuilt.fromSource(copy.id)).toBe(false)
    }
  })
})

describe('what the Updates menu says of it', () => {
  test('a build never tried says so — not "the log says why", which is for a build that ran and failed', () => {
    expect(buildToldSchema.parse({ state: 'unbuilt' })).toEqual({ state: 'unbuilt', built: false })
    expect(unbuiltSaid('Monitor', false)).toBe('Monitor runs from source: its build was never made. It is being built now, and its next start serves it.')
    expect(unbuiltSaid('Monitor', false)).not.toContain('log')
    expect(unbuiltSaid('Monitor', true)).toBe('Monitor runs from source until its next start, which serves the build just made.')
    expect(fromSourceSaid('Monitor')).toContain('The log says why.')
  })
})
