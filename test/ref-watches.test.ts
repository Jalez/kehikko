import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TrackerRow } from 'kehikot-module-protocol'

import type { Door } from '../server/mcp/door.ts'
import { watchTool } from '../server/mcp/tools/orchestrator.ts'
import { AgentMessages, sessionIdOf } from '../server/messages/agentMessages.ts'
import type { Here } from '../server/messages/doorPlaces.ts'
import { messageDesk } from '../server/messages/messageRoutes.ts'
import { open } from '../server/projects/canvases.ts'
import { addProject, projectById, type Project } from '../server/projects/projects.ts'
import { AGENT_REFRESH_REFUSED } from '../server/trackers/reading.ts'
import type { Source } from '../server/trackers/sources.ts'
import { judgeChecks, REF_WATCH, RefWatches, type RefWatchDeps } from '../server/answers/refWatches.ts'
import { ANYWAY_MS, CiMoved } from '../server/trackers/ciMoved.ts'
import type { HttpGet } from '../server/trackers/common.ts'
import type { Source } from '../server/trackers/sources.ts'

/** Jalez/kehikko#567: any conversation waits for a change's CI with one `watch`, and is woken once with the outcome. */

const T0 = Date.parse('2026-12-09T10:00:00Z')
const MIN = 60_000

function row(over: Partial<TrackerRow> = {}): TrackerRow {
  return { ref: '!7', tracker: 'gitlab', host: 'gitlab.com', repo: 'g/p', kind: 'change', state: 'open', title: 'Make the login faster', url: 'https://gitlab.com/g/p/-/merge_requests/7', ...over } as TrackerRow
}

const watch = { id: 'c1', ref: '!7', at: T0, until: T0 + REF_WATCH.LASTS_MS, saw: false, last: null }

describe('judgeChecks: when a watch on a ref fires', () => {
  test('a pipeline that had finished before the watch is the previous push’s: it waits', () => {
    const got = judgeChecks(watch, row({ pipeline: 'success', pipelineAt: new Date(T0 - 5 * MIN).toISOString() }), T0 + MIN)
    expect(got).toEqual({ wait: true, saw: false, last: 'success' })
  })

  test('seen running, then finished: it fires with the outcome, the title and the pipeline’s page', () => {
    const running = judgeChecks(watch, row({ pipeline: 'running' }), T0 + MIN)
    expect(running).toEqual({ wait: true, saw: true, last: 'running' })
    const got = judgeChecks({ ...watch, saw: true, last: 'running' }, row({ pipeline: 'failed', pipelineUrl: 'https://gitlab.com/g/p/-/pipelines/9' }), T0 + 9 * MIN)
    expect(got).toEqual({ fire: 'Your watch c1 on !7 ended: CI failed on !7 — Make the login faster. https://gitlab.com/g/p/-/pipelines/9' })
  })

  test('never seen running, but finished after the watch began (a fast pipeline): it fires', () => {
    const got = judgeChecks(watch, row({ pipeline: 'success', pipelineAt: new Date(T0 + 2 * MIN).toISOString() }), T0 + 3 * MIN)
    expect('fire' in got && got.fire).toContain('CI passed on !7')
  })

  test('merged or closed before a pipeline finished: it fires', () => {
    const got = judgeChecks(watch, row({ state: 'merged' }), T0 + MIN)
    expect('fire' in got && got.fire).toBe('Your watch c1 on !7 ended: !7 was merged before a pipeline finished — Make the login faster.')
  })

  test('an issue has no CI: it fires at once', () => {
    const got = judgeChecks({ ...watch, ref: '#7' }, row({ ref: '#7', kind: 'issue' }), T0 + MIN)
    expect('fire' in got && got.fire).toContain('it is an issue, which has no CI')
  })

  test('nothing read yet: it waits; out of time: it says so, with the last state read', () => {
    expect(judgeChecks(watch, undefined, T0 + MIN)).toEqual({ wait: true, saw: false, last: null })
    const got = judgeChecks({ ...watch, saw: true, last: 'running' }, undefined, watch.until)
    expect('fire' in got && got.fire).toBe('Your watch c1 on !7 ended: no pipeline finished in 180 minutes since you asked (last read: is running). Watch it again if you still wait.')
  })
})

describe('RefWatches: any conversation, Root or any depth, is woken once', () => {
  let db: Database
  let folder: string
  let project: Project
  let clock: number
  let held: TrackerRow | undefined
  let refreshed: { refs: string[] }[]
  let declined: string | null
  let sources: Source[]
  let messages: AgentMessages
  let said: { project: number; to: { module: string; session: string }; body: string }[]

  const trackers: ReturnType<RefWatchDeps['trackers']> = {
    own: async () => sources,
    refresh: async (_root, scope) => {
      refreshed.push({ refs: 'refs' in scope ? [...scope.refs] : [] })
      return declined ? { outcome: 'declined' as const, at: null, why: declined } : { outcome: 'read' as const, at: new Date(clock).toISOString(), why: '' }
    },
    get: () => ({ rows: held ? [held] : [], missing: [], sources: [], at: null }) as never,
  }

  const here = (space: string[] | null, conversation = 'aaaaaaaa-1111-2222-3333-444444444444', token: string | null = 'tok-1'): Here => ({
    token,
    via: 'token',
    module: 'kehikot.someagent',
    conversation,
    project,
    epic: space?.[0] ?? null,
    parts: space?.slice(1) ?? [],
    key: null,
    canvas: null,
    space,
  })

  const make = () => {
    const desk = messageDesk({ db, messages, resolve: async () => ({ here: null }), nameOf: () => null, changed: () => {}, setTimer: () => null })
    return new RefWatches({
      db,
      trackers: () => trackers,
      projectById: (id) => projectById(db, id),
      say: (p, to, body) => {
        said.push({ project: p, to, body })
        return desk.hostSay(p, to, body)
      },
      now: () => clock,
    })
  }

  beforeEach(() => {
    db = open(':memory:')
    folder = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-refwatch-')))
    const added = addProject(db, folder, 'a project')
    if (!added.ok) throw new Error('no project')
    project = added.project
    clock = T0
    held = row({ pipeline: 'success', pipelineAt: new Date(T0 - 10 * MIN).toISOString() })
    refreshed = []
    declined = null
    sources = []
    messages = new AgentMessages(db, () => clock)
    said = []
  })
  afterEach(() => {
    db.close()
    rmSync(folder, { recursive: true, force: true })
  })

  test('one rule at Root and at depth 3: both are watched and both are woken with their own outcome', async () => {
    const watches = make()
    const root = await watches.watch(here(null), { about: { ref: '!7' }, when: 'checks' })
    expect(root.failed).toBe(false)
    expect(root.text).toContain('that is the pipeline before your watch, so it waits for the next one')
    const deep = await watches.watch(here(['auth', 'login', 'form'], 'bbbbbbbb-1111-2222-3333-444444444444', 'tok-2'), { about: { ref: '!7' } })
    expect(deep.failed).toBe(false)
    expect(refreshed).toEqual([{ refs: ['!7'] }, { refs: ['!7'] }])

    clock = T0 + MIN
    held = row({ pipeline: 'running' })
    await watches.tick()
    expect(said).toEqual([])
    clock = T0 + 8 * MIN
    held = row({ pipeline: 'success' })
    await watches.tick()
    expect(said.map((one) => one.to.session).sort()).toEqual(['aaaaaaaa-1111-2222-3333-444444444444', 'bbbbbbbb-1111-2222-3333-444444444444'])
    expect(said.every((one) => one.body.includes('CI passed on !7'))).toBe(true)
    /* Kept in the messages record as the host's word to that one session, which its module delivers. */
    expect(messages.all(project.id).filter((one) => one.body.includes('CI passed on !7')).length).toBe(2)
    /* Once, then it ends. */
    await watches.tick()
    expect(said.length).toBe(2)
    expect(watches.open()).toEqual([])
  })

  test('it outlives a restart of the host: a new RefWatches over the same database fires it', async () => {
    await make().watch(here(['auth']), { about: { ref: '!7' } })
    held = row({ pipeline: 'failed', pipelineAt: new Date(T0 + 4 * MIN).toISOString() })
    clock = T0 + 5 * MIN
    await make().tick()
    expect(said.map((one) => one.body)).toEqual([expect.stringContaining('CI failed on !7')])
  })

  test('a bare #7 is GitHub’s number 7 where the project is on GitHub alone, and GitLab’s issue 7 elsewhere', async () => {
    const source = (tracker: 'github' | 'gitlab') => ({ tracker, host: `${tracker}.com`, repo: 'acme/widgets', default: true, listed: true }) as Source
    const watches = make()
    sources = [source('github'), source('gitlab')]
    expect(await watches.watch(here(null), { about: { ref: '#7' } })).toEqual({ text: expect.stringContaining('gh#7'), failed: true })
    sources = [source('github')]
    const open = await watches.watch(here(null), { about: { ref: '#7' } })
    expect(open).toEqual({ text: expect.stringContaining('gh#7, when its CI finishes'), failed: false })
    expect(refreshed).toEqual([{ refs: ['gh#7'] }])
    expect((await watches.watch(here(null), { about: { ref: 'gh#7' } })).text).toContain('is open already')
    /* GitHub's own issue is still said to be one, once it is read. */
    held = row({ ref: 'gh#8', kind: 'issue' })
    expect((await watches.watch(here(null), { about: { ref: '#8' } })).text).toContain('gh#8 is an issue')
  })

  test('refused in words: no place token, an issue, a malformed ref, a project read only on a press', async () => {
    const watches = make()
    expect((await watches.watch(here(null, 'x', null), { about: { ref: '!7' } })).text).toContain('no place token')
    expect((await watches.watch(here(null), { about: { ref: '#7' } })).text).toContain('an issue has no CI')
    expect((await watches.watch(here(null), { about: { ref: 'seven' } })).text).toContain('about.ref is one ref')
    expect((await watches.watch(here(null), { about: { ref: '!7' }, when: 'done' })).text).toContain('when: checks')
    declined = 'Trackers are read only when you press Refresh in this project.'
    const off = await watches.watch(here(null), { about: { ref: '!7' } })
    expect(off).toEqual({ text: expect.stringContaining('So a watch could not see !7'), failed: true })
    /* The agent's own budget (read less than a minute ago) is no refusal: the watch reads it next minute. */
    declined = AGENT_REFRESH_REFUSED.recent
    expect((await watches.watch(here(null), { about: { ref: '!7' } })).failed).toBe(false)
  })

  test('the same ref twice is the one watch; at most REF_WATCH.MOST; remove takes one back', async () => {
    const watches = make()
    const first = await watches.watch(here(null), { about: { ref: '!7' } })
    const again = await watches.watch(here(null), { about: { ref: '!7' } })
    expect(again.text).toContain('is open already')
    for (let n = 8; n < 8 + REF_WATCH.MOST - 1; n++) expect((await watches.watch(here(null), { about: { ref: `!${n}` } })).failed).toBe(false)
    expect((await watches.watch(here(null), { about: { ref: '!99' } })).text).toContain('the most it may')
    const id = /Watch (c\w+)/.exec(first.text)![1]!
    expect(watches.remove(here(['other'], 'cccccccc-1111-2222-3333-444444444444', 'tok-3'), id)).toBeNull()
    expect(watches.remove(here(null), id)).toEqual({ text: `Watch ${id} was removed.`, failed: false })
  })

  test('the door’s watch tool sends a ref to RefWatches whoever asks — a leaf space’s conversation too — and a space to the parent path', async () => {
    const watches = make()
    let parent = 0
    const door = {
      here: here(['auth', 'login']),
      refWatches: watches,
      orchestration: { who: () => ({ role: 'none' }), watch: () => (parent++, { text: 'parent path', failed: true }) },
    } as unknown as Door
    const ref = await watchTool.run({ door }, { about: { ref: '!7' }, when: 'checks' })
    expect(ref.failed).toBe(false)
    expect(watches.open().map((one) => [one.ref, one.session])).toEqual([['!7', sessionIdOf('aaaaaaaa-1111-2222-3333-444444444444', 'tok-1')]])
    expect((await watchTool.run({ door }, { about: { space: ['auth', 'login', 'x'] }, when: 'done', why: 'w' })).text).toBe('parent path')
    const id = watches.open()[0]!.id
    expect((await watchTool.run({ door }, { remove: id })).text).toBe(`Watch ${id} was removed.`)
    expect((await watchTool.run({ door }, { remove: 'wNotMine' })).text).toBe('parent path')
    expect(parent).toBe(2)
  })
})

describe('waiting for CI', () => {
  const START = Date.parse('2026-12-17T10:00:00.000Z')
  const MIN = 60_000
  const own = [{ tracker: 'github', host: 'github.com', repo: 'acme/widgets', listed: true, default: true }] as unknown as Source[]

  test('is free while nothing moved: read first, then after news, a minute after that, and every 20 minutes', async () => {
    let checks = 'queued'
    let clock = START
    const asked: string[] = []
    const get: HttpGet = async (_tool, _host, path, etag) => {
      asked.push(path)
      const body = path.includes('/pulls/') ? JSON.stringify({ head: { sha: 'a'.repeat(40) } }) : checks
      return etag === body ? { status: 304, etag, body: '' } : { status: 200, etag: body, body }
    }
    const ci = new CiMoved(get, () => clock)
    const tick = async (read = true) => {
      clock += MIN
      const news = await ci.of(own, ['gh#5'])
      if (read) news.landed()
      return news.refs.length
    }
    expect([await tick(), await tick(), await tick()]).toEqual([1, 0, 0])
    checks = 'done'
    /* A read that did not land is asked for again. */
    expect([await tick(false), await tick(), await tick(), await tick()]).toEqual([1, 1, 1, 0])
    clock += ANYWAY_MS
    expect(await tick()).toBe(1)
    expect(asked.every((path) => path.startsWith('repos/acme/widgets/'))).toBe(true)
  })

  test('with no way to ask, or no answer, the ref is read as before', async () => {
    expect((await new CiMoved(undefined, () => START).of(own, ['gh#5'])).refs).toEqual(['gh#5'])
    const silent = new CiMoved(async () => null, () => START)
    for (let n = 0; n < 3; n += 1) {
      const news = await silent.of(own, ['gh#5'])
      news.landed()
      expect(news.refs).toEqual(['gh#5'])
    }
  })

  test('a change that has shown no CI for half an hour ends its watch, but only on a reading that could ask', () => {
    const watch = { id: 'w', ref: 'gh#5', at: START, until: START + REF_WATCH.LASTS_MS, saw: false, last: null }
    const row = { kind: 'change', state: 'open', ref: 'gh#5', title: 'T', pipeline: null } as never
    const late = START + REF_WATCH.NO_CI_MS
    expect(judgeChecks(watch, row, late - 1)).toMatchObject({ wait: true })
    expect(judgeChecks(watch, row, late, false)).toMatchObject({ wait: true })
    expect(judgeChecks({ ...watch, saw: true }, row, late)).toMatchObject({ wait: true })
    expect(judgeChecks(watch, row, late)).toMatchObject({ fire: expect.stringContaining('has shown no CI in 30 minutes') })
  })
})
