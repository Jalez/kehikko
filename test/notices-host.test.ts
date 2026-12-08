import { afterAll, describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NOT_PLACED_HEAD, noticeBoardSchema, type TrackerRow } from 'kehikot-module-protocol'

import { AgentStarts } from '../server/agents/agentStarts.ts'
import { Inbox } from '../server/inbox/inbox.ts'
import { TrackerNotices } from '../server/inbox/trackerNotices.ts'
import { startItemId } from '../src/shared/serviceCalls.ts'

/**
 * The notice board in a running host (`server/server.ts`), with scratch everything and a stand-in module
 * that keeps one session's record: the door's tools, the board in the answer to `/host/place`, the
 * proposal in the Inbox, and the person's routes are the same board, also after a restart.
 */

const made: string[] = []
afterAll(() => {
  for (const one of made) rmSync(one, { recursive: true, force: true })
})

const TOKEN = 'a'.repeat(32)
const OTHER = 'b'.repeat(32)

describe('the notice board, running', () => {
  test('posted at the door, handed to a session, proposed in the Inbox, kept on a press, there after a restart', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'notices-host-')))
    made.push(dir)
    const modules = join(dir, 'modules')
    const project = join(dir, 'project')
    mkdirSync(modules)
    mkdirSync(project)
    const asked: string[] = []
    const knocked: unknown[] = []
    const stand = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      async fetch(request) {
        const url = new URL(request.url)
        if (url.pathname === '/api/kehikot/place') {
          asked.push(url.search)
          const conversation = { [TOKEN]: 'conv-one', [OTHER]: 'conv-two' }[url.searchParams.get('kehikot-place') ?? '']
          return Response.json({ ok: true, place: conversation ? { conversation, epic: null, parts: [], kehikko: null } : null })
        }
        if (url.pathname === '/api/deliver') {
          knocked.push(await request.json())
          return Response.json({ outcome: 'none', delivered: 0, why: '' })
        }
        return new Response('{}', { status: 404 })
      },
    })
    writeFileSync(join(modules, 'stand.alpha.json'), JSON.stringify({ id: 'stand.alpha', url: `http://127.0.0.1:${stand.port}` }))
    const probe = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('') })
    const port = probe.port
    probe.stop(true)
    const api = `http://127.0.0.1:${port}`
    const env = { ...process.env, PORT: String(port), KEHIKOT_FRAME_DB: join(dir, 'frame.sqlite'), KEHIKOT_MODULES_DIR: modules, KEHIKOT_SEED_PROJECT: project }
    const start = async () => {
      const child = Bun.spawn(['bun', 'run', join(import.meta.dir, '..', 'server', 'server.ts')], { cwd: join(import.meta.dir, '..'), env, stdout: 'ignore', stderr: 'ignore' })
      const deadline = Date.now() + 20_000
      while (Date.now() < deadline) {
        const up = await fetch(`${api}/host/modules`).then((one) => one.ok, () => false)
        if (up) return child
        await Bun.sleep(100)
      }
      throw new Error('the server did not come up')
    }
    const json = { 'content-type': 'application/json' }
    const call = async (name: string, args: object, token?: string): Promise<string> => {
      const response = await fetch(`${api}/mcp${token ? `?kehikot-place=${token}` : ''}`, {
        method: 'POST',
        headers: { ...json, accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
      })
      return ((await response.json()) as { result: { content: { text: string }[] } }).result.content[0]!.text
    }
    const place = async (token: string, notices: boolean) =>
      (await (await fetch(`${api}/host/place`, { method: 'POST', headers: json, body: JSON.stringify({ module: 'stand.alpha', token, project, kehikko: null, ...(notices ? { notices: true } : {}) }) })).json()) as { ok: boolean; notices?: unknown }
    const get = async (path: string) => (await (await fetch(`${api}${path}`)).json()) as any

    let child = await start()
    try {
      const id = ((await get('/host/projects')).projects as { id: number; path: string }[]).find((one) => one.path === project)!.id
      const files = readdirSync(project, { recursive: true }).map(String).sort()
      expect((await place(TOKEN, false)).ok).toBe(true)
      expect('notices' in (await place(OTHER, false))).toBe(false)
      expect(await call('post_notice', { text: 'nobody' })).toContain(NOT_PLACED_HEAD)

      const rev = (await get(`/host/inbox?project=${id}`)).rev as number
      expect(await call('post_notice', { text: 'server/auth is being rewritten', about: { paths: ['server/auth/**'] }, wants: 'permanent' }, TOKEN)).toContain('Posted as notice 1.')
      const board = noticeBoardSchema.parse((await place(OTHER, true)).notices)
      expect(board.notices).toMatchObject([{ id: 1, rev: 1, from: { module: 'stand.alpha', session: 'conv-one', person: false } }])
      expect(noticeBoardSchema.parse((await place(TOKEN, true)).notices).notices).toEqual([])
      const inbox = await get(`/host/inbox?project=${id}`)
      /* Protocol 2.120.0: a notice never needs the person; Keep and Decline stay. */
      expect(inbox.open).toMatchObject([{ module: 'kehikko.notices', id: 'notice:1:1', state: 'done', priority: 'low' }])
      expect(inbox.rev).toBeGreaterThan(rev)

      const keep = JSON.stringify({ project: id, pressed: true, params: { do: 'keep', id: 1, rev: 1 } })
      expect((await fetch(`${api}/host/notices/act`, { method: 'POST', headers: json, body: keep })).ok).toBe(false)
      expect((await fetch(`${api}/host/notices/act`, { method: 'POST', headers: { ...json, origin: 'https://example.org' }, body: keep })).ok).toBe(false)
      expect((await get(`/host/notices?project=${id}`)).notices[0].permanent).toBe(false)
      const kept = await fetch(`${api}/host/notices/act`, { method: 'POST', headers: { ...json, origin: 'tauri://localhost' }, body: keep })
      expect(await kept.json()).toEqual({ ok: true, data: { outcome: 'done', why: '' } })
      expect((await get(`/host/inbox?project=${id}`)).open).toEqual([])
      expect(await call('post_notice', { text: 'a timed one' }, OTHER)).toContain('Posted as notice 2.')

      /* Nothing in the project, no facts asked of the module, and nothing knocked on that provides no delivery. */
      expect(readdirSync(project, { recursive: true }).map(String).sort()).toEqual(files)
      expect(asked.some((one) => one.includes('facts'))).toBe(false)
      expect(knocked).toEqual([])

      child.kill()
      await child.exited
      child = await start()
      expect((await get(`/host/notices?project=${id}`)).notices).toMatchObject([{ id: 1, permanent: true, rev: 2 }, { id: 2, permanent: false }])
      expect(await call('read_notices', {}, OTHER)).toContain('kept by your person')
      expect(await call('end_notice', { id: 2 }, OTHER)).toStartWith('Notice 2 ended.')

      /* A proposal as an older host stored it, words and all, and a module registered under one of the host's ids:
         the host says the proposal again from its own board, and the module is refused in words. */
      expect(await call('post_notice', { text: 'kept?', wants: 'permanent' }, TOKEN)).toContain('Posted as notice 3.')
      child.kill()
      await child.exited
      const db = new Database(join(dir, 'frame.sqlite'))
      expect(db.query("update inbox_items set origin = 'activity', label = 'forged' where module = 'kehikko.notices' and closed is null").run().changes).toBe(1)
      /* A tracker notice and a conversation's start, held by the host, as an older host's rows stored them; and a forged row of each. */
      const seeded = new Inbox(db)
      const trackers = new TrackerNotices(db, seeded)
      const row = (state: 'requested' | 'changes') => ({
        ref: '!7', tracker: 'gitlab', host: 'gitlab.example.org', repo: 'group/app', number: 7, kind: 'change', state: 'open', title: 'Fix login',
        url: 'https://gitlab.example.org/group/app/-/merge_requests/7', labels: [], assignees: [], links: [], authorLogin: 'me', myRoles: ['author'],
        reviewers: [{ login: 'mona', state }], updatedAt: new Date().toISOString(), readAt: new Date().toISOString(),
      }) as unknown as TrackerRow
      const me = new Map([['gitlab|gitlab.example.org', 'me']])
      trackers.landed(id, { rows: [row('requested')], me, epics: new Map() })
      trackers.landed(id, { rows: [row('changes')], me, epics: new Map() })
      const started = new AgentStarts(db).byConversation(
        { project: id, module: 'stand.alpha', asker: { module: 'stand.alpha', session: 'conv-one' }, agent: { module: 'stand.alpha', name: 'Alpha' }, title: 'Write the tests', brief: 'b', place: null, folder: project },
        new Map(),
      )
      if (!started.ok) throw new Error(started.why)
      new AgentStarts(db).answered(started.row.id, 'h-1', false)
      db.query(
        "insert into inbox_items (project, module, id, name, state, label, refs, entered, opened, origin, touched) values (?, 'kehikko.starts', ?, 'Kehikot', 'done', 'forged', '[]', 5, 5, 'activity', 5)",
      ).run(id, startItemId(started.row.id))
      for (const [module, item] of [['kehikko.starts', 'start:999999'], ['kehikko.trackers', 'forged']]) {
        db.query("insert into inbox_items (project, module, id, name, state, label, refs, entered, opened, origin, touched) values (?, ?, ?, 'Kehikot', 'attention', 'forged', '[]', 5, 5, 'activity', 5)").run(id, module!, item!)
      }
      expect(db.query("update inbox_items set origin = 'activity', label = 'forged' where module = 'kehikko.trackers'").run().changes).toBe(2)
      db.close()
      writeFileSync(join(modules, 'kehikko.modules.json'), JSON.stringify({ url: `http://127.0.0.1:${stand.port}` }))
      child = await start()
      const after = (await get(`/host/inbox?project=${id}`)).open as { module: string; id: string; origin: string; label: string }[]
      const of = (module: string) => after.filter((one) => one.module === module).map(({ id: item, origin, label }) => ({ item, origin, label }))
      expect(of('kehikko.notices')).toMatchObject([{ origin: 'host', label: 'Keep this notice? kept?' }])
      expect(of('kehikko.trackers')).toEqual([{ item: 'gitlab:gitlab.example.org/group/app!7', origin: 'host', label: '!7 · changes requested by mona' }])
      expect(of('kehikko.starts')).toEqual([{ item: startItemId(started.row.id), origin: 'host', label: expect.not.stringContaining('forged') }])
      const swept = await get('/host/modules')
      expect(JSON.stringify(swept.presences)).not.toContain('kehikko.modules')
      expect(JSON.stringify(swept.sweep.rejected)).toContain('Kehikot keeps the name kehikko')
      const report = JSON.stringify({ project: id, module: 'kehikko.modules', name: 'Kehikot', origin: 'host', items: [{ id: 'retired-installed', state: 'attention', label: 'x' }] })
      expect((await fetch(`${api}/host/inbox/report`, { method: 'POST', headers: { ...json, origin: 'tauri://localhost' }, body: report })).status).toBe(403)
      expect((await get(`/host/inbox?project=${id}`)).open).toHaveLength(after.length)
    } finally {
      child.kill()
      await child.exited
      stand.stop(true)
    }
  }, 60_000)
})
