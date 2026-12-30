import { directRoutes, forwardedReply } from './directDelivery.ts'
import { expect } from 'bun:test'
import { questionWake, wakeNames } from '../../server/messages/questionWake.ts'

const target = { module: 'test.agent', session: 'parent' }

function fixture() {
  const timers: { run: () => void; ms: number }[] = []
  const wakes: unknown[] = []
  const row = { project: 4, id: 8, at: 1000 }
  let eligible = true
  let reserved = false
  const check = questionWake({
    pending: project => project === undefined || project === 4 ? [row] : [],
    recover(project, id) {
      expect([project, id]).toEqual([4, 8])
      if (reserved || !eligible) return
      reserved = true
      return target
    },
  }, (...args) => wakes.push(args), () => 11000, (run, ms) => timers.push({ run, ms }))
  return { check, timers, wakes, allow: (value: boolean) => { eligible = value } }
}

export function questionWakeSteps(define: (pattern: string, run: () => void | Promise<void>) => void) {
  define('direct notes, reports and questions wait through work and a decision and can be claimed once', directRoutes)
  define('a forwarded reply recovers only its sender after provider downtime', forwardedReply)
  define('startup preserves remaining grace and repeated turns cannot replay a wake', preserveDeadline)
  define('rechecks at expiry and can reconsider a stalled recipient on a later turn', reconsiderStalled)
  define('aliases cannot widen a wake to a module or overflow the session limit', limitAliases)
  define('overdue wake posts only the original session and its token alias to its provider', targetProvider)
}

function preserveDeadline() {
  const { check, timers, wakes } = fixture()
  check()
  check(4)
  expect(timers.map(t => t.ms)).toEqual([50000])
  expect(wakes).toEqual([])
  timers[0]!.run()
  check(4)
  timers[1]!.run()
  expect(wakes).toEqual([[4, target]])
}

function reconsiderStalled() {
  const { check, timers, wakes, allow } = fixture()
  check(5)
  expect(timers).toHaveLength(0)
  check(4)
  allow(false)
  timers[0]!.run()
  expect(wakes).toEqual([])
  allow(true)
  check(4)
  timers[1]!.run()
  expect(wakes).toEqual([[4, target]])
}

function limitAliases() {
  const alias = { ...target, session: 't-0123456789abcdef' }
  const names = wakeNames(target, [{ module: 'other', session: 't-1111111111111111' }, { ...target, session: 'private' }, alias, { ...alias, session: 't-2222222222222222' }], 2)
  expect(names).toEqual(new Map([[target.module, new Set(['parent', 't-0123456789abcdef'])]]))
}

async function targetProvider() {
  const { deliveryKnocker } = await import('../../server/messages/doorMessages.ts')
  const posts: unknown[] = []
  const timers: (() => void)[] = []
  const knocker = deliveryKnocker({
    ledger: {
      pending: () => [{ project: 4, id: 8, at: 1000 }],
      recover: () => target,
    },
    now: () => 90000,
    setTimer: (run, ms) => {
      expect(ms).toBe(0)
      timers.push(run)
    },
    pathOf: () => '/fixture',
    aliases: () => [{ ...target, session: 't-0123456789abcdef' }],
    issuersIn: () => ['other', target.module],
    deliverers: () => ['other', target.module, target.module].map(module => ({
      module, name: 'Alpha', placed: true,
      descriptor: { name: 'Alpha', program: 'Test', deliver: '/api/deliver', adopt: 'Use the token' },
    })),
    originOf: async module => 'http://' + module + '.invalid',
    fetch: (async (url: unknown, init: RequestInit): Promise<Response> => {
      posts.push([String(url), JSON.parse(String(init.body))])
      throw Error('uncertain response')
    }) as typeof fetch,
  })
  knocker.checkQuestions!()
  timers[0]!()
  await Bun.sleep(0)
  expect(posts).toEqual([['http://test.agent.invalid/api/deliver', { project: '/fixture', sessions: ['parent', 't-0123456789abcdef'] }]])
  expect(timers).toHaveLength(1)
}
