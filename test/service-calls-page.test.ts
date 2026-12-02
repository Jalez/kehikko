import { describe, expect, test } from 'bun:test'
import { SERVICE_CALL_SAYS, servicesCallResult, type ServicesCallResult } from 'kehikot-module-protocol'

import { hereOf } from '../src/app/useServiceCalls.ts'
import { keptSaid } from '../src/app/Starting.tsx'
import { makeAsk, type CanvasControls } from '../src/host/ask.ts'
import { ACTIVATION_MS, DISMISSALS_MS, SERVICE_CALL_PAGE_SAYS as SAYS, ServiceCallDoor, type AskedFrom, type Asking } from '../src/host/serviceCalls.ts'
import type { CallFrom } from '../src/host/serviceCallsClient.ts'
import { START_SAYS, type StartOffer } from '../src/shared/serviceCalls.ts'

/**
 * `services.call` from a module's page (protocol 2.116.0): the page's rules, apart from its drawing. A
 * fresh press, the host's dialog every time and one at a time, and a module muted once the person closed
 * three of its requests.
 */

const PLANNER = 'stand.planner'
const CALL = { service: 'agent.tasks', op: 'start', body: { title: 'Wire it up', brief: 'Do it.' } }
const OFFER: StartOffer = {
  from: { module: PLANNER, name: 'Planner' },
  service: 'agent.tasks',
  op: 'start',
  title: 'Wire it up',
  brief: 'Do it.',
  agent: { module: 'stand.one', name: 'One' },
  choose: [],
  update: [],
  placed: true,
  at: { id: 7, key: 'wide', name: 'Wide' },
  folder: '/p',
  runs: 'Here.',
  had: null,
  step: null,
}
const ASKED: ServicesCallResult = { outcome: 'asked', why: '', answer: null }
const declined = (why: string): ServicesCallResult => ({ outcome: 'declined', why, answer: null })

function make(over: { here?: AskedFrom; offer?: () => Promise<{ offer: StartOffer } | { result: ServicesCallResult }> } = {}) {
  const state = { now: 1_000_000, saw: false, shown: [] as (Asking | null)[], asked: [] as CallFrom[], let: [] as string[] }
  const door = new ServiceCallDoor({
    here: () => over.here ?? { project: 1, kehikko: 'wide', from: { epic: 'methods', parts: [] }, busy: false },
    offer: async (call) => {
      state.asked.push(call)
      return over.offer ? over.offer() : { offer: OFFER }
    },
    show: (asking) => state.shown.push(asking),
    sawPress: () => state.saw,
    letGo: (module) => state.let.push(module),
    clock: () => state.now,
  })
  return { door, state }
}

describe('a page’s call', () => {
  test('on a fresh press the host’s dialog opens and the answer is `asked`, whatever is then chosen', async () => {
    const { door, state } = make()
    expect(await door.call(PLANNER, CALL, true)).toEqual(ASKED)
    expect(state.asked).toEqual([{ module: PLANNER, project: 1, kehikko: 'wide', params: CALL }])
    expect(state.shown).toEqual([{ key: 1, call: state.asked[0]!, from: { epic: 'methods', parts: [] }, offer: OFFER }])
  })

  test('with no press nothing is asked, and the keyboard is let go so that the next press is seen', async () => {
    const { door, state } = make()
    expect(await door.call(PLANNER, CALL, false)).toEqual(declined(SERVICE_CALL_SAYS.noPress))
    expect(state).toMatchObject({ asked: [], shown: [], let: [PLANNER] })
  })

  test('a closed operation, what the host says, and a token are refused before the server is asked', async () => {
    const { door, state } = make()
    expect((await door.call(PLANNER, { ...CALL, op: 'view' }, true)).why).toBe('Kehikot does not relay agent.tasks.view for a module.')
    expect((await door.call(PLANNER, { ...CALL, body: { ...CALL.body, folder: '/etc' } }, true)).why).toContain('folder, which is Kehikot’s to say')
    expect(await door.call(PLANNER, { ...CALL, token: 'x'.repeat(30) }, true)).toEqual(declined(SERVICE_CALL_SAYS.pageToken))
    expect(state).toMatchObject({ asked: [], shown: [], let: [] })
  })

  test('one at a time, whichever module asks, from the moment the first is taken', async () => {
    const { door, state } = make()
    const both = await Promise.all([door.call(PLANNER, CALL, true), door.call('stand.second', CALL, true)])
    expect(both).toEqual([ASKED, declined(SAYS.busy)])
    expect(await door.call(PLANNER, CALL, true)).toEqual(declined(SAYS.busy))
    door.closed(PLANNER, false)
    state.saw = true
    expect(await door.call('stand.second', CALL, true)).toEqual(ASKED)
    expect(state.shown.filter(Boolean).length).toBe(2)
  })

  test('another of the host’s own questions is open: declined; what the server declines is the answer, and the next may ask', async () => {
    expect(await make({ here: { project: 1, kehikko: null, from: { epic: null, parts: [] }, busy: true } }).door.call(PLANNER, CALL, true)).toEqual(declined(SAYS.busy))
    expect(await make({ here: { why: SAYS.notHere } }).door.call(PLANNER, CALL, true)).toEqual(declined(SAYS.notHere))
    const no = make({ offer: async () => ({ result: declined('no') }) })
    expect(await no.door.call(PLANNER, CALL, true)).toEqual(declined('no'))
    expect(await no.door.call(PLANNER, CALL, true)).toEqual(declined('no'))
    const broken = make({ offer: () => Promise.reject(new Error('gone')) })
    expect((await broken.door.call(PLANNER, CALL, true)).outcome).toBe('unavailable')
    expect((await broken.door.call(PLANNER, CALL, true)).outcome).toBe('unavailable')
  })

  test('nobody can do it: the module is told, and the dialog says it to the person', async () => {
    const { door, state } = make({ offer: async () => ({ offer: { ...OFFER, agent: null, placed: false } }) })
    expect(await door.call(PLANNER, CALL, true)).toEqual({ outcome: 'unavailable', why: START_SAYS.noAgent, answer: null })
    expect(state.shown.length).toBe(1)
  })

  test('three dismissals in ten minutes mute the module until the page is loaded again; a start is none, and another module is not muted', async () => {
    const { door, state } = make()
    const press = async (module: string, dismissed: boolean) => {
      state.now += ACTIVATION_MS + 1
      const got = await door.call(module, CALL, true)
      if (got.outcome === 'asked') door.closed(module, dismissed)
      return got
    }
    await press(PLANNER, true)
    await press(PLANNER, false)
    await press(PLANNER, true)
    state.now += DISMISSALS_MS
    /* Those two are ten minutes old. */
    await press(PLANNER, true)
    await press(PLANNER, true)
    expect(await press(PLANNER, true)).toEqual(ASKED)
    expect(await press(PLANNER, true)).toEqual(declined(SAYS.muted))
    state.now += DISMISSALS_MS * 10
    expect(await press(PLANNER, true)).toEqual(declined(SAYS.muted))
    expect(await press('stand.second', true)).toEqual(ASKED)
    /* A load is a new door. */
    expect(await make().door.call(PLANNER, CALL, true)).toEqual(ASKED)
  })

  test('the press that closed the dialog is no press in the module’s page', async () => {
    const { door, state } = make()
    await door.call(PLANNER, CALL, true)
    door.closed(PLANNER, true)
    state.now += 1000
    expect(await door.call(PLANNER, CALL, true)).toEqual(declined(SERVICE_CALL_SAYS.noPress))
    state.saw = true
    expect(await door.call(PLANNER, CALL, true)).toEqual(ASKED)
    door.closed(PLANNER, false)
    state.saw = false
    state.now += ACTIVATION_MS + 1
    expect(await door.call(PLANNER, CALL, true)).toEqual(ASKED)
  })
})

describe('where the frame that asks stands', () => {
  const framing = { module: { id: PLANNER }, shown: true, away: false } as never
  const page = { project: { id: 1, uid: 'p-uid' }, open: { key: 'wide' }, from: { epic: 'methods', parts: ['login'] }, framings: [framing], others: [null, null] }
  const stands = (over = {}) => ({ pinned: false, projectId: 'p-uid', epic: 'methods', parts: [], ...over })
  test('an unpinned one stands where the person does; a pinned one where it was pinned, and never in another project', () => {
    expect(hereOf(page, PLANNER, stands())).toEqual({ project: 1, kehikko: 'wide', from: { epic: 'methods', parts: ['login'] }, busy: false })
    expect(hereOf(page, PLANNER, null)).toMatchObject({ from: { epic: 'methods' } })
    expect(hereOf({ ...page, others: [null, {}] }, PLANNER, null)).toMatchObject({ busy: true })
    expect(hereOf(page, PLANNER, stands({ pinned: true, epic: 'results', space: ['results', 'deep'] }))).toMatchObject({ from: { epic: 'results', parts: [], space: ['results', 'deep'] } })
    expect(hereOf(page, PLANNER, stands({ pinned: true, projectId: 'other' }))).toEqual({ why: SAYS.pinned })
  })
  test('one that is not shown on the open kehikko, or with no project open, asks nothing', () => {
    expect(hereOf({ ...page, project: null }, PLANNER, null)).toEqual({ why: SAYS.noProject })
    expect(hereOf(page, 'stand.second', null)).toEqual({ why: SAYS.notHere })
    for (const over of [{ shown: false }, { away: true }]) expect(hereOf({ ...page, framings: [{ ...(framing as object), ...over } as never] }, PLANNER, null)).toEqual({ why: SAYS.notHere })
  })
  test('where it is kept, in the person’s own names', () => {
    const space = { path: [{ id: 'methods', name: 'Methods' }, { id: 'login', name: 'Log in' }] }
    expect(keptSaid({ epic: 'methods', parts: [], space: ['methods', 'login'] }, 'Wide', space)).toBe('On Wide, in Methods › Log in.')
    expect(keptSaid({ epic: 'results', parts: [] }, 'Wide', space)).toBe('On Wide, in results.')
    expect(keptSaid({ epic: null, parts: [] }, null, null)).toBe('In the whole project.')
  })
})

describe('the frame’s conversation', () => {
  const asked: unknown[][] = []
  const canvas = { callService: async (...args: unknown[]) => (asked.push(args), ASKED), stands: () => ({ pinned: false, projectId: null, epic: null, parts: [] }) } as unknown as CanvasControls
  test('who asks is the registration’s, the press is the one that came with it; held to the capability and closed without a manifest', async () => {
    const may = (capability: string) => capability === 'services:call'
    expect(await makeAsk(PLANNER, canvas, may)('services.call', CALL, { pressed: true })).toEqual({ ok: true, data: ASKED })
    expect(await makeAsk(PLANNER, canvas, may)('services.call', CALL)).toEqual({ ok: true, data: ASKED })
    expect(asked.map((args) => [args[0], args[2]])).toEqual([
      [PLANNER, true],
      [PLANNER, false],
    ])
    for (const none of [() => false, null]) {
      const got = (await makeAsk(PLANNER, canvas, none)('services.call', CALL, { pressed: true })) as { ok: true; data: unknown }
      expect(servicesCallResult.parse(got.data)).toMatchObject({ outcome: 'declined' })
    }
    expect(await makeAsk(PLANNER, {} as CanvasControls, may)('services.call', CALL, { pressed: true })).toMatchObject({ ok: true, data: { outcome: 'unavailable' } })
    expect(asked.length).toBe(2)
  })
})
