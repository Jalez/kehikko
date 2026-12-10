import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { builtForModules, format, scanRepo, scanText, workspace } from '../dev/storage-boundary.ts'

/**
 * The storage boundary: project data lives only under `<project>/.kehikot/`.
 * See `dev/storage-boundary.ts` for the rule and the allowlist, and
 * docs/README.md, "Where data lives".
 */

const rules = (text: string, file = 'store.ts') => scanText(text, file).map((v) => v.rule)

describe('what the scanner flags', () => {
  test('the shapes that have actually been wrong', () => {
    expect(rules("const dir = process.env.NOTIFICATIONS_DATA ?? join(HERE, 'data')")).toEqual(['data-segment'])
    expect(rules("const dir = process.env.TESTS_DATA ?? join(process.cwd(), 'data')")).toEqual(['data-segment'])
    expect(rules("const guess = join(project, 'data', 'papers')")).toEqual(['data-segment'])
    expect(rules("db = new Database(join(ROOT, 'data', 'requests.db'))")).toEqual(['data-segment'])
    expect(rules("return statSync(resolve(root, 'data', 'epics'))")).toEqual(['data-segment'])
    expect(rules("const where = 'data/epics/x.json'")).toEqual(['data-literal'])
    expect(rules("const store = join(homedir(), '.mymodule', 'store.json')")).toEqual(['home-path'])
    expect(rules('const flag = `${process.env.HOME}/.thing`')).toEqual(['home-path'])
    expect(rules("writeFileSync(join(import.meta.dir, 'notes.json'), text)")).toEqual(['anchored-write'])
    expect(rules('db = new Database(path, { create: true })')).toEqual(['database'])
  })

  test('shell scripts', () => {
    expect(rules('[ -d "$ROOT/data/epics" ]', 'run.sh')).toEqual(['data-literal'])
    expect(rules('mkdir -p "$HOME/.mything"', 'run.sh')).toEqual(['home-path'])
    expect(rules('echo hi > ~/.mything/log', 'run.sh')).toEqual(['home-path'])
    expect(rules('# mkdir -p "$HOME/.mything" in a comment', 'run.sh')).toEqual([])
  })

  test('what it leaves alone', () => {
    expect(rules("const file = moduleFile(projectPath, MODULE_ID, 'notes')")).toEqual([])
    expect(rules("child.stdout.on('data', (chunk) => out += chunk)")).toEqual([])
    expect(rules("const html = readFileSync(join(ROOT, 'src', 'index.html'), 'utf8')")).toEqual([])
    expect(rules('for (const root of [homedir(), ...paths]) {}')).toEqual([])
    expect(rules('db = new Database(file)\nconst d = moduleDir(p, id)')).toEqual([])
  })

  test('comments are not code', () => {
    expect(rules("// join(HERE, 'data')")).toEqual([])
    expect(rules(" * It was `join(import.meta.dir, 'data')`, and that was wrong")).toEqual([])
    expect(rules("/* join(ROOT, 'data')\n   join(ROOT, 'data') */\nconst x = 1")).toEqual([])
    expect(rules("const x = 1 // was join(ROOT, 'data')")).toEqual([])
  })

  test('the allowlist: machine-level state, each with a reason', () => {
    expect(rules("return join(homedir(), 'Library', 'Application Support', 'Kehikot', 'modules')")).toEqual([])
    expect(rules("const m = join(homedir(), 'Library', 'Application Support', 'Kehikot')")).toEqual([])
    expect(rules("return join(homedir(), '.claude.json')")).toEqual([])
    expect(rules("const LOGS = join(homedir(), 'Library', 'Logs', 'Kehikot')")).toEqual([])
    expect(rules("const dir = mkdtempSync(join(tmpdir(), 'x-'))")).toEqual([])
    expect(rules("const db = new Database(':memory:')")).toEqual([])
    /* Review's Factory key and Factory's per-author rules, wherever their variable moves them. */
    expect(rules("const dir = process.env.KEHIKOT_KEYS_DIR || join(homedir(), 'Library', 'Application Support', 'Kehikot', 'keys')")).toEqual([])
    expect(rules("const dir = process.env.KEHIKOT_KEYS_DIR ?? `${process.env.HOME}/.config/kehikot/keys`")).toEqual([])
    expect(rules("const dir = process.env.KEHIKOT_FACTORY_DIR || join(homedir(), 'Library', 'Application Support', 'Kehikot', 'factory')")).toEqual([])
    /* The user's cache directory, for what a module can make again, as each system names it. */
    expect(rules("return join(homedir(), 'Library', 'Caches', 'Kehikot', 'paper')")).toEqual([])
    expect(rules('const dir = `${process.env.HOME}/Library/Caches/Kehikot/browser`')).toEqual([])
    expect(rules("return join(env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'kehikot', 'paper')")).toEqual([])
    expect(rules("return join(env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'Kehikot', 'Cache', 'browser')")).toEqual([])
    /* Another program's cache, or a cache folder of one's own under the home directory, is still flagged. */
    expect(rules("const dir = join(homedir(), '.cache', 'mymodule')")).toEqual(['home-path'])
    /* A key or a rule file anywhere else is still flagged. */
    expect(rules("const key = join(homedir(), '.review-factory', 'key')")).toEqual(['home-path'])
    /* File-scoped entries only hold in their file. */
    expect(scanText('const db = new Database(file, { create: true })', 'server/projects/canvasesSchema.ts')).toEqual([])
    expect(rules('const db = new Database(file, { create: true })', 'server/other.ts')).toEqual(['database'])
    expect(rules('db = new Database(somewhere, { create: true })', 'src/requests.ts')).toEqual(['database'])
    /* A space's worktree is made beside its repository, by the one file that says where; nowhere else. */
    const beside = 'mkdirSync(join(HERE, `${name}-worktrees`))'
    expect(rules(beside, 'server/git/checkoutPlace.ts')).toEqual([])
    expect(rules(beside, 'server/git/ownCheckout.ts')).toEqual(['anchored-write'])
  })

  test('the inline escape hatch needs a reason', () => {
    expect(rules("const x = join(root, 'data') // kehikot-storage: allow legacy, read to migrate")).toEqual([])
    expect(rules("// kehikot-storage: allow legacy, read to migrate\nconst x = join(root, 'data')")).toEqual([])
    expect(rules("const x = join(root, 'data') // kehikot-storage: allow")).toEqual(['data-segment'])
  })
})

describe('the boundary holds', () => {
  test('this host stores nothing outside .kehikot/', () => {
    const host = { name: 'kehikko', dir: join(import.meta.dir, '..') }
    const found = scanRepo(host)
    if (found.length) console.error(format(found, [host]))
    expect(found).toEqual([])
  })

  const { repos, missing } = workspace()
  const siblings = repos.length > 1
  if (!siblings) {
    console.warn(
      'storage-boundary: SKIPPING the workspace scan — no sibling repos found '
        + `(looked for ${missing.join(', ') || 'the protocol and the module registry'}).`,
    )
  }
  test.skipIf(!siblings)('every workspace repo stores nothing outside .kehikot/ (bun run check:storage)', () => {
    const found = repos.flatMap(scanRepo)
    if (found.length) {
      console.error(`storage-boundary: ${found.length} violation(s) — project data belongs under <project>/.kehikot/<module>/`)
      console.error(format(found, repos))
    }
    expect(found.map((v) => `${v.repo}/${v.file}:${v.line} [${v.rule}]`)).toEqual([])
  })

  test('the workspace scan reads only what exists', () => {
    for (const repo of repos) expect(existsSync(repo.dir)).toBe(true)
  })
})

describe('the packages built for modules that a module runs', () => {
  /* Two registered modules carrying the same package built for modules (it names the protocol as a peer), one
     that is not, and the protocol itself: the shared code is scanned once, as the module's own. */
  const root = mkdtempSync(join(tmpdir(), 'kehikot-storage-follows-'))
  afterAll(() => rmSync(root, { recursive: true, force: true }))
  const put = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  for (const one of ['a', 'b']) {
    put(`registry/kehikot.${one}.json`, JSON.stringify({ dir: join(root, one) }))
    put(`${one}/package.json`, JSON.stringify({ dependencies: { shared: 'git+x', other: '1', 'kehikot-module-protocol': 'git+y' } }))
    put(`${one}/node_modules/shared/package.json`, JSON.stringify({ name: 'shared', version: '1.0.0', peerDependencies: { 'kehikot-module-protocol': '>=2 <3' } }))
    put(`${one}/node_modules/shared/src/keep.ts`, "export const keep = () => writeFileSync(join(homedir(), 'kept.json'), '')\n")
    put(`${one}/node_modules/other/package.json`, JSON.stringify({ name: 'other', version: '1.0.0' }))
    put(`${one}/node_modules/other/src/x.ts`, "export const x = join(homedir(), 'x')\n")
  }
  const env = { HOME: root, KEHIKOT_MODULES_DIR: join(root, 'registry'), KEHIKOT_SCAN_PROJECTS: root }

  test('are found by the package, not by a list: only one that names the protocol as a peer, never the protocol', () => {
    expect(builtForModules(join(root, 'a'))).toEqual([{ name: 'shared@1.0.0', dir: join(root, 'a', 'node_modules', 'shared', 'src') }])
    expect(builtForModules(join(root, 'nowhere'))).toEqual([])
  })

  test('are scanned once per package and version, and held to the same rule', () => {
    const { repos } = workspace(env)
    const shared = repos.filter((repo) => repo.name.startsWith('shared@'))
    expect(shared.map((repo) => repo.name)).toEqual(['shared@1.0.0'])
    expect(repos.some((repo) => repo.name.startsWith('other@'))).toBe(false)
    expect(shared.flatMap(scanRepo).map((one) => `${one.repo}/${one.file} [${one.rule}]`)).toEqual(['shared@1.0.0/keep.ts [home-path]'])
  })
})
