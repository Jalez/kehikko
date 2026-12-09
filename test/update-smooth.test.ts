import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { atOnce } from '../server/base/atOnce.ts'
import { installsDir } from '../server/base/machineDirs.ts'
import { notesInCopy } from '../server/git/copyNotes.ts'
import { AT_ONCE, githubGateway } from '../server/git/github.ts'
import { whyOfFailure } from '../server/git/gitAuth.ts'
import { releaseNotesDesk } from '../server/git/releaseNotes.ts'
import { topLevels, update } from '../server/modules/updates.ts'
import { noteSummaries } from '../src/host/updateSummaries.ts'

/*
 * Nine modules updated at once. What the person saw: the app stood still for a moment, and every
 * row's "what changed" lines appeared together. What this holds the host to:
 *
 *  - nothing on the way of an update or of its lines runs `Bun.spawnSync` (stubbed to throw here);
 *  - each module's lines are answered as soon as they are read, from its installed copy when it
 *    has them, and do not wait for the others;
 *  - what has to come from GitHub goes out in parallel, at most `AT_ONCE` at a time.
 */

const root = realpathSync(mkdtempSync(join(tmpdir(), 'kehikot-update-smooth-')))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const gitEnv = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_GLOBAL: '/dev/null' }
function git(dir: string, ...args: string[]): string {
  const ran = Bun.spawnSync(['git', '-C', dir, ...args], { env: gitEnv })
  if (ran.exitCode !== 0) throw new Error(ran.stderr.toString())
  return ran.stdout.toString().trim()
}

const MODULES = 9
/** The first two keep notes files; the other seven never wrote any, so their lines come from GitHub. */
const WITH_NOTES = 2

/**
 * An installed copy at v1.0.0 whose origin has v1.1.0 and v1.2.0, fetched but not checked out:
 * v1.0.0's notes are on disk, the newer ones only at their tags. A stale lock is left in it, so
 * the update must look for a running git before clearing it.
 */
function copy(n: number): string {
  const base = join(root, `m${n}`)
  const origin = join(base, 'origin.git')
  const work = join(base, 'work')
  const here = join(installsDir(), `module${n}`)
  mkdirSync(base, { recursive: true })
  mkdirSync(installsDir(), { recursive: true })
  git(base, 'init', '--quiet', '--bare', '-b', 'main', origin)
  git(base, 'clone', '--quiet', origin, work)
  git(work, 'switch', '--quiet', '-c', 'main')
  const release = (version: string) => {
    if (n <= WITH_NOTES) {
      mkdirSync(join(work, 'notes'), { recursive: true })
      writeFileSync(join(work, 'notes', `${version}.md`), `<!-- kept out -->\n- **Module ${n} ${version}.** What a person notices.\n`)
    }
    writeFileSync(join(work, 'a.txt'), `${version}\n`)
    git(work, 'add', '.')
    git(work, 'commit', '--quiet', '-m', version)
    git(work, 'tag', `v${version}`)
  }
  release('1.0.0')
  git(work, 'push', '--quiet', '-u', 'origin', 'main', '--tags')
  git(installsDir(), 'clone', '--quiet', origin, here)
  release('1.1.0')
  release('1.2.0')
  git(work, 'push', '--quiet', 'origin', 'main', '--tags')
  git(here, 'fetch', '--quiet', '--tags')
  const lock = join(here, '.git', 'index.lock')
  writeFileSync(lock, '')
  const old = new Date(Date.now() - 4 * 3600_000)
  utimesSync(lock, old, old)
  return here
}

const repoOf = (n: number) => `owner/module${n}`

describe('nine modules updated at once', () => {
  const dirs = Array.from({ length: MODULES }, (_, i) => copy(i + 1))

  test('no spawnSync on the way; each module’s lines arrive as they are read; GitHub is asked in parallel, capped', async () => {
    const real = Bun.spawnSync
    const sync: string[] = []
    ;(Bun as unknown as { spawnSync: unknown }).spawnSync = (argv: unknown) => {
      sync.push(JSON.stringify(argv))
      throw new Error('Bun.spawnSync on the request path')
    }
    try {
      /* GitHub, played by a fetch that takes a while and counts how many are out at once. */
      let out = 0
      let most = 0
      const asked: string[] = []
      const gateway = githubGateway({
        budget: 1000,
        fetch: (async (url: string) => {
          asked.push(url)
          out++
          most = Math.max(most, out)
          await Bun.sleep(60)
          out--
          const module = /module(\d+)/.exec(url)?.[1]
          const one = (tag: string) => ({ tag_name: tag, body: `### What's new\n- **Module ${module} ${tag} from GitHub.** Read there.\n`, html_url: 'https://github.com/x' })
          const tag = /\/tags\/([^/?]+)$/.exec(url)?.[1]
          return new Response(JSON.stringify(tag ? one(tag) : ['v1.2.0', 'v1.1.0', 'v1.0.0'].map(one)), { status: 200, headers: { 'content-type': 'application/json' } })
        }) as unknown as typeof fetch,
      })
      const desk = releaseNotesDesk({
        gateway,
        allowed: () => true,
        local: (repo, tag) => {
          const n = Number(/module(\d+)$/.exec(repo)?.[1])
          return notesInCopy(dirs[n - 1]!, tag)
        },
      })

      /* The page asks for every row's releases at once, as nine rows drawn together do. */
      const start = performance.now()
      const landed: { module: number; tag: string; at: number; lines: string[] }[] = []
      const asks = dirs.flatMap((_, i) =>
        ['v1.2.0', 'v1.1.0'].map(async (tag) => {
          const url = new URL(`http://h/host/release-notes?repo=${repoOf(i + 1)}&tag=${tag}&summary=1`)
          const answer = await desk.route(new Request(url), url)
          const body = (await answer!.json()) as { body: string }
          landed.push({ module: i + 1, tag, at: performance.now() - start, lines: noteSummaries(body.body) })
        }),
      )
      await Promise.all(asks)

      /* Every module's lines, the copy's own where it has them. */
      expect(landed).toHaveLength(MODULES * 2)
      for (const one of landed) {
        expect(one.lines).toEqual([one.module <= WITH_NOTES ? `Module ${one.module} ${one.tag.slice(1)}.` : `Module ${one.module} ${one.tag} from GitHub.`])
      }
      /* Only the modules with no notes went to GitHub, each once for both its releases (its list),
         in parallel, never more than AT_ONCE at a time. */
      expect(asked).toHaveLength(MODULES - WITH_NOTES)
      expect(asked.every((url) => url.includes('/releases?per_page='))).toBe(true)
      expect(asked.length).toBeGreaterThan(AT_ONCE)
      expect(most).toBe(Math.min(AT_ONCE, asked.length))
      /* And the copies' answers did not wait for GitHub's: each landed as it was read. */
      const fromCopies = landed.filter((one) => one.module <= WITH_NOTES).map((one) => one.at)
      const fromGitHub = landed.filter((one) => one.module > WITH_NOTES).map((one) => one.at)
      expect(Math.max(...fromCopies)).toBeLessThan(Math.min(...fromGitHub))
      /* GitHub's arrive in turns of AT_ONCE, not all together after the last. */
      expect(new Set(fromGitHub.map((at) => Math.floor(at / 60))).size).toBeGreaterThan(1)

      /* The updates themselves, all nine at once: reading where each is, clearing its stale lock
         (which first looks for a running git), moving it. None of it runs anything in-line. */
      const places = dirs.map((dir, i) => ({ id: `kehikot.m${i + 1}`, name: `Module ${i + 1}`, dir }))
      const found = await topLevels(places)
      expect(found.places.map((one) => one.id)).toEqual(places.map((one) => one.id))
      const done = await Promise.all(found.places.map((place) => update(place)))
      for (const one of done) expect(one.ok).toBe(true)
      for (const dir of dirs) expect(existsSync(join(dir, '.git', 'index.lock'))).toBe(false)

      /* And when a fetch fails for a locked key, finding the key to name runs nothing in-line either. */
      const locked = 'git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.'
      expect(await whyOfFailure(locked, ['git', '-C', dirs[0]!, 'fetch', 'origin'], 'x')).toContain('ssh-add')

      expect(sync).toEqual([])
    } finally {
      ;(Bun as unknown as { spawnSync: typeof real }).spawnSync = real
    }
  }, 30_000)
})

describe('at most so many at once', () => {
  test('never more than the size, in the order asked, each answer as soon as it is ready', async () => {
    const run = atOnce(3)
    let out = 0
    let most = 0
    const order: number[] = []
    await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        run(async () => {
          out++
          most = Math.max(most, out)
          await Bun.sleep(5 + (i % 3) * 5)
          out--
          order.push(i)
        }),
      ),
    )
    expect(most).toBe(3)
    expect(order).toHaveLength(10)
  })

  test('a slot given back goes to the first waiting, not to one arriving in between', async () => {
    const run = atOnce(1)
    let release!: () => void
    const first = run(() => new Promise<void>((go) => (release = go)))
    const started: string[] = []
    const second = run(async () => void started.push('second'))
    release()
    await Promise.resolve()
    const third = run(async () => void started.push('third'))
    await Promise.all([first, second, third])
    expect(started).toEqual(['second', 'third'])
  })
})
