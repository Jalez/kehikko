import { describe, expect, test } from 'bun:test'
import { expandResult, foldResult, messageSendResult, METHOD_NAMES, METHODS, navigationResult, pageWindowResult, projectPickResult, servicesCallResult, settingsOpenResult, spacesLinkResult, spacesParentResult, spacesUnqueueResult, trackerRefreshResult } from 'kehikot-module-protocol'

import { answer, answerCall, type Grants } from '../server/answers/answers.ts'
import { makeAsk, type CanvasControls } from '@/host/ask.ts'
import { ANSWERED_BY_THE_SERVER, ANSWERED_BY_THE_VIEW } from '@/shared/division.ts'
import { ANSWERED_UNDECLARED, capabilityOf, hold } from '@/shared/grants.ts'
import { SPACE_EDIT_METHODS } from '@/shared/spaceEditMethods.ts'

/**
 * Every method is held to the capability the protocol files it under: a module
 * whose manifest did not ask (`declares.uses`) is not answered.
 */

const ME = 'example.module'
const known = (id: string) => id === ME
const grantsOf = (uses: string[]): Grants => ({ may: (_module, capability) => uses.includes(capability) })
const ask = (method: string, params: unknown, uses: string[]) =>
  answer(ME, method, params, { knownModule: known, grants: grantsOf(uses) })

/** Params each method accepts, so a refusal below is about the grant and nothing else. */
const PARAMS: Record<string, unknown> = {
  'epics.list': {},
  'epic.get': { epic: 'one' },
  'steps.list': { epic: 'one' },
  'steps.status': { epic: 'one' },
  'record.add': { step: { module: 'a.plans', epic: 'one', id: 'two' }, kind: 'note', text: 'A note.' },
  'record.read': { step: { module: 'a.plans', epic: 'one', id: 'two' } },
  'checkouts.list': {},
  'spaces.tree': {},
  'spaces.links': {},
  'spaces.states': {},
  'spaces.link': { act: 'add', from: ['a'], to: ['b'], kind: 'blocks' },
  'spaces.parent': { space: [], runs: true },
  'spaces.runs': {},
  'spaces.unqueue': { id: 'q1' },
  'live.get': { epic: 'one' },
  'stage.report': { ref: '#1', stage: 'working' },
  'state.set': { state: 'x' },
  'disposition.set': { ref: '#1', value: 'done' },
  'tracker.get': { project: true },
  'tracker.refresh': { project: true },
  'tracker.columns': {},
  'tracker.image': { ref: 'gh#1', url: 'https://github.com/o/r/assets/1.png' },
  'tracker.shots': { ref: 'gh#1', run: 'https://github.com/o/r/actions/runs/1/job/1' },
  'tracker.shotsOpen': { ref: 'gh#1', run: 'https://github.com/o/r/actions/runs/1/job/1', archive: '1', most: 1 },
  'tracker.shot': { ref: 'gh#1', run: 'https://github.com/o/r/actions/runs/1/job/1', archive: '1', n: 0 },
  'content.changed': {},
  'parts.set': { epic: 'one', add: { name: 'A part' } },
  'spaces.create': { space: [], name: 'A space', summary: 'What it provides' },
  'spaces.sections': { act: 'add', space: [], name: 'A section' },
  'spaces.describe': { space: ['one'], summary: 'What it provides' },
  'view.goto': { epic: 'one' },
  'view.fold': { fold: [ME] },
  'view.expand': { expand: false },
  'selection.set': { refs: [] },
  'passage.set': { passage: null },
  'location.set': { location: null },
  'address.open': { url: 'https://example.com/design' },
  'filters.set': { filters: {} },
  'showing.set': { refs: [], documents: [] },
  'projects.pick': {},
  'activity.set': { items: [] },
  'events.emit': { extension: 'kehikot.notifications@1', payload: {} },
  'traffic.read': {},
  'traffic.note': { calls: [{ at: 1, kind: 'GET', host: 'api.example.com', path: '/' }] },
  'parts.get': { epic: 'x' },
  'dispositions.get': {},
  'messages.send': { token: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', body: 'hi' },
  'messages.read': { token: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' },
  'messages.peek': { tokens: ['aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'] },
  'messages.mine': {},
  'messages.post': { body: 'hi', to: { project: true } },
  'messages.notify': { token: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', body: 'hi' },
  'messages.withdraw': { token: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', ids: [1] },
  'messages.tell': { to: { place: { epic: 'auth' } }, body: 'hi' },
  'messages.say': { body: 'hi', to: { project: true } },
  'projects.mine': {},
  'messages.notifySession': { session: 'conv-alpha-0001', body: 'hi' },
  'services.find': { service: 'work.queue' },
  'services.call': { service: 'agent.tasks', op: 'start', body: { title: 't', brief: 'b' } },
  'sessions.placeOf': { session: 'conv-alpha-0001' },
  'tasks.report': { session: 'h-1', outcome: 'failed', why: 'no' },
  'sessions.tools': { reports: [{ token: 'a'.repeat(24), at: 1, phase: 'post' }] },
  'restart.release': { token: 'abcdefghij0123456789', go: true },
  'notices.post': { text: 'server/auth is being rewritten' },
  'notices.end': { id: 1 },
  'notices.read': { token: 'a'.repeat(24) },
  'inbox.notices': {},
  'inbox.noticeAct': { do: 'end', id: 1 },
  'inbox.noticeWrite': { text: 'main is frozen' },
  'inbox.noticeReply': { id: 1, body: 'thanks' },
  'inbox.noticeUse': { module: 'a', use: true },
  'inbox.read': {},
  'inbox.log': {},
  'inbox.act': { do: 'seen', keys: [{ module: 'a', id: 'b' }] },
  'inbox.answer': { module: 'a', id: 'b', choice: 'Yes' },
  'inbox.open': { module: 'a', id: 'b' },
  'inbox.use': { module: 'a', use: false },
  'inbox.adoption': { module: 'a', id: 'b' },
  'inbox.adopt': { module: 'a', id: 'b', epic: 'auth' },
  'inbox.adoptWith': { module: 'a', id: 'b' },
  'inbox.untrack': { module: 'a', id: 'b' },
  'inbox.undo': { module: 'a', id: 'b' },
  'inbox.adoptMany': { refs: ['!1'], epic: 'auth' },
  'inbox.untrackMany': { refs: ['!1'] },
  'settings.open': { key: 'limit' },
  'page.window': { title: 'A page', html: '<p>x</p>' },
}

describe('the rule', () => {
  test('every method the protocol names has a capability, and params here to ask with', () => {
    for (const method of METHOD_NAMES) {
      expect(capabilityOf(method)).toBe(METHODS[method])
      expect(Object.hasOwn(PARAMS, method)).toBe(true)
    }
  })

  test('a name the protocol does not have is held to nothing, and neither is one off a prototype', () => {
    expect(capabilityOf('constructor')).toBeNull()
    expect(hold('constructor', () => false)).toEqual({ held: false })
  })

  test('held without the capability, answered with it', () => {
    expect(hold('state.set', () => true)).toEqual({ held: false })
    const held = hold('state.set', () => false)
    expect(held.held).toBe(true)
    if (held.held) expect(held.why).toContain('state:keep')
  })

  test('no method is answered undeclared today', () => {
    expect([...ANSWERED_UNDECLARED]).toEqual([])
  })
})

describe('the server holds every method it answers', () => {
  for (const method of ANSWERED_BY_THE_SERVER) {
    test(`${method} is not answered for a manifest that did not ask`, async () => {
      const capability = METHODS[method]
      const out = await answerCall(ME, method, PARAMS[method], {
        knownModule: known,
        keep: () => {
          throw new Error('kept state for a module that may not keep any')
        },
        root: null,
        mark: () => {
          throw new Error('marked for a module that may not mark')
        },
        trackers: null,
        report: () => {
          throw new Error('announced for a module that may not report')
        },
        divide: { may: () => false, edit: () => { throw new Error('edited') } },
        grants: grantsOf([]),
      })
      if (method === 'parts.set' || method === 'tracker.refresh') {
        /* The protocol gives these an outcome for "the host will not". */
        expect(out.ok).toBe(true)
        if (out.ok) {
          const said = out.data as { outcome: string; why: string }
          expect(said.outcome).toBe('declined')
          expect(said.why).toContain(capability)
        }
        if (out.ok && method === 'tracker.refresh') expect(trackerRefreshResult.safeParse(out.data).success).toBe(true)
        return
      }
      expect(out.ok).toBe(false)
      if (!out.ok) {
        expect(out.reason).toBe('failed')
        expect(out.error).toContain(capability)
        expect(out.error).toContain('declares.uses')
      }
    })

    test(`${method} gets past the grant for a manifest that asked`, () => {
      if (method === 'parts.set') return
      const out = ask(method, PARAMS[method], [METHODS[method]])
      if (!out.ok) expect(out.error).not.toContain('declares.uses')
    })
  }

  test('another capability is not this one', () => {
    expect(ask('state.set', { state: 'x' }, ['epics:read']).ok).toBe(false)
    expect(ask('state.set', { state: 'x' }, ['state:keep'])).toEqual({ ok: true, data: { kept: true } })
    expect(ask('epics.list', {}, ['epics:read'])).toEqual({ ok: true, data: { epics: [] } })
  })

  test('what was not asked for is refused before its params are read', () => {
    const out = ask('state.set', { state: 7 }, [])
    expect(out.ok).toBe(false)
    if (!out.ok) expect(out.error).toContain('state:keep')
  })

  test('with nobody to ask about manifests, nothing is held', () => {
    expect(answer(ME, 'state.set', { state: 'x' }, { knownModule: known })).toEqual({ ok: true, data: { kept: true } })
  })
})

describe('the canvas holds every method it answers', () => {
  const calls: string[] = []
  const canvas: CanvasControls = {
    showEpic: () => void calls.push('showEpic'),
    goto: () => ({ outcome: 'declined', epic: null, why: '' }),
    select: () => void calls.push('select'),
    point: () => void calls.push('point'),
    locate: () => (calls.push('locate'), { outcome: 'taken' as const, why: '' }),
    openAddress: () => (calls.push('openAddress'), { outcome: 'shown' as const, why: '' }),
    show: () => void calls.push('show'),
    emit: () => (calls.push('emit'), { ok: true, delivered: 0 }),
    filter: () => (calls.push('filter'), { ok: true, filters: {} }),
    pickProject: async () => (calls.push('pick'), { outcome: 'cancelled', project: null, why: '' }),
    fold: () => (calls.push('fold'), { outcome: 'unchanged', folded: [], unfolded: [], why: '' }),
    expand: () => (calls.push('expand'), { outcome: 'unchanged', why: '' }),
    openSettings: () => (calls.push('openSettings'), { outcome: 'opened', why: '' }),
    activity: () => (calls.push('activity'), { outcome: 'taken', taken: 0, why: '' }),
    inbox: async () => (calls.push('inbox'), { ok: true, data: {} }),
    callService: async () => (calls.push('callService'), { outcome: 'asked', why: '', answer: null }),
    project: () => null,
  }

  for (const method of ANSWERED_BY_THE_VIEW) {
    test(`${method} moves nothing for a manifest that did not ask`, async () => {
      calls.length = 0
      const out = await makeAsk(ME, canvas, () => false)(method, PARAMS[method])
      expect(calls).toEqual([])
      const shapes = { 'view.goto': navigationResult, 'view.fold': foldResult, 'view.expand': expandResult, 'settings.open': settingsOpenResult, 'projects.pick': projectPickResult, 'messages.say': messageSendResult, 'services.call': servicesCallResult, 'page.window': pageWindowResult, 'spaces.link': spacesLinkResult, 'spaces.parent': spacesParentResult, 'spaces.unqueue': spacesUnqueueResult }
      if (Object.hasOwn(shapes, method)) {
        expect(out.ok).toBe(true)
        if (!out.ok) return
        const read = shapes[method as keyof typeof shapes].parse(out.data)
        expect(read.outcome).toBe('declined')
        expect(read.why).toContain(METHODS[method])
        return
      }
      expect(out.ok).toBe(false)
      if (!out.ok) expect(out.error).toContain(METHODS[method])
    })

    test(`${method} reaches the canvas for a manifest that asked`, async () => {
      /* The person's message moves nothing on the canvas: it is relayed only on a fresh press (test/person-messages.test.ts). */
      if (method === 'messages.say') return
      /* The person's edit of the spaces' map is relayed to the server only on a fresh press (test/space-map.test.ts): the canvas is not asked. */
      if (SPACE_EDIT_METHODS.has(method)) return
      /* This host opens no page in a window of its own: always said so, and the canvas is not asked. */
      if (method === 'page.window') {
        const out = await makeAsk(ME, canvas, (capability) => capability === METHODS[method])(method, PARAMS[method])
        expect(out.ok && pageWindowResult.parse(out.data).outcome).toBe('unavailable')
        return
      }
      calls.length = 0
      await makeAsk(ME, canvas, (capability) => capability === METHODS[method])(method, PARAMS[method])
      expect(calls.length).toBe(1)
    })
  }

  test('with no manifest to read, nothing is held', async () => {
    calls.length = 0
    const out = await makeAsk(ME, canvas)('selection.set', { refs: [] })
    expect(out.ok).toBe(true)
    expect(calls).toEqual(['select'])
  })
})
