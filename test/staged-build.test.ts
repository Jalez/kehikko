import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { Ran, Runner } from '../server/git/versions.ts'
import { installDesk } from '../server/modules/installs.ts'
import { ModuleBuilds, type BuildDeps, type Built, type Copy } from '../server/modules/moduleBuilds.ts'
import type { BundleDesk } from '../server/modules/moduleBundles.ts'
import type { Official } from '../server/modules/official.ts'
import { stagedUnbuilt } from '../server/modules/stagedBuild.ts'
import { UNBUILT_SAYS, UnbuiltStarts } from '../server/modules/unbuiltStarts.ts'

/*
 * An installed copy whose HEAD moves is built, or it is not put in place; and a copy that does start without its
 * build is said, never silent. The cause this guards: a release with no bundle was cloned beside a RUNNING module,
 * its build asked for by the module's id and put off because that module was running, and the copy was then swapped
 * in with no dist/ — its run.sh fell back to Vite.
 */

const queue: Official = { id: 'kehikot.queue', name: 'Queue', repo: 'Jalez/kehikko-queue', port: 8100, summary: 'Work.', tags: [] }
const scratch: string[] = []
afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function desk(built: Built) {
  const base = mkdtempSync(join(tmpdir(), 'kehikot-staged-'))
  scratch.push(base)
  const swept: string[] = []
  const asked: Copy[] = []
  const run: Runner = async (argv): Promise<Ran> => {
    if (argv[1] === 'clone') mkdirSync(argv[argv.length - 1]!, { recursive: true })
    return { ok: true, out: '' }
  }
  const one = installDesk({
    list: [queue],
    run,
    root: join(base, 'installed'),
    registry: join(base, 'modules'),
    bun: () => ({ bun: '/own/bun', env: {} }),
    registered: async () => [],
    build: async (copy) => {
      asked.push(copy)
      return built
    },
    bundles: { sweepIncoming: (id: string) => swept.push(id) } as unknown as BundleDesk,
  })
  return { one, swept, asked }
}

describe('a git copy made beside an installed module', () => {
  test('put off, failed or refused: not put in place, and swept; the installed copy stays', async () => {
    for (const built of [{ kind: 'deferred' }, { kind: 'failed', why: 'vite build failed' }, { kind: 'refused', why: 'old bun' }] as Built[]) {
      const { one, swept, asked } = desk(built)
      const got = await one.gitCopy(queue, 'v0.20.22', null)
      expect(got.ok).toBe(false)
      expect(!got.ok && got.why).toContain('Queue v0.20.22 was not built')
      expect(!got.ok && got.why).toContain('the version it runs now stays')
      expect(asked[0]!.dir).toContain('.incoming')
      expect(swept).toEqual(['kehikot.queue'])
    }
  })

  test('built, already built, or a module that runs from source anyway: ready to be swapped in', async () => {
    for (const built of [{ kind: 'built', commit: 'a'.repeat(40) }, { kind: 'current', commit: 'a'.repeat(40) }, { kind: 'none' }] as Built[]) {
      const { one, swept } = desk(built)
      const got = await one.gitCopy(queue, 'v0.20.22', null)
      expect(got.ok).toBe(true)
      expect(swept).toEqual([])
    }
    expect(stagedUnbuilt(undefined, 'Queue', 'v1.0.0')).toContain('(unknown)')
  })
})

describe('a build is put off only under a process that runs that very folder', () => {
  test('the staged copy of a running module is built at once; the running copy itself waits for its stop', async () => {
    const installed = '/installed/kehikot.queue'
    const staged = '/installed/.incoming/kehikot.queue-0.20.22-git-x'
    const stamped = new Set<string>()
    const seen: Copy[] = []
    const deps: BuildDeps = {
      build: async (copy) => {
        stamped.add(copy.dir)
        return { ok: true, lines: [] }
      },
      head: async () => 'c'.repeat(40),
      stamp: (dir) => stamped.has(dir),
      hasScript: () => true,
      /* As the host judges it: the registration's folder is running; any other folder of the id is not. */
      running: async (copy) => {
        seen.push(copy)
        return copy.dir === installed
      },
      log: () => {},
    }
    const builds = new ModuleBuilds(deps)
    expect(await builds.build({ id: 'kehikot.queue', name: 'Queue', dir: staged })).toEqual({ kind: 'built', commit: 'c'.repeat(40) })
    expect(seen.map((one) => one.dir)).toEqual([staged])
    expect(await builds.build({ id: 'kehikot.queue', name: 'Queue', dir: installed })).toEqual({ kind: 'deferred' })
    expect(builds.owes('kehikot.queue')).toBe(true)
  })
})

describe('a copy started without its build', () => {
  test('warned once per commit, shown as a problem, built when it next stops; cleared once a start finds it built', async () => {
    let head = 'a'.repeat(40)
    const built = new Set<string>()
    const warned: string[] = []
    const asked: string[] = []
    const unbuilt = new UnbuiltStarts({
      head: async () => head,
      adopted: () => true,
      builtAt: (_dir, commit) => built.has(commit),
      build: (copy) => asked.push(copy.id),
      warn: (line) => warned.push(line),
    })
    const copy = { id: 'kehikot.queue', name: 'Queue', dir: '/installed/kehikot.queue' }
    expect(await unbuilt.started(copy)).toBe(true)
    expect(await unbuilt.started(copy)).toBe(true)
    expect(warned).toEqual([UNBUILT_SAYS.log('Queue', head, copy.dir)])
    expect(unbuilt.said()).toEqual({ 'kehikot.queue': { state: 'failed', why: UNBUILT_SAYS.why(head) } })
    expect(asked).toEqual(['kehikot.queue', 'kehikot.queue'])
    /* Another commit: said again. */
    head = 'b'.repeat(40)
    await unbuilt.started(copy)
    expect(warned).toHaveLength(2)
    /* Built now: the next start clears it. */
    built.add(head)
    expect(await unbuilt.started(copy)).toBe(false)
    expect(unbuilt.said()).toEqual({})
  })

  test('a module that has not adopted ready-built copies runs from source as it always did: nothing said', async () => {
    const warned: string[] = []
    const unbuilt = new UnbuiltStarts({ head: async () => 'a'.repeat(40), adopted: () => false, builtAt: () => false, build: () => {}, warn: (line) => warned.push(line) })
    expect(await unbuilt.started({ id: 'x', name: 'X', dir: '/x' })).toBe(false)
    expect(warned).toEqual([])
  })
})
