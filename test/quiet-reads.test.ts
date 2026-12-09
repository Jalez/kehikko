import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CONTENT_SPACES, CONTENT_STEP_STATUS } from 'kehikot-module-protocol'

import { NEWS_EVERY_MS, StepNews } from '../server/agents/stepStatus.ts'
import { REPEAT_WINDOW_MS, REPEATS_MOST, RepeatWatch, answerOf, heardRead, questionOf, repeatLine } from '../server/base/repeats.ts'
import { ASKED_FOR_MS, AskedReads, Told } from '../server/base/settled.ts'
import { adoptRoutes } from '../server/agents/adoptRoutes.ts'
import type { Adoption } from '../server/agents/adoption.ts'

/*
 * #548 (and #384 before it): reads asked hundreds of times a minute, answered the same each time. Two
 * things keep it from coming back: news of "may have moved" is told only when what the readers read
 * changed (`AskedReads` + `StepNews` with `settle`), and every read answered the same too often is said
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

describe('news of "may have moved" is told only when what the readers read changed', () => {
  /*
   * A minute of agents at work: something "may have moved" every 500 ms (an Inbox report, a start's row),
   * and one reader that reads again on every news it is told, as the Inbox reads `steps.status`. Counted
   * with and without `settle`, through the watch that fails the scratch run.
   */
  async function minute(settled: boolean, answers: (second: number) => string) {
    let clock = 0
    let second = 0
    let reads = 0
    const reads$ = new AskedReads(() => clock)
    const watch = new RepeatWatch(() => {}, REPEATS_MOST, () => clock)
    const read = () => reads$.read('/p', '["seam"]', () => ({ steps: answers(second) }))
    const news = new StepNews(
      () => {
        reads += 1
        watch.seen('reader', JSON.stringify(read()), { by: 'kehikot.reader', call: 'steps.status' })
      },
      () => clock,
      CONTENT_STEP_STATUS,
      settled ? () => reads$.print('/p') : undefined,
    )
    read()
    for (let tick = 0; tick < 120; tick += 1) {
      clock += NEWS_EVERY_MS / 2
      second = Math.floor(clock / 1000)
      /* Each whole second the last half-second's news is due: said at once, as the timer would. */
      if (clock % NEWS_EVERY_MS === 0) news.moved('/p', null)
      await flush()
    }
    news.close()
    return { reads, said: watch.said.length }
  }

  test('nothing changes: the reader is woken every second without it, never with it', async () => {
    const before = await minute(false, () => 'same')
    const after = await minute(true, () => 'same')
    expect(before.reads).toBe(60)
    expect(before.said).toBeGreaterThan(0)
    /* The first print is told (nothing was told before); after it, nothing. */
    expect(after.reads).toBeLessThanOrEqual(1)
    expect(after.said).toBe(0)
  })
  test('it changes every ten seconds: each change is told, and only those', async () => {
    const after = await minute(true, (second) => String(Math.floor(second / 10)))
    expect(after.reads).toBeGreaterThanOrEqual(6)
    expect(after.reads).toBeLessThanOrEqual(7)
    expect(after.said).toBe(0)
  })
  test('a print that cannot be made tells the news; a read nobody asked for a while is forgotten', async () => {
    const told: string[] = []
    const news = new StepNews((root, source) => told.push(`${root} ${source}`), () => 0, CONTENT_SPACES, () => Promise.reject(new Error('no')))
    news.moved('/p', null)
    await flush()
    expect(told).toEqual([`/p ${CONTENT_SPACES}`])
    let clock = 0
    let asked = 0
    const reads = new AskedReads(() => clock)
    reads.read('/p', 'tree', () => ++asked)
    await reads.print('/p')
    expect(asked).toBe(2)
    clock += ASKED_FOR_MS + 1
    expect(await reads.print('/p')).toBe(await new AskedReads().print('/p'))
    expect(asked).toBe(2)
  })
})

describe('the page’s reads alongside the Inbox follow what they answer', () => {
  test('a print is news once, until it changes', () => {
    const told = new Told()
    expect(told.changed('1', 'a')).toBe(true)
    expect(told.changed('1', 'a')).toBe(false)
    expect(told.changed('2', 'a')).toBe(true)
    expect(told.changed('1', 'b')).toBe(true)
  })
  test('the line after an adopt is remembered by project, so the host prints it again', async () => {
    let said = 'Added to Auth'
    const asked = new AskedReads()
    const adoption = { afters: () => [{ module: 'm', id: 'i', said, undo: true }] } as unknown as Adoption
    const route = adoptRoutes({ adoption, untracked: () => [], hasProject: () => true, asked })
    const url = new URL('http://127.0.0.1/host/inbox/afters?project=7')
    expect(((await (await route(new Request(url), url))!.json()) as { afters: { said: string }[] }).afters[0]!.said).toBe('Added to Auth')
    const before = await asked.print('7')
    expect(before).not.toBe('')
    expect(await asked.print('7')).toBe(before)
    said = 'Not tracked any more'
    expect(await asked.print('7')).not.toBe(before)
  })
})

describe('how it is wired', () => {
  const source = readFileSync(join(import.meta.dir, '..', 'server', 'server.ts'), 'utf8')
  test('the steps’ turns and the spaces’ map are told through what their readers asked', () => {
    expect(source).toContain('return stepReads.print(root)')
    expect(source).toContain("CONTENT_SPACES, (root) => spaceReads.print(root))")
    /* Both answer tables (a page's `/host/call`, a module server's `/host/server-ask`) read through it. */
    expect(source.match(/steps: stepsAsked,/g)?.length).toBe(2)
    expect(source).not.toContain('steps: stepStatus,')
  })
  test('the page’s reads alongside the Inbox are told by what they answer, on news of the Inbox and of the tree', () => {
    expect(source).toContain('if (pageReadsTold.changed(String(project), print)) wakes.readsChanged(project, print)')
    expect(source).toContain("const project = typeof said.inbox === 'number' ? said.inbox : said.epics")
    /* The adopt desk, the service calls' drafts and the parents' view (a space's sub-spaces control). */
    expect(source.match(/asked: pageReads/g)?.length).toBe(3)
  })
  test('under the scratch drive or a recording, every answer of a read is seen by the watch, which says it in the log; otherwise none is hashed', () => {
    expect(source).toContain("const question = WATCH_REPEATS || perfRecorder.state().state === 'recording' ? questionOf(request) : null")
    expect(source).toContain("const WATCH_REPEATS = process.env.KEHIKOT_WATCH_REPEATS === '1'")
    const drive = readFileSync(join(import.meta.dir, '..', 'dev', 'traffic-counts.drive.mjs'), 'utf8')
    expect(drive).toContain("KEHIKOT_WATCH_REPEATS: '1'")
    expect(source).toContain('if (row && question && answer) heardRead(repeats, request, question, answer, row)')
    expect(source).toContain('console.warn(`[host] ${repeatLine(repeat)}`)')
  })
})
