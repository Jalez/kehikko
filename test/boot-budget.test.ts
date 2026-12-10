import { afterAll, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { STALL_OVER_MS } from '../server/base/loopStalls.ts'

/*
 * The start's budget, on a fixture: twelve projects (half with a committed `.kehikot`, which the start
 * asks git about), and twenty registrations of modules that are not running. Before the page is served
 * the host's main thread runs at most 800 ms, by the host's own timeline (`GET /host/startup`, its `cpu`),
 * and nothing this host runs holds the event loop past 100 ms while the start settles — the host's own
 * stall line (`loopStalls.ts`), and the part of it the main thread ran, is the judge. An audit measured a
 * 5.4 s stall at one start: nine MCP requests gave up, and the official list and the registry, both
 * asynchronous, waited seconds behind synchronous git and file reads.
 *
 * The code's work, never the machine's wall clock. This test judged wall time once and failed on GitHub's
 * macOS runners at 830–1087 ms while the same commits served the page in about 200 ms on a Mac (median of
 * 30 starts, p95 221 ms, with no change between 9 and 10 December): a shared runner that does not run the
 * process, or spawns git slowly, grows wall time while this host does nothing, and one 116 ms "stall" there
 * was the runner. The main thread's own CPU time grows only with work this code does on the loop. Waiting
 * on git is not the loop held. A synchronous program is — the loop held while the main thread does not
 * run — so the fixture counts those, and there are none: the two `git` runs a development host made
 * before serving the page (`forAgents.ts`, over the whole history) were most of the wall time between the
 * trees of spaces read and listening, here and on the runners.
 */

const PAGE_BUDGET_MS = 800
const SETTLE_MS = 3_000
/** A stall line's own words for the part the main thread ran (`ranSaid`, `loopStalls.ts`). */
const RAN = /\(main thread ran (\d+) ms of it\)/

const made: string[] = []
afterAll(() => {
  for (const one of made) rmSync(one, { recursive: true, force: true })
})

function git(cwd: string, ...args: string[]): void {
  Bun.spawnSync(['git', '-C', cwd, '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { stdout: 'ignore', stderr: 'ignore' })
}

test('the page is served within its budget, and nothing holds the loop while the start settles', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'boot-budget-')))
  made.push(dir)
  const modules = join(dir, 'modules')
  mkdirSync(modules)
  const page = join(dir, 'index.html')
  writeFileSync(page, '<!doctype html><title>Kehikot</title>')
  const projects: string[] = []
  for (let i = 0; i < 12; i++) {
    const project = join(dir, `project-${i}`)
    mkdirSync(join(project, '.kehikot'), { recursive: true })
    Bun.spawnSync(['git', 'init', '-q', project])
    writeFileSync(join(project, 'README.md'), 'x\n')
    if (i % 2 === 1) {
      mkdirSync(join(project, '.kehikot', 'host', 'epics'), { recursive: true })
      for (let e = 0; e < 5; e++) writeFileSync(join(project, '.kehikot', 'host', 'epics', `e${e}.json`), JSON.stringify({ name: `Epic ${e}` }))
      git(project, 'add', '-A', '-f')
      git(project, 'commit', '-qm', 'first')
    }
    projects.push(project)
  }
  for (let i = 0; i < 20; i++) writeFileSync(join(modules, `kehikot.fixture${i}.json`), JSON.stringify({ url: `http://127.0.0.1:${1 + i}`, dir: join(dir, `module-${i}`) }))

  const probe = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('') })
  const port = probe.port
  probe.stop(true)
  const api = `http://127.0.0.1:${port}`
  const env = { ...process.env, PORT: String(port), KEHIKOT_TEST_PAGE: page, KEHIKOT_MODULES_DIR: modules, KEHIKOT_FRAME_DB: join(dir, 'frame.sqlite'), KEHIKOT_SEED_PROJECT: projects[0]! }
  const root = join(import.meta.dir, '..')
  const json = { 'content-type': 'application/json', origin: api }

  const boot = async () => {
    const child = Bun.spawn(['bun', 'run', join(import.meta.dir, 'fixtures', 'boot', 'entry.ts')], { cwd: root, env, stdout: 'pipe', stderr: 'pipe' })
    const deadline = Date.now() + 20_000
    while (Date.now() < deadline) {
      if (await fetch(`${api}/`).then((one) => one.ok, () => false)) return child
      await Bun.sleep(20)
    }
    child.kill()
    throw new Error('the host did not serve its page')
  }

  /* The first start makes the projects known; the second is the one measured, as every later start is. */
  let child = await boot()
  try {
    for (const project of projects.slice(1)) {
      await fetch(`${api}/host/projects`, { method: 'POST', headers: json, body: JSON.stringify({ path: project }) }).then((one) => one.text())
    }
  } finally {
    child.kill()
    await child.exited
  }

  child = await boot()
  let said = ''
  try {
    /* Asked while the start settles, as agents do: each is answered, not left waiting. */
    const asked = await Promise.all(
      Array.from({ length: 9 }, () =>
        fetch(`${api}/mcp`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
          signal: AbortSignal.timeout(5_000),
        }).then((one) => one.status, () => 0),
      ),
    )
    expect(asked.every((status) => status === 200)).toBe(true)
    await Bun.sleep(SETTLE_MS)
    const steps = ((await (await fetch(`${api}/host/startup`)).json()) as { steps: { step: string; at: number; cpu?: number }[] }).steps
    expect((await (await fetch(`${api}/host/projects`)).json()).projects.length).toBe(12)
    const served = steps.find((one) => one.step === 'page served')
    /* Both said every time, so a run's numbers can be compared with the last: the wall clock is the machine's too, `cpu` is this code's. */
    console.log(`boot budget: page served at ${served?.at} ms, the main thread ran ${served?.cpu} ms of it`)
    if (!served || served.cpu === undefined || served.cpu >= PAGE_BUDGET_MS) console.error(steps.map((one) => `${one.at} ms (cpu ${one.cpu ?? '-'} ms) ${one.step}`).join('\n'))
    expect(served?.cpu ?? Infinity).toBeLessThan(PAGE_BUDGET_MS)
  } finally {
    child.kill()
    await child.exited
    said = (await new Response(child.stdout).text()) + (await new Response(child.stderr).text())
  }
  const lines = said.split('\n').filter((line) => line.includes('the event loop was held'))
  if (lines.length) console.error(lines.join('\n'))
  /* Held by this host: the main thread ran past the stall threshold in it. A line that does not say is counted. */
  const held = lines.filter((line) => Number(RAN.exec(line)?.[1] ?? Infinity) > STALL_OVER_MS)
  expect(held).toEqual([])
  /* A synchronous program holds the loop without running it: none, counted by the fixture (`fixtures/boot/entry.ts`). */
  expect(said.split('\n').filter((line) => line.startsWith('boot fixture: a synchronous program'))).toEqual([])
}, 90_000)
