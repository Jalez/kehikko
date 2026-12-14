import { describe, expect, test } from 'bun:test'
import type { ServiceProvider } from 'kehikot-module-protocol'

import { deliveryKnocker } from '../server/messages/doorMessages.ts'
import { gather, messagesFor, whomFor } from '../server/messages/knockWhom.ts'

/*
 * #548: one message to one session knocked its module with `{ project }` alone, and the module asked the host about
 * every session it runs, each ask a server-pass check back at it: 19 identical answers in 4.7 s. A knock names the
 * sessions a message was for (protocol 2.162.0, `agentDeliverParams.sessions`).
 */

const A = 'stand.alpha'
const B = 'stand.beta'
const provider = (module: string, port: number): ServiceProvider => ({
  module,
  name: module,
  descriptor: { name: module, program: `${module} CLI`, deliver: `/api/deliver-${port}`, adopt: 'Type /here in it.' },
  placed: null,
})

function rig() {
  const knocked: { module: string; body: Record<string, unknown> }[] = []
  let now = 10_000
  const timers: (() => void)[] = []
  const knocker = deliveryKnocker({
    deliverers: () => [provider(A, 1), provider(B, 2)],
    issuersIn: () => [A, B],
    pathOf: () => '/p',
    originOf: async () => 'http://127.0.0.1:9',
    saysNotices: () => true,
    now: () => now,
    setTimer: (run) => timers.push(run),
    fetch: (async (url: URL, init: RequestInit) => {
      knocked.push({ module: url.pathname.endsWith('-1') ? A : B, body: JSON.parse(String(init.body)) })
      return Response.json({ outcome: 'none', delivered: 0, why: '' })
    }) as unknown as typeof fetch,
  })
  const settle = () => new Promise((done) => setTimeout(done, 5))
  return {
    knocker,
    knocked,
    settle,
    later: async (ms: number) => {
      now += ms
      for (const run of timers.splice(0)) run()
      await settle()
    },
  }
}

describe('a knock names the sessions a message was for', () => {
  test('a message to one session: its module alone, naming that session', async () => {
    const r = rig()
    r.knocker.knock(1, 'messages', whomFor({ session: { module: B, session: 'b-7' } }))
    await r.settle()
    expect(r.knocked).toEqual([{ module: B, body: { project: '/p', sessions: ['b-7'] } }])
  })

  test('messages gathered in one second: one knock per module, naming every session; one for a whole module names none', async () => {
    const r = rig()
    r.knocker.knock(1, 'messages', [{ module: B, session: 'b-1' }])
    await r.settle()
    r.knocker.knock(1, 'messages', [{ module: B, session: 'b-2' }])
    r.knocker.knock(1, 'messages', [{ module: B, session: 'b-3' }])
    r.knocker.knock(1, 'messages', [{ module: A }])
    await r.later(1000)
    expect(r.knocked.slice(1).sort((x, y) => x.module.localeCompare(y.module))).toEqual([
      { module: A, body: { project: '/p' } },
      { module: B, body: { project: '/p', sessions: ['b-2', 'b-3'] } },
    ])
  })

  test('a message to a place names nobody: every session of every module, as before', async () => {
    const r = rig()
    r.knocker.knock(1, 'messages', whomFor({ place: { epic: 'auth' } }))
    await r.settle()
    expect(r.knocked.map((one) => one.body)).toEqual([{ project: '/p' }, { project: '/p' }])
  })

  test('a knock about the notice board alone names no session to ask about', async () => {
    const r = rig()
    r.knocker.knock(1, 'notices')
    await r.settle()
    expect(r.knocked.map((one) => one.body)).toEqual([
      { project: '/p', notices: true, sessions: [] },
      { project: '/p', notices: true, sessions: [] },
    ])
  })

  test('the rule, pure: gathering, and what one module is told', () => {
    let held = gather(new Map(), [{ module: A, session: 's1' }])
    held = gather(held, [{ module: A, session: 's2' }])
    expect(messagesFor(held, A)).toEqual({ messages: true, sessions: ['s1', 's2'] })
    expect(messagesFor(held, B)).toEqual({ messages: false })
    expect(messagesFor(gather(held, [{ module: A }]), A)).toEqual({ messages: true })
    expect(gather(held, undefined)).toBeNull()
    expect(messagesFor(null, B)).toEqual({ messages: true })
  })
})
