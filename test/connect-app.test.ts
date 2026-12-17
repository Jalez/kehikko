import { Database } from 'bun:sqlite'
import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ActivityItem } from 'kehikot-module-protocol'

import { answerMade, connectApp, type ConnectAppDeps } from '../server/connect/connectApp.ts'
import { ConnectStore } from '../server/connect/connectStore.ts'
import { connectDoor } from '../server/connect/connectWiring.ts'
import { deliver } from '../server/connect/deliver.ts'
import { connectAppTool } from '../server/mcp/tools/connections.ts'
import type { Door } from '../server/mcp/door.ts'
import { isHostQuestion } from '../src/shared/hostIds.ts'
import { CONNECT_INBOX_MODULE } from '../src/shared/connect.ts'

/** `connect_app` (`docs/kehikot-connector.md` §1.3, §3): the key goes into the app's env file, and nowhere else. */

const scratch = mkdtempSync(join(tmpdir(), 'kehikot-connect-app-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

const git = (root: string, ...args: string[]) => {
  const ran = Bun.spawnSync(['git', '-C', root, ...args], { stdout: 'ignore', stderr: 'pipe' })
  if (ran.exitCode !== 0) throw new Error(ran.stderr.toString())
}

function rig() {
  const root = mkdtempSync(join(scratch, 'p'))
  git(root, 'init', '-q')
  writeFileSync(join(root, '.gitignore'), '.env*\n!.env.example\nlinked.env\nconfig.json\n')
  const db = new Database(':memory:')
  db.exec('create table projects (id integer primary key)')
  const store = new ConnectStore(db)
  const reports: { project: number; items: ActivityItem[] }[] = []
  const project = { id: 1, name: 'Storefront', path: root }
  const deps: ConnectAppDeps = {
    store,
    projects: () => [project],
    tree: () => [],
    conversation: () => null,
    attachments: () => null,
    report: (id, items) => reports.push({ project: id, items }),
    tell: () => ({ ok: true }),
    address: () => 'http://127.0.0.1:4100',
  }
  const ask = (over: object = {}) => ({ name: 'Storefront web', kinds: [{ kind: 'bug.runtime', summary: 'A runtime error' }], envFile: '.env.local', ...over })
  const connect = (over: object = {}) => connectApp(deps, project, ask(over), 'An agent')
  return { root, db, store, deps, project, reports, ask, connect, env: join(root, '.env.local') }
}

const keyIn = (path: string): string => /^KEHIKOT_CONNECT_KEY=(kc_\S+)$/m.exec(readFileSync(path, 'utf8'))![1]!

describe('connect_app', () => {
  test('the key is written to the env file, works, and is in no answer, item or row', async () => {
    const r = rig()
    const door = { connections: connectDoor(r.deps, () => 'Claude'), here: { via: 'token', module: 'kehikot.claude', project: r.project } } as unknown as Door
    const said = await connectAppTool.run({ door }, r.ask())
    expect(said.failed).toBe(false)
    const key = keyIn(r.env)
    expect(readFileSync(r.env, 'utf8')).toBe(`KEHIKOT_CONNECT_URL=http://127.0.0.1:4100\nKEHIKOT_CONNECT_KEY=${key}\n`)
    expect(statSync(r.env).mode & 0o777).toBe(0o600)
    expect(r.store.byToken(key)).toMatchObject({ id: 'storefront-web', projects: [1], kinds: [{ kind: 'bug.runtime', summary: 'A runtime error' }] })
    for (const seen of [said, r.reports, connectDoor(r.deps).list(), r.db.query('select * from connect_made').all()]) expect(JSON.stringify(seen)).not.toContain('kc_')
    expect(r.reports.at(-1)!.items[0]).toMatchObject({ label: 'Storefront web was connected by an agent', detail: 'Claude’s conversation connected it; its key is in .env.local.' })
  })

  test('what the file held is kept, on lines of its own', async () => {
    const r = rig()
    writeFileSync(r.env, 'API=1')
    expect(await r.connect()).toMatchObject({ ok: true, file: '.env.local' })
    expect(readFileSync(r.env, 'utf8')).toStartWith('API=1\nKEHIKOT_CONNECT_URL=')
  })

  test('a file it may not write is refused, and nothing is made', async () => {
    const r = rig()
    const outside = join(scratch, 'outside')
    mkdirSync(outside, { recursive: true })
    symlinkSync(outside, join(r.root, 'away'))
    writeFileSync(join(outside, 'real.env'), '')
    symlinkSync(join(outside, 'real.env'), join(r.root, 'linked.env'))
    writeFileSync(join(r.root, '.env.tracked'), '')
    git(r.root, 'add', '-f', '.env.tracked')
    const files: [unknown, string][] = [
      ['../outside/.env', 'inside this project'],
      [join(outside, '.env'), 'inside this project'],
      ['away/.env', 'inside this project'],
      ['.git/.env', 'inside this project'],
      ['linked.env', 'plain file'],
      ['nowhere/.env', 'not there'],
      ['config.json', 'env file by its name'],
      ['.env.example', 'does not ignore'],
      ['.env.tracked', 'does not ignore'],
      ['.env\n.local', 'envFile is'],
      [undefined, 'envFile is'],
    ]
    for (const [envFile, why] of files) {
      const done = await r.connect({ envFile })
      expect([envFile, done.ok, done.ok ? '' : done.why]).toEqual([envFile, false, expect.stringContaining(why)])
    }
    expect(r.store.apps()).toEqual([])
    expect(r.reports).toEqual([])
    expect(existsSync(join(outside, '.env'))).toBe(false)
    expect(readFileSync(join(outside, 'real.env'), 'utf8')).toBe('')
  })

  test('a folder that is no repository ignores nothing, so it is refused', async () => {
    const r = rig()
    rmSync(join(r.root, '.git'), { recursive: true })
    expect(await r.connect()).toMatchObject({ ok: false, why: expect.stringContaining('does not ignore') })
  })

  test('a second key is the person’s: the same name, or a file that holds one; two calls at once make one app', async () => {
    const r = rig()
    const both = await Promise.all([r.connect(), r.connect()])
    expect(both.map((one) => one.ok).sort()).toEqual([false, true])
    const held = readFileSync(r.env, 'utf8')
    expect(await r.connect({ name: 'storefront WEB', envFile: '.env' })).toMatchObject({ ok: false, why: expect.stringContaining('connected to Storefront already') })
    expect(await r.connect({ name: 'Another' })).toMatchObject({ ok: false, why: expect.stringContaining('already holds') })
    expect(readFileSync(r.env, 'utf8')).toBe(held)
    expect(r.store.apps()).toHaveLength(1)
  })

  test('an app whose key could not be written is taken back', async () => {
    const r = rig()
    writeFileSync(r.env, 'API=1\n', { mode: 0o400 })
    const done = await r.connect()
    expect(done).toMatchObject({ ok: false, why: expect.stringContaining('EACCES') })
    expect(r.store.apps()).toEqual([])
  })

  test('a name or kinds that do not read are refused; so is a conversation with no place', async () => {
    const r = rig()
    for (const over of [{ name: ' ' }, { kinds: [] }, { kinds: undefined }, { kinds: [{ kind: 'Bad Kind', summary: '' }] }]) expect((await r.connect(over)).ok).toBe(false)
    const said = await connectAppTool.run({ door: { connections: connectDoor(r.deps), here: null } as unknown as Door }, r.ask())
    expect(said).toMatchObject({ failed: true, text: expect.stringContaining('set_my_place') })
    expect(existsSync(r.env)).toBe(false)
  })
})

describe('its line in the Inbox', () => {
  const line = (r: ReturnType<typeof rig>) => r.reports.at(-1)!.items.filter((one) => one.id.startsWith('connected:'))

  test('is a question the host answers, and stays beside what the app sends', async () => {
    const r = rig()
    await r.connect()
    expect(isHostQuestion({ module: CONNECT_INBOX_MODULE, id: line(r)[0]!.id, origin: 'host' }, 'answer')).toBe(true)
    deliver(r.deps, r.store.app('storefront-web')!, { id: 'e1', kind: 'bug.runtime', title: 'It broke' })
    expect(r.reports.at(-1)!.items).toHaveLength(2)
    expect(line(r)).toHaveLength(1)
  })

  test('Revoke stops the key and takes every line away', async () => {
    const r = rig()
    await r.connect()
    const key = keyIn(r.env)
    expect(answerMade(r.deps, 'connected:storefront-web', 'Revoke').ok).toBe(true)
    expect(r.store.byToken(key)).toBeNull()
    expect(r.reports.at(-1)!.items).toEqual([])
    expect(answerMade(r.deps, 'connected:storefront-web', 'Revoke').ok).toBe(false)
  })

  test('Keep it leaves the app and takes the line away; another word does nothing', async () => {
    const r = rig()
    await r.connect()
    expect(answerMade(r.deps, 'connected:storefront-web', 'Maybe').ok).toBe(false)
    expect(line(r)).toHaveLength(1)
    expect(answerMade(r.deps, 'connected:storefront-web', 'Keep it').ok).toBe(true)
    expect(line(r)).toEqual([])
    expect(r.store.byToken(keyIn(r.env))).not.toBeNull()
  })
})
