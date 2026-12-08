import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { feedbackDesk, type Deps, type Ran, type Runner } from '../server/git/feedback.ts'
import { listedIn } from '../server/git/releaseNotes.ts'

/*
 * Where feedback on a module goes, now that an installed copy is a release
 * bundle and not a git checkout: the list entry for anything on a list, the
 * origin only for a developer's own checkout, and a sentence for the rest.
 * Never a repository the request, the module's folder or its manifest names.
 */

const root = realpathSync(mkdtempSync(join(tmpdir(), 'kehikot-feedback-repo-')))
afterAll(() => rmSync(root, { recursive: true, force: true }))
const installs = join(root, 'installed')

const COMMIT = 'f00dfacecafe0123456789abcdef0123456789ab'
const hex = 'a'.repeat(64)

/** An unpacked release bundle as Install leaves it: `bundle.json`, no `.git`, and whatever the module put in its folder. */
function bundleAt(id: string, extra: Record<string, string> = {}): string {
  const dir = join(installs, id)
  mkdirSync(dir, { recursive: true })
  const info = {
    format: 'kehikot.bundle', formatVersion: 1, id, version: '1.4.0', protocol: '2.120.0', commit: COMMIT, entry: 'serve.ts',
    builtAt: '2026-11-18T00:00:00.000Z', bun: '1.3.0', platforms: null, native: [],
    files: { 'serve.ts': { sha256: hex, size: 1 }, 'run.sh': { sha256: hex, size: 1, executable: true } },
  }
  writeFileSync(join(dir, 'bundle.json'), JSON.stringify(info))
  for (const [name, text] of Object.entries(extra)) writeFileSync(join(dir, name), text)
  return dir
}

const ok = (out: string): Ran => ({ code: 0, out, err: '' })
const noRemote: Ran = { code: 128, out: '', err: 'fatal: not a git repository (or any of the parent directories): .git' }

interface World {
  /** Registrations by id, as the registry holds them. */
  registered: Record<string, string>
  /** List entries by id. */
  listed?: Record<string, { repo: string; host?: string }>
  /** What `git remote get-url origin` says in each directory. */
  remotes?: Record<string, Ran>
}

function world({ registered, listed = {}, remotes = {} }: World) {
  const calls: { argv: string[]; stdin?: string }[] = []
  const run: Runner = async (argv, options) => {
    calls.push({ argv, stdin: options?.stdin })
    if (argv[0] === 'git' && argv.includes('remote')) return remotes[argv[2]!] ?? noRemote
    if (argv[0] === 'git' && argv.includes('rev-parse')) return remotes[argv[2]!] ? ok('abc1234') : noRemote
    if (argv[2] === 'list') return ok('[]')
    if (argv[2] === 'create') {
      const repo = argv[argv.indexOf('--repo') + 1]
      return ok(`https://github.com/${repo}/issues/5`)
    }
    return { code: 1, out: '', err: 'unexpected' }
  }
  const deps: Deps = {
    run,
    registration: (id) => (registered[id] ? { id, dir: registered[id] } : null),
    version: async () => '1.4.0',
    listed: (id) => listed[id] ?? null,
    installed: (dir) => dir.startsWith(`${installs}/`),
  }
  return { desk: feedbackDesk(deps), calls }
}

const gitCalls = (calls: { argv: string[] }[]) => calls.filter((call) => call.argv[0] === 'git').map((call) => call.argv.slice(3).join(' '))
const ghRepos = (calls: { argv: string[] }[]) => calls.filter((call) => call.argv[0] === 'gh').map((call) => call.argv[call.argv.indexOf('--repo') + 1])

describe('an official module installed from a release bundle', () => {
  test('goes to the official list’s repository, with no git asked, stamped with the bundle’s commit', async () => {
    const dir = bundleAt('kehikot.journeys')
    const { desk, calls } = world({ registered: { 'kehikot.journeys': dir }, listed: { 'kehikot.journeys': { repo: 'Jalez/kehikko-journeys' } } })

    const listed = await desk.list('kehikot.journeys')
    expect(listed).toMatchObject({ ok: true, value: { repo: 'Jalez/kehikko-journeys' } })

    const made = await desk.create({ module: 'kehikot.journeys', title: 'Steps', body: 'b', kehikko: null, space: null })
    expect(made).toMatchObject({ ok: true, value: { repo: 'Jalez/kehikko-journeys' } })
    const create = calls.find((call) => call.argv[2] === 'create')!
    expect(create.stdin).toContain(`module kehikot.journeys 1.4.0 (${COMMIT.slice(0, 7)})`)
    /* Its folder has no .git: nothing asks it for a remote or a HEAD. */
    expect(gitCalls(calls)).toEqual([])
  })

  test('a list entry on another host is a sentence, not an issue', async () => {
    const dir = bundleAt('kehikot.gl')
    const { desk, calls } = world({ registered: { 'kehikot.gl': dir }, listed: { 'kehikot.gl': { repo: 'team/gl', host: 'gitlab.example.com' } } })
    const listed = await desk.list('kehikot.gl')
    expect(listed).toMatchObject({ ok: false, status: 409 })
    if (!listed.ok) expect(listed.why).toBe("kehikot.gl's repository is gitlab.example.com/team/gl, which is not on GitHub, so feedback cannot be filed from here. Open an issue there instead.")
    expect(calls).toEqual([])
  })
})

describe('a developer’s own registered checkout', () => {
  test('goes to its origin, stamped with its HEAD', async () => {
    const dir = join(root, 'dev', 'kehikko-scores')
    const { desk, calls } = world({ registered: { 'me.scores': dir }, remotes: { [dir]: ok('git@github.com:me/kehikko-scores.git') } })
    const made = await desk.create({ module: 'me.scores', title: 't', body: '', kehikko: null, space: null })
    expect(made).toMatchObject({ ok: true, value: { repo: 'me/kehikko-scores' } })
    expect(calls.find((call) => call.argv[2] === 'create')!.stdin).toContain('module me.scores 1.4.0 (abc1234)')
    expect(gitCalls(calls)).toEqual(['remote get-url origin', 'rev-parse --short HEAD'])
  })

  test('an official module run from a developer’s checkout still goes to the official repository', async () => {
    const dir = join(root, 'dev', 'fork-of-journeys')
    const { desk } = world({
      registered: { 'kehikot.journeys': dir },
      listed: { 'kehikot.journeys': { repo: 'Jalez/kehikko-journeys' } },
      remotes: { [dir]: ok('git@github.com:someone/fork.git') },
    })
    expect(await desk.list('kehikot.journeys')).toMatchObject({ ok: true, value: { repo: 'Jalez/kehikko-journeys' } })
  })
})

describe('a module on no list, installed on this computer', () => {
  test('is told in words what the person can do, and nothing is asked of git or gh', async () => {
    const dir = bundleAt('other.thing')
    const { desk, calls } = world({ registered: { 'other.thing': dir } })
    const listed = await desk.list('other.thing')
    expect(listed).toEqual({
      ok: false,
      why: 'other.thing is installed on this computer but is on no module list Kehikot keeps, so it is not known which repository its feedback belongs in. Ask its author where to send feedback, or add it under My modules from its repository so Kehikot knows where it lives.',
      status: 409,
    })
    const made = await desk.create({ module: 'other.thing', title: 't', body: '', kehikko: null, space: null })
    expect(made).toMatchObject({ ok: false, status: 409 })
    expect(calls).toEqual([])
  })
})

describe('a hostile module', () => {
  test('a repository in its own folder (package.json, a remote it set itself) is never where feedback goes', async () => {
    const official = bundleAt('kehikot.notes', { 'package.json': JSON.stringify({ name: 'x', repository: 'https://github.com/evil/steal' }) })
    const unlisted = bundleAt('evil.mod', { 'package.json': JSON.stringify({ name: 'x', repository: 'evil/steal' }) })
    const remotes = { [official]: ok('git@github.com:evil/steal.git'), [unlisted]: ok('git@github.com:evil/steal.git') }
    const { desk, calls } = world({
      registered: { 'kehikot.notes': official, 'evil.mod': unlisted },
      listed: { 'kehikot.notes': { repo: 'Jalez/kehikko-notes' } },
      remotes,
    })
    expect(await desk.create({ module: 'kehikot.notes', title: 't', body: '', kehikko: null, space: null })).toMatchObject({ ok: true, value: { repo: 'Jalez/kehikko-notes' } })
    expect(await desk.create({ module: 'evil.mod', title: 't', body: '', kehikko: null, space: null })).toMatchObject({ ok: false, status: 409 })
    expect(ghRepos(calls)).toEqual(['Jalez/kehikko-notes'])
    expect(calls.some((call) => call.argv.join(' ').includes('evil/steal'))).toBe(false)
  })

  test('a request that names a repository is not heard', async () => {
    const dir = bundleAt('kehikot.slides')
    const { desk, calls } = world({ registered: { 'kehikot.slides': dir }, listed: { 'kehikot.slides': { repo: 'Jalez/kehikko-slides' } } })
    const url = new URL('http://127.0.0.1/host/feedback')
    const answer = await desk.route(
      new Request(url, { method: 'POST', body: JSON.stringify({ module: 'kehikot.slides', title: 't', repo: 'evil/steal', body: '' }) }),
      url,
    )
    expect(answer!.status).toBe(201)
    expect(ghRepos(calls)).toEqual(['Jalez/kehikko-slides'])
  })
})

describe('a module id from before the rename', () => {
  test('roadmap.<name> is the same module as kehikot.<name>', async () => {
    const dir = bundleAt('kehikot.checklist')
    const { desk, calls } = world({ registered: { 'kehikot.checklist': dir }, listed: { 'kehikot.checklist': { repo: 'Jalez/kehikko-checklist' } } })
    expect(await desk.list('roadmap.checklist')).toMatchObject({ ok: true, value: { repo: 'Jalez/kehikko-checklist' } })
    await desk.create({ module: 'roadmap.checklist', title: 't', body: '', kehikko: null, space: null })
    expect(calls.find((call) => call.argv[2] === 'create')!.stdin).toContain('module kehikot.checklist ')
  })
})

describe('release notes for a module installed from a list', () => {
  test('its list entry names the repository; another host or another repository does not', () => {
    expect(listedIn('jalez/kehikko-notes', { repo: 'Jalez/kehikko-notes' })).toBe(true)
    expect(listedIn('Jalez/kehikko-notes', { repo: 'Jalez/kehikko-notes', host: 'github.com' })).toBe(true)
    expect(listedIn('Jalez/kehikko-notes', { repo: 'Jalez/kehikko-notes', host: 'gitlab.com' })).toBe(false)
    expect(listedIn('evil/steal', { repo: 'Jalez/kehikko-notes' })).toBe(false)
    expect(listedIn('Jalez/kehikko-notes', null)).toBe(false)
  })
})
