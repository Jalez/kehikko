import { describe, expect, test } from 'bun:test'

import type { ActivityItem } from 'kehikot-module-protocol'

import type { PerfState } from '../server/base/perfRecorder.ts'
import { SLOW, SlowWatch } from '../server/base/slowWatch.ts'
import { SLOW_INBOX_MODULE, SLOW_SAYS, slowId, slowOfferDesk, type SlowRecorder } from '../server/inbox/slowOffer.ts'
import { isHostQuestion } from '../src/shared/hostIds.ts'

/**
 * "Kehikot has been slow" (Jalez/kehikko#611): the host offers a recording in the Inbox when it is busy or freezing,
 * once a day per project with a screen, records only on the person's press — or by itself when they turned that on —
 * and the line follows the recording to its folder, with Copy summary.
 */

function clock(start = new Date(2026, 11, 9, 15, 0, 0).getTime()) {
  let at = start
  return { now: () => at, date: () => new Date(at), go: (ms: number) => void (at += ms) }
}

describe('the watch', () => {
  test('busy is over half a core averaged over a whole five minutes, not before the window is whole', () => {
    const c = clock()
    let cpu = 0
    const watch = new SlowWatch(c.now, () => cpu)
    for (let i = 0; i < 10; i += 1) {
      watch.sample()
      c.go(SLOW.sampleMs)
      cpu += SLOW.sampleMs * 0.8
    }
    expect(watch.slow()).toBeNull()
    for (let i = 0; i < 12; i += 1) {
      watch.sample()
      c.go(SLOW.sampleMs)
      cpu += SLOW.sampleMs * 0.8
    }
    watch.sample()
    expect(watch.slow()).toEqual({ minutes: 5, why: 'busy' })
    /* Still busy two minutes on: counted from the first window's start. */
    for (let i = 0; i < 8; i += 1) {
      c.go(SLOW.sampleMs)
      cpu += SLOW.sampleMs * 0.8
      watch.sample()
    }
    expect(watch.slow()!.minutes).toBe(7)
  })

  test('a quiet host is not slow; a short busy burst does not make five minutes busy', () => {
    const c = clock()
    let cpu = 0
    const watch = new SlowWatch(c.now, () => cpu)
    for (let i = 0; i < 30; i += 1) {
      watch.sample()
      c.go(SLOW.sampleMs)
      cpu += SLOW.sampleMs * (i < 4 ? 1 : 0.1)
    }
    watch.sample()
    expect(watch.slow()).toBeNull()
  })

  test('freezing is three stalls of a second or more within five minutes; shorter ones and older ones do not count', () => {
    const c = clock()
    const watch = new SlowWatch(c.now, () => 0)
    watch.stall(1200)
    watch.stall(900)
    c.go(SLOW.windowMs + 1)
    watch.stall(1500)
    watch.stall(2000)
    expect(watch.slow()).toBeNull()
    watch.stall(1000)
    expect(watch.slow()!.why).toBe('freezing')
  })
})

function fakeRecorder() {
  let state: PerfState = { state: 'idle' }
  let settle: (s: PerfState) => void = () => {}
  let done: Promise<PerfState> = Promise.resolve(state)
  const starts: string[] = []
  const recorder: SlowRecorder = {
    state: () => state,
    start: async (ms, by) => {
      starts.push(by)
      state = { state: 'recording', startedAt: 'now', endsAt: ms, ms, by }
      done = new Promise((resolve) => (settle = resolve))
      return { ok: true, state }
    },
    finished: () => done,
  }
  return {
    recorder,
    starts,
    save: async (dir: string) => {
      state = { state: 'saved', dir, at: 'now', stoppedEarly: false, summary: '# summary' }
      settle(state)
      await new Promise((resolve) => setTimeout(resolve, 0))
    },
  }
}

function setup(auto = false) {
  const c = clock()
  const watch = new SlowWatch(c.now, () => 0)
  const reports: { project: number; items: readonly ActivityItem[] }[] = []
  const copied: string[] = []
  const shown: string[] = []
  const rec = fakeRecorder()
  let open = [{ id: 1, name: 'Big project' }]
  const desk = slowOfferDesk({
    inbox: {
      report: (project, module, _name, items, options) => {
        expect(module).toBe(SLOW_INBOX_MODULE)
        expect(options?.origin).toBe('host')
        reports.push({ project, items })
        return { rev: reports.length } as never
      },
    },
    open: () => open,
    recorder: rec.recorder,
    auto: () => auto,
    copy: (text) => (copied.push(text), true),
    reveal: (dir) => (shown.push(dir), true),
    changed: () => {},
    by: 'Kehikot',
    watch,
    now: c.date,
  })
  const freeze = () => {
    for (let i = 0; i < 3; i += 1) desk.stall(1500)
  }
  const last = (project = 1) => reports.filter((one) => one.project === project).at(-1)?.items[0] ?? null
  return { c, desk, reports, copied, shown, rec, freeze, last, setOpen: (next: typeof open) => void (open = next) }
}

describe('the Inbox line', () => {
  test('offers once a day per open project, and records nothing until the press', async () => {
    const s = setup()
    s.desk.tick()
    expect(s.reports).toEqual([])
    s.freeze()
    s.desk.tick()
    const id = slowId(s.c.date())
    expect(s.last()).toMatchObject({ id, state: 'attention', label: SLOW_SAYS.offer(5, 'Big project') })
    expect(s.last()!.question!.choices).toEqual([SLOW_SAYS.choices.record, SLOW_SAYS.choices.later])
    expect(s.rec.starts).toEqual([])
    expect(isHostQuestion({ module: SLOW_INBOX_MODULE, origin: 'host', id }, 'answer')).toBe(true)
    /* Still slow: not offered again today. */
    s.desk.tick()
    expect(s.reports).toHaveLength(1)
    /* Not now closes it, and it stays closed today. */
    expect(await s.desk.answer(1, id, SLOW_SAYS.choices.later)).toEqual({ ok: true, said: '' })
    expect(s.last()).toBeNull()
    s.freeze()
    s.desk.tick()
    expect(s.reports).toHaveLength(2)
    /* Tomorrow, offered again. */
    s.c.go(24 * 3600_000)
    s.freeze()
    s.desk.tick()
    expect(s.last()!.id).toBe(slowId(s.c.date()))
  })

  test('Record performance records; the line follows it to Saved, with Copy summary and Show folder', async () => {
    const s = setup()
    s.freeze()
    s.desk.tick()
    const id = s.last()!.id
    expect(await s.desk.answer(1, id, SLOW_SAYS.choices.record)).toEqual({ ok: true, said: '' })
    expect(s.rec.starts).toEqual(['the person, from the Inbox'])
    expect(s.last()).toMatchObject({ state: 'working', label: SLOW_SAYS.recording })
    await s.rec.save('/logs/performance-1')
    expect(s.last()).toMatchObject({ state: 'attention', label: 'Saved: /logs/performance-1' })
    expect(s.last()!.question!.choices).toEqual([SLOW_SAYS.choices.copy, SLOW_SAYS.choices.show, SLOW_SAYS.choices.done])
    expect(await s.desk.answer(1, id, SLOW_SAYS.choices.copy)).toEqual({ ok: true, said: SLOW_SAYS.copied })
    expect(s.copied).toEqual(['# summary'])
    expect((await s.desk.answer(1, id, SLOW_SAYS.choices.show)).ok).toBe(true)
    expect(s.shown).toEqual(['/logs/performance-1'])
    await s.desk.answer(1, id, SLOW_SAYS.choices.done)
    expect(s.last()).toBeNull()
  })

  test('a press it does not have, or a line of another day, is refused', async () => {
    const s = setup()
    s.freeze()
    s.desk.tick()
    const id = s.last()!.id
    expect((await s.desk.answer(1, id, SLOW_SAYS.choices.copy)).ok).toBe(false)
    expect((await s.desk.answer(1, 'slow:2020-01-01', SLOW_SAYS.choices.record)).ok).toBe(false)
    expect(s.rec.starts).toEqual([])
  })

  test('with "Record automatically when slow" on, it records by itself once a day and says so', async () => {
    const s = setup(true)
    s.setOpen([{ id: 1, name: 'Big project' }, { id: 2, name: 'Other' }])
    s.freeze()
    s.desk.tick()
    expect(s.rec.starts).toEqual(['Kehikot, because it was slow'])
    expect(s.last(1)).toMatchObject({ state: 'working', label: SLOW_SAYS.recordingAuto(5, 'Big project') })
    expect(s.last(2)).toMatchObject({ state: 'working' })
    await s.rec.save('/logs/performance-2')
    expect(s.last(2)).toMatchObject({ label: 'Saved: /logs/performance-2' })
  })

  test('never offers while a recording runs', () => {
    const s = setup()
    void s.rec.recorder.start(1000, 'the page')
    s.freeze()
    s.desk.tick()
    expect(s.reports).toEqual([])
  })
})
