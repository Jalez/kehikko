import { afterAll, describe, expect, spyOn, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { AGENT_CHANGES_MOST } from 'kehikot-module-protocol'

import { QUIET_ENV } from '../server/base/quietEnv.ts'
import { hostChanges } from '../server/agents/agentChanges.ts'
import { assembleForAgents, bulletsOf, hostNotes } from '../server/agents/forAgents.ts'

/**
 * Kehikot's own changes for agents, assembled from `FOR_AGENTS.md` (frozen) and one file per change in
 * `for-agents/`, numbered by main's first-parent order of additions (`server/agents/forAgents.ts`).
 */

const ROOT = join(import.meta.dir, '..')
const FROZEN = readFileSync(join(ROOT, 'FOR_AGENTS.md'), 'utf8')
const SECTIONS = FROZEN.slice(FROZEN.search(/^## \d+$/m))
const BASE = '# For agents\n\nIntro.\n\n## 2\n\n- two\n\n## 1\n\n- one\n'

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'for-agents-')))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

let made = 0
function repo(dir = join(scratch, `repo-${made++}`)) {
  mkdirSync(dir)
  const git = (...args: string[]) => {
    const ran = Bun.spawnSync(['git', '-C', dir, '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { env: QUIET_ENV, stdout: 'pipe', stderr: 'pipe' })
    if (ran.exitCode !== 0) throw new Error(ran.stderr.toString())
    return ran.stdout.toString().trim()
  }
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
  const commit = (message: string) => (git('add', '-A'), git('commit', '-q', '--allow-empty', '-m', message))
  const add = (name: string, text = `- ${name} changed\n`) => (write(`for-agents/${name}.md`, text), commit(`add ${name}`))
  const branch = (name: string) => git('switch', '-q', '-c', name, 'main')
  const merge = (name: string) => (git('switch', '-q', 'main'), git('merge', '-q', '--no-ff', '-m', `merge ${name}`, name))
  git('init', '-q', '-b', 'main')
  write('README', 'r')
  commit('first')
  return { dir, git, write, commit, add, branch, merge, text: () => assembleForAgents(dir, BASE) }
}

/** The numbers the text gives, oldest first, each with what it says. */
const numbered = (text: string): Record<string, string> =>
  Object.fromEntries([...text.matchAll(/^## (\d+)\n\n([^#]*)/gm)].reverse().map(([, n, body]) => [n!, body!.trim()]))

/** The files of `for-agents/` a branch renames, against where it left `base`. */
const renamed = (dir: string, base: string): string[] => {
  const ran = Bun.spawnSync(['git', '-C', dir, 'diff', '-M', '--diff-filter=R', '--name-only', `${base}...HEAD`, '--', 'for-agents'], { env: QUIET_ENV, stdout: 'pipe', stderr: 'pipe' })
  if (ran.exitCode !== 0) throw new Error(ran.stderr.toString())
  return ran.stdout.toString().split('\n').filter(Boolean)
}

describe('this repository', () => {
  test('the numbered sections of FOR_AGENTS.md are frozen: a change is a file in for-agents/', () => {
    expect(createHash('sha256').update(SECTIONS).digest('hex')).toBe('ce1b855140646d72daab22520723237d297fd4671b0e2ff84d8a9d1735c237ad')
  })

  test('the frozen sections are served byte for byte, whatever was added', async () => {
    const text = await assembleForAgents()
    expect(text.endsWith(`\n\n${SECTIONS}`)).toBe(true)
    expect(text.startsWith(FROZEN.slice(0, -SECTIONS.length))).toBe(true)
    expect(hostChanges(await hostNotes())).toEqual(hostChanges(text))
    /* Where there is room for them all, a session is told each of them as before. */
    const served = hostChanges(text)!.changes.filter((one) => Number.parseInt(one.version, 10) <= Number.parseInt(SECTIONS.slice(3), 10))
    expect(served).toEqual(hostChanges(FROZEN)!.changes.slice(0, served.length))
  })

  test('each file is one or two bullets told whole, and none is renamed', () => {
    const files = existsSync(join(ROOT, 'for-agents')) ? readdirSync(join(ROOT, 'for-agents')) : []
    for (const name of files) {
      const path = `for-agents/${name}`
      for (const bullet of bulletsOf(path, readFileSync(join(ROOT, path), 'utf8')).split('\n')) {
        expect({ path, long: bullet.length - 2 > AGENT_CHANGES_MOST.chars }).toEqual({ path, long: false })
      }
    }
    expect(renamed(ROOT, 'origin/main')).toEqual([])
  })
})

describe('a number', () => {
  test('is the place in main’s first-parent order of additions, whenever it was written', async () => {
    const r = repo()
    expect(await r.text()).toBe(BASE)
    r.branch('early')
    r.add('early', '- early one\n- early two\n')
    r.branch('late')
    r.add('late')
    r.merge('late')
    expect(await r.text()).toBe('# For agents\n\nIntro.\n\n## 3\n\n- late changed\n\n## 2\n\n- two\n\n## 1\n\n- one\n')
    r.merge('early')
    expect((await r.text()).match(/^## .*$/gm)).toEqual(['## 4', '## 3', '## 2', '## 1'])
    expect(numbered(await r.text())).toEqual({ 1: '- one', 2: '- two', 3: '- late changed', 4: '- early one\n- early two' })
    expect(hostChanges(await r.text())!.changes[0]).toEqual({ version: '4.0.0', lines: ['early one', 'early two'] })
  })

  test('adding a file never changes an existing one: merged, squashed, edited, deleted, added again', async () => {
    const r = repo()
    const steps: (() => unknown)[] = [
      () => r.add('b'),
      () => (r.branch('two'), r.add('z'), r.add('a'), r.git('switch', '-q', 'main'), r.add('m'), r.git('switch', '-q', 'two'), r.git('merge', '-q', '-m', 'update', 'main'), r.merge('two')),
      () => (r.branch('squashed'), r.add('c'), r.git('switch', '-q', 'main'), r.git('merge', '-q', '--squash', 'squashed'), r.commit('squash c')),
      () => r.add('b', '- b changed, reworded\n'),
      () => (r.git('rm', '-q', 'for-agents/z.md'), r.commit('drop z')),
      () => r.add('d'),
      () => r.add('z', '- z is back\n'),
    ]
    let before = numbered(await r.text())
    for (const step of steps) {
      step()
      const after = numbered(await r.text())
      const kept = Object.entries(before).filter(([n, said]) => after[n] !== said)
      /* Only the reworded one and the dropped one say something else, under the number they had. */
      for (const [n, said] of kept) expect([n, said, after[n]!]).toEqual(said === '- b changed' ? ['3', said, '- b changed, reworded'] : ['6', '- z changed', ''])
      before = after
    }
    expect(before).toEqual({ 1: '- one', 2: '- two', 3: '- b changed, reworded', 4: '- m changed', 5: '- a changed', 6: '', 7: '- c changed', 8: '- d changed', 9: '- z is back' })
  })

  test('the newest one stays the version when its file is taken out', async () => {
    const r = repo()
    r.add('a')
    r.git('rm', '-q', 'for-agents/a.md')
    r.commit('drop a')
    expect(hostChanges(await r.text())!.version).toBe('3.0.0')
  })

  test('a rename is refused by the check above, and is not a new change', async () => {
    const r = repo()
    r.add('a')
    r.add('b')
    r.branch('rename')
    r.git('mv', 'for-agents/a.md', 'for-agents/c.md')
    r.commit('rename')
    expect(renamed(r.dir, 'main')).toEqual(['for-agents/c.md'])
    expect(numbered(await r.text())).toEqual({ 1: '- one', 2: '- two', 3: '- a changed', 4: '- b changed' })
  })
})

describe('nothing is numbered from part of the history', () => {
  test('a shallow clone fails, and a development host there says the frozen sections only', async () => {
    const r = repo()
    r.add('a')
    r.add('b')
    const shallow = join(scratch, 'shallow')
    r.git('clone', '-q', '--depth', '1', `file://${r.dir}`, shallow)
    await expect(assembleForAgents(shallow, BASE)).rejects.toThrow('shallow')
    const warned = spyOn(console, 'warn').mockImplementation(() => {})
    expect(await hostNotes(shallow)).toBe(FROZEN)
    expect(warned).toHaveBeenCalledTimes(1)
    warned.mockRestore()
  })

  test('nor outside a repository, or inside another one', async () => {
    const r = repo()
    mkdirSync(join(r.dir, 'unpacked'))
    await expect(assembleForAgents(join(r.dir, 'unpacked'), BASE)).rejects.toThrow('not the top')
    await expect(assembleForAgents(scratch, BASE)).rejects.toThrow()
  })

  /* `git log` over the whole history grows with every merge: a development host's start never waits on it, nor holds the loop for it. */
  test('assembled without a synchronous program', async () => {
    const spawnSync = Bun.spawnSync
    let ran = 0
    ;(Bun as { spawnSync: unknown }).spawnSync = (...args: unknown[]) => {
      ran++
      return (spawnSync as (...a: unknown[]) => unknown)(...args)
    }
    try {
      await assembleForAgents()
    } finally {
      ;(Bun as { spawnSync: unknown }).spawnSync = spawnSync
    }
    expect(ran).toBe(0)
  })

  test('the build stops there, and hands the text over before the server loads', () => {
    const script = readFileSync(join(ROOT, 'dev', 'build-sidecar.ts'), 'utf8')
    expect(script).toContain('assembleForAgents(ROOT)')
    expect(script.indexOf("'embedForAgents(forAgents)'")).toBeGreaterThan(script.indexOf('asBun(process.argv, Bun.main)'))
    expect(script.indexOf("'embedForAgents(forAgents)'")).toBeLessThan(script.indexOf("join(ROOT, 'server', 'server.ts')"))
  })
})

test('a file holds one or two one-line bullets and nothing else', () => {
  expect(bulletsOf('for-agents/a.md', '- one\r\n- two\r\n')).toBe('- one\n- two')
  for (const text of ['', 'words\n', '## 99\n\n- one\n', '- one\n## 99\n', '- one\n- two\n- three\n', '- one\n  more\n', '- <!-- one\n']) {
    expect(() => bulletsOf('for-agents/a.md', text)).toThrow('bullets')
  }
  for (const path of ['for-agents/README.md', 'for-agents/a.txt', 'for-agents/x/a.md']) expect(() => bulletsOf(path, '- one\n')).toThrow('short-name')
})
