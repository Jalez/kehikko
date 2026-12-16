import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync, appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { Ran } from '../server/git/feedback.ts'
import { FOLLOW_MS, Nudges, SETTLE_MS, heardDir } from '../server/trackers/nudge.ts'
import { Trackers } from '../server/trackers/reading.ts'
import { fixtureTracker } from './trackerFixture.ts'

/**
 * A project's own push or fetch has its tracker read at once (`server/trackers/nudge.ts`): heard in the repository's
 * remote reflog, settled, read now and a few times after, through the tracker's own gate.
 */

let folder: string
beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-tracker-nudge-')))
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))

const ran = (out: string, code = 0): Ran => ({ code, out, err: '' })

/** A watch that is told by the test, and timers the test runs. */
function fakes() {
  const watches: Array<{ dir: string; heard: (name: string | null) => void; failed: () => void; closed: boolean }> = []
  const timers: Array<{ fn: () => void; ms: number; cleared: boolean }> = []
  return {
    watches,
    timers,
    watcher: {
      start: (dir: string, heard: (name: string | null) => void, failed: () => void) => {
        const one = { dir, heard, failed, closed: false }
        watches.push(one)
        return { close: () => void (one.closed = true) }
      },
    },
    setTimer: (fn: () => void, ms: number) => {
      const one = { fn, ms, cleared: false }
      timers.push(one)
      return one
    },
    clearTimer: (timer: unknown) => void ((timer as { cleared: boolean }).cleared = true),
    live: () => timers.filter((t) => !t.cleared),
    fire: () => {
      for (const t of timers.filter((one) => !one.cleared).sort((a, b) => a.ms - b.ms)) {
        t.cleared = true
        t.fn()
      }
    },
  }
}

describe('Nudges', () => {
  function setUp() {
    const common = join(folder, 'repo.git')
    mkdirSync(join(common, 'logs', 'refs', 'remotes'), { recursive: true })
    const f = fakes()
    const nudged: string[] = []
    const asked: string[][] = []
    const nudges = new Nudges({
      run: async (argv) => {
        asked.push(argv)
        return ran(`${common}\n`)
      },
      nudge: (root) => nudged.push(root),
      watcher: f.watcher,
      setTimer: f.setTimer,
      clearTimer: f.clearTimer,
    })
    return { common, f, nudged, asked, nudges }
  }

  test('one watch per repository, on its remote reflog, for every project in it', async () => {
    const { common, f, nudges, asked } = setUp()
    await nudges.follow('/p/main')
    await nudges.follow('/p/worktree')
    await nudges.follow('/p/main')
    expect(f.watches.map((w) => w.dir)).toEqual([join(common, 'logs', 'refs', 'remotes')])
    expect(asked).toHaveLength(2)
    expect(nudges.heard()).toEqual([{ common, roots: ['/p/main', '/p/worktree'], watching: true }])
  })

  test('a move reads once settled and again on the ladder, for each project of the repository; then nothing', async () => {
    const { f, nudges, nudged } = setUp()
    await nudges.follow('/p/main')
    await nudges.follow('/p/worktree')
    f.watches[0]!.heard('origin/main')
    expect(f.live().map((t) => t.ms)).toEqual([SETTLE_MS, ...FOLLOW_MS.map((ms) => SETTLE_MS + ms)])
    f.fire()
    expect(nudged).toHaveLength(2 * (1 + FOLLOW_MS.length))
    expect(f.live()).toHaveLength(0)
  })

  test('moves close together are one: a fetch writing many branches starts the ladder once', async () => {
    const { f, nudges, nudged } = setUp()
    await nudges.follow('/p/main')
    for (const name of ['origin/a', 'origin/b', 'origin/c']) f.watches[0]!.heard(name)
    expect(f.live()).toHaveLength(1 + FOLLOW_MS.length)
    f.fire()
    expect(nudged).toHaveLength(1 + FOLLOW_MS.length)
  })

  test('forgetting the last project of a repository closes its watch and its ladder', async () => {
    const { f, nudges, nudged } = setUp()
    await nudges.follow('/p/main')
    await nudges.follow('/p/worktree')
    nudges.forget('/p/main')
    expect(f.watches[0]!.closed).toBe(false)
    f.watches[0]!.heard('origin/main')
    nudges.forget('/p/worktree')
    expect(f.watches[0]!.closed).toBe(true)
    expect(f.live()).toHaveLength(0)
    f.fire()
    expect(nudged).toEqual([])
  })

  test('a failed watch is let go; following the project again watches anew', async () => {
    const { f, nudges } = setUp()
    await nudges.follow('/p/main')
    f.watches[0]!.failed()
    expect(f.watches[0]!.closed).toBe(true)
    expect(nudges.heard()).toEqual([])
    await nudges.follow('/p/main')
    expect(f.watches).toHaveLength(2)
  })

  test('no repository, or no remote refs yet: nothing is watched, nothing breaks', async () => {
    const f = fakes()
    const none = new Nudges({ run: async () => ran('', 128), nudge: () => {}, watcher: f.watcher })
    await none.follow('/p/none')
    expect(f.watches).toHaveLength(0)
    const bare = join(folder, 'empty.git')
    mkdirSync(bare)
    expect(heardDir(bare)).toBeNull()
    mkdirSync(join(bare, 'refs', 'remotes'), { recursive: true })
    expect(heardDir(bare)).toBe(join(bare, 'refs', 'remotes'))
  })
})

describe('Trackers.nudged: the schedule, sooner', () => {
  const START = Date.parse('2026-10-05T12:00:00.000Z')
  function setUp() {
    mkdirSync(join(folder, '.git'))
    writeFileSync(join(folder, '.git', 'config'), '[remote "origin"]\n')
    const f = fixtureTracker({ tracker: 'github', host: 'github.com', repo: 'acme/widgets', size: 20, now: START })
    const trackers = new Trackers({ run: (argv, o) => f.run(argv, o), now: () => new Date(START) })
    return { f, trackers }
  }

  test('a project read and looked at is read again, with the probe first', async () => {
    const { f, trackers } = setUp()
    expect((await trackers.refresh(folder, { space: [] }, 'schedule')).outcome).toBe('read')
    f.reset()
    trackers.nudged(folder)
    await trackers.refresh(folder, { space: [] }, 'news')
    expect(f.asked.length).toBeGreaterThan(0)
    expect(f.asked[0]!.join(' ')).toContain('issues?state=all&sort=updated')
  })

  test('manual and off read nothing for news', async () => {
    const { trackers } = setUp()
    await trackers.refresh(folder, { space: [] }, 'schedule')
    await trackers.edit(folder, { kind: 'mode', mode: 'manual' })
    expect((await trackers.refresh(folder, { space: [] }, 'news')).outcome).toBe('declined')
    await trackers.edit(folder, { kind: 'mode', mode: 'off' })
    expect((await trackers.refresh(folder, { space: [] }, 'news')).outcome).toBe('declined')
  })

  test('a project not held, or nobody looked at in half an hour, is not read: news adds no project and no looking', async () => {
    const { f, trackers } = setUp()
    trackers.nudged('/not/held')
    await trackers.refresh(folder, { space: [] }, 'schedule')
    f.reset()
    trackers.nudged(folder, Date.now() + 31 * 60_000)
    await Bun.sleep(20)
    expect(f.asked).toHaveLength(0)
  })
})

describe('a real push, heard', () => {
  test('a line written to the remote reflog reaches the nudge', async () => {
    const repo = join(folder, 'project')
    mkdirSync(repo)
    const git = (...args: string[]) => Bun.spawnSync(['git', '-C', repo, ...args], { stdout: 'pipe', stderr: 'pipe' })
    expect(git('init', '-q').exitCode).toBe(0)
    const log = join(repo, '.git', 'logs', 'refs', 'remotes', 'origin')
    mkdirSync(log, { recursive: true })
    const nudged: string[] = []
    const run = async (argv: string[]): Promise<Ran> => {
      const one = Bun.spawnSync(argv, { stdout: 'pipe', stderr: 'pipe' })
      return { code: one.exitCode, out: one.stdout.toString(), err: one.stderr.toString() }
    }
    const nudges = new Nudges({ run, nudge: (root) => nudged.push(root), setTimer: (fn) => (fn(), 0), clearTimer: () => {} })
    await nudges.follow(repo)
    /* A watch listens a moment after it is opened (`folderWatch`). */
    await Bun.sleep(300)
    for (let i = 0; i < 20 && !nudged.length; i++) {
      appendFileSync(join(log, 'main'), `0000 1111 Someone <s@example.org> ${Date.now()} +0000\tupdate by push\n`)
      await Bun.sleep(100)
    }
    expect(nudged[0]).toBe(repo)
    nudges.forget(repo)
  })
})
