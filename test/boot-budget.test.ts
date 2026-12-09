import { afterAll, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/*
 * The start's budget, on a fixture: twelve projects (half with a committed `.kehikot`, which the start
 * asks git about), and twenty registrations of modules that are not running. The page is served within
 * 800 ms of the process starting, by the host's own timeline (`GET /host/startup`), and nothing holds the
 * event loop past 100 ms while the start settles — the host's own stall line (`loopStalls.ts`) is the
 * judge. An audit measured a 5.4 s stall at one start: nine MCP requests gave up, and the official list
 * and the registry, both asynchronous, waited seconds behind synchronous git and file reads.
 */

const PAGE_BUDGET_MS = 800
const SETTLE_MS = 3_000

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
    const steps = ((await (await fetch(`${api}/host/startup`)).json()) as { steps: { step: string; at: number }[] }).steps
    expect((await (await fetch(`${api}/host/projects`)).json()).projects.length).toBe(12)
    const served = steps.find((one) => one.step === 'page served')?.at ?? Infinity
    if (served > PAGE_BUDGET_MS) console.error(steps.map((one) => `${one.at} ms ${one.step}`).join('\n'))
    expect(served).toBeLessThan(PAGE_BUDGET_MS)
  } finally {
    child.kill()
    await child.exited
    said = (await new Response(child.stdout).text()) + (await new Response(child.stderr).text())
  }
  const stalls = said.split('\n').filter((line) => line.includes('the event loop was held'))
  expect(stalls).toEqual([])
}, 90_000)
