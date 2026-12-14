import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CONTENT_SPACES, type ActivityItem } from 'kehikot-module-protocol'

import { StepNews } from '../server/agents/stepStatus.ts'
import { REPEAT_WINDOW_MS, REPEATS_MOST, RepeatWatch, answerOf, heardRead, questionOf, repeatLine } from '../server/base/repeats.ts'
import { adoptRoutes } from '../server/agents/adoptRoutes.ts'
import type { Adoption } from '../server/agents/adoption.ts'
import { Inbox } from '../server/inbox/inbox.ts'
import { open } from '../server/projects/canvases.ts'
import { addProject } from '../server/projects/projects.ts'

/*
 * #548 (and #384 before it): reads asked hundreds of times a minute, answered the same each time. Two
 * things keep it from coming back: news is told by what its readers read from, when it moved — an agent's
 * words in the Inbox are not a turn (`Inbox.onTurned`) — and every read answered the same too often is said
 * (`RepeatWatch`), which the scratch run fails on (`dev/traffic-counts.drive.mjs`).
 */

const flush = () => new Promise((done) => setTimeout(done, 0))

describe('a read answered the same again and again is said', () => {
  test(`more than ${REPEATS_MOST} times in a minute, answered the same: said once a minute`, () => {
    let clock = 0
    const said: string[] = []
    const watch = new RepeatWatch((one) => said.push(repeatLine(one)), REPEATS_MOST, () => clock)
    for (let n = 0; n < 240; n += 1) {
      watch.seen('kehikot.reader\u0000POST /host/call\u0000q', 'same', { by: 'kehikot.reader', call: 'POST /host/call (steps.status)' })
      clock += 500
    }
    /* Two a second for two minutes: past the allowance at the 21st, and once more a minute later. */
    expect(said.length).toBe(2)
    expect(said[0]).toContain('kehikot.reader asked POST /host/call (steps.status) 21 times')
  })
  test('a different answer starts again; a read spread over the minute is never said', () => {
    let clock = 0
    const watch = new RepeatWatch(() => {}, REPEATS_MOST, () => clock)
    for (let n = 0; n < 120; n += 1) {
      watch.seen('a', String(n % 2), { by: 'm', call: 'changing' })
      watch.seen('b', 'same', { by: 'm', call: 'slow' })
      clock += Math.ceil(REPEAT_WINDOW_MS / REPEATS_MOST)
    }
    expect(watch.said).toEqual([])
  })
  test('the question is printed without the server’s one-time pass, and a stream is not compared', async () => {
    const ask = (pass: string) => new Request('http://127.0.0.1/host/server-ask', { method: 'POST', body: JSON.stringify({ module: 'kehikot.m', pass, method: 'messages.read', params: {} }) })
    expect(await questionOf(ask('one'))).toBe((await questionOf(ask('two')))!)
    expect(questionOf(new Request('http://127.0.0.1/host/open', { method: 'POST', body: '{}' }))).toBeNull()
    expect(answerOf(new Response('data: 1\n\n', { headers: { 'content-type': 'text/event-stream' } }))).toBeNull()
    const watch = new RepeatWatch(() => {}, 2)
    for (let n = 0; n < 3; n += 1) {
      const request = ask(`pass-${n}`)
      const answer = Response.json({ ok: true, data: { messages: [] } })
      heardRead(watch, request, questionOf(request)!, answerOf(answer)!, { by: 'kehikot.m', kind: 'POST', path: '/host/server-ask', reason: 'messages.read' })
      expect(await answer.json()).toEqual({ ok: true, data: { messages: [] } })
    }
    await flush()
    await flush()
    expect(watch.said).toEqual([{ by: 'kehikot.m', call: 'POST /host/server-ask (messages.read)', times: 3 }])
  })
})

describe('an agent’s words in the Inbox are no news to what reads which conversations are where', () => {
  /*
   * A minute of agents at work: an agent's list every 500 ms whose words change each time, as a working
   * conversation's label does. What follows the conversations (the parents' view, the spaces' map, the steps'
   * turns) is told by `onTurned`, which hears only a turn: an entry opened, closed, or changed state, session or place.
   */
  let db: Database
  let folder: string
  let project: number
  beforeEach(() => {
    db = open(':memory:')
    folder = mkdtempSync(join(tmpdir(), 'kehikko-quiet-reads-'))
    const added = addProject(db, folder, 'a project')
    if (!added.ok) throw new Error(added.why)
    project = added.project.id
  })
  afterEach(() => {
    db.close()
    rmSync(folder, { recursive: true, force: true })
  })
  const item = (state: ActivityItem['state'], label: string, more: Partial<ActivityItem> = {}): ActivityItem => ({ id: 's1', state, label, session: 's1', ...more })

  test('a minute of words is told as the turns it held, once each, after the write', async () => {
    let clock = 1_000
    const inbox = new Inbox(db, () => clock)
    const turned: number[] = []
    inbox.onTurned = (one) => turned.push(one)
    inbox.report(project, 'kehikot.agent', 'Agent', [item('working', 'Reading 0')])
    /* Told once the write is done, never inside it. */
    expect(turned).toEqual([])
    await flush()
    expect(turned).toEqual([project])
    for (let n = 1; n <= 120; n += 1) {
      clock += 500
      /* Half of them also say a new `since` in the same state: still no turn while nothing was seen. */
      inbox.report(project, 'kehikot.agent', 'Agent', [item('working', `Reading ${n}`, n % 2 ? { since: clock } : {})])
    }
    await flush()
    expect(turned).toEqual([project])
    /* Its turn ends; then it moves to a space; then its list is empty and it closes: three turns. */
    inbox.report(project, 'kehikot.agent', 'Agent', [item('attention', 'Needs you')])
    await flush()
    inbox.report(project, 'kehikot.agent', 'Agent', [item('attention', 'Needs you', { place: { epic: 'auth' } })])
    await flush()
    inbox.report(project, 'kehikot.agent', 'Agent', [])
    await flush()
    expect(turned).toEqual([project, project, project, project])
  })

  test('what the person does is a turn, told once however many it changed', async () => {
    const inbox = new Inbox(db)
    inbox.report(project, 'kehikot.agent', 'Agent', [item('attention', 'One'), { ...item('attention', 'Two'), id: 's2', session: 's2' }])
    await flush()
    const turned: number[] = []
    inbox.onTurned = (one) => turned.push(one)
    inbox.touched(project)
    inbox.touched(project)
    await flush()
    expect(turned).toEqual([project])
  })
})

describe('the steps’ news is told on every move it is given, at most once a second', () => {
  test('no reading again before telling: a move is told', async () => {
    const told: string[] = []
    const news = new StepNews((root, source) => told.push(`${root} ${source}`), () => 0, CONTENT_SPACES)
    news.moved('/p', null)
    await flush()
    expect(told).toEqual([`/p ${CONTENT_SPACES}`])
    news.close()
  })
})

describe('the page’s reads alongside the Inbox answer what is held', () => {
  test('the line after an adopt is read as it is now', async () => {
    let said = 'Added to Auth'
    const adoption = { afters: () => [{ module: 'm', id: 'i', said, undo: true }] } as unknown as Adoption
    const route = adoptRoutes({ adoption, untracked: () => [], hasProject: () => true })
    const url = new URL('http://127.0.0.1/host/inbox/afters?project=7')
    const read = async () => ((await (await route(new Request(url), url))!.json()) as { afters: { said: string }[] }).afters[0]!.said
    expect(await read()).toBe('Added to Auth')
    said = 'Not tracked any more'
    expect(await read()).toBe('Not tracked any more')
  })
})

describe('how it is wired', () => {
  const source = readFileSync(join(import.meta.dir, '..', 'server', 'server.ts'), 'utf8')
  test('the steps’ turns and the spaces’ map are answered as they are, and told by what they are read from', () => {
    /* Both answer tables (a page's `/host/call`, a module server's `/host/server-ask`) answer from the steps' status itself. */
    expect(source.match(/steps: stepStatus,/g)?.length).toBe(2)
    expect(source).not.toContain('AskedReads')
    expect(source).toContain('const spacesNews = new StepNews((root, source, epic) => void contents.announce(root, source, epic), Date.now, CONTENT_SPACES)')
    /* A turn of the Inbox, never its every revision: an agent's words wake no reader (#548). */
    expect(source).toContain('inbox.onTurned = (project) => {')
    expect(source).toContain('const root = rootOf(said.map ?? said.epics)\n')
  })
  test('each of the page’s reads alongside the Inbox is told by what it is read from', () => {
    /* The adoption's and the service calls' news, in the agents' wiring. */
    const agents = readFileSync(join(import.meta.dir, '..', 'server', 'agentsWiring.ts'), 'utf8')
    expect(agents).toContain("wakes.readsChanged(project, 'afters')")
    expect(agents).toContain("wakes.readsChanged(project, 'drafts')")
    /* The parents' view, told only when what the page reads moved (`ParentsNews`). */
    expect(source).toContain("(project) => wakes.readsChanged(project, 'parents')")
    expect(source).toContain('parentsNews.moved(project)')
    expect(source).toContain('parentsNews.moved(said.epics)')
  })
  test('under the scratch drive or a recording, every answer of a read is seen by the watch, which says it in the log; otherwise none is hashed', () => {
    expect(source).toContain("const question = WATCH_REPEATS || perfRecorder.state().state === 'recording' ? questionOf(request) : null")
    /* The scratch drive turns it on (`traffic-counts.test.ts` holds the drive to it). */
    expect(source).toContain("const WATCH_REPEATS = process.env.KEHIKOT_WATCH_REPEATS === '1'")
    expect(source).toContain('if (row && question && answer) heardRead(repeats, request, question, answer, row)')
    expect(source).toContain('console.warn(`[host] ${repeatLine(repeat)}`)')
  })
})

describe('the parents view is told only when it moved', () => {
  test('a turn that moved nothing in the view tells no page; one that did tells once', async () => {
    const { ParentsNews } = await import('../server/agents/orchestrator/routes.ts')
    let view = { parents: [] as string[] }
    const told: number[] = []
    const news = new ParentsNews(() => view as never, (project) => told.push(project))
    news.moved(7)
    for (let i = 0; i < 10; i++) news.moved(7)
    view = { parents: ['auth'] }
    news.moved(7)
    news.moved(7)
    expect(told).toEqual([7, 7])
  })
})
