import { describe, expect, test } from 'bun:test'
import { AGENT_TASKS, type TasksReportParams } from 'kehikot-module-protocol'

import { AdoptTasks, STARTING_MOST_MS, type AdoptStart } from '../server/agents/adoptTasks.ts'
import { wakeForTask, type WakeDeps } from '../server/agents/agentWake.ts'
import { taskAfter, taskSaid } from '../src/shared/adoption.ts'

/**
 * The agent's conversation about an item being adopted, followed from the person's press: one per item,
 * `starting` until its module says what became of it, then shown or failed in words — and its module
 * brought up first when it is not running.
 */

const MODULE = 'kehikot.agent'
const tasks = { name: 'Agent', program: 'Agent CLI', start: '/api/tasks/start', view: '/app?session={session}' }
const ask = (over: Partial<AdoptStart> = {}): AdoptStart => ({
  project: 1,
  item: 'x',
  root: '/p',
  agent: { module: MODULE, name: 'Agent' },
  prompt: 'p',
  title: 'Place !7 in a space',
  place: { epic: null, parts: [], kehikko: 'k1' },
  where: 'Wide',
  ...over,
})
const report = (session: string, over: Partial<TasksReportParams> = {}): TasksReportParams => ({ session, outcome: 'started', conversation: 'c-1', why: '', ...over })

function make(answer: (n: number) => unknown, over: Partial<ConstructorParameters<typeof AdoptTasks>[0]> = {}) {
  const told: number[] = []
  let calls = 0
  const held = new AdoptTasks({
    providers: (service) => (service === AGENT_TASKS ? [{ module: MODULE, name: 'Agent', placed: null, descriptor: tasks }] : []),
    originOf: async () => 'http://127.0.0.1:4711',
    fetch: (async () => Response.json(answer((calls += 1)))) as unknown as typeof fetch,
    changed: (project) => told.push(project),
    ...over,
  })
  return { held, told, calls: () => calls }
}
const accepted = (session: string) => ({ outcome: 'started', session, pending: true })

describe('one conversation per item, followed', () => {
  test('accepted: starting until its module reports, then its page; every change told', async () => {
    const { held, told, calls } = make((n) => accepted(`h-${n}`))
    expect(await held.start(ask())).toEqual({ module: MODULE, name: 'Agent', phase: 'starting', view: null, why: '', where: 'Wide' })
    expect(told).toEqual([1])
    /* A second press is the same one. */
    expect((await held.start(ask())).phase).toBe('starting')
    expect(calls()).toBe(1)
    /* Another module's word, or another session's, is nothing to it. */
    held.reported('kehikot.other', report('h-1'))
    held.reported(MODULE, report('h-9'))
    expect(held.get(1, 'x')!.phase).toBe('starting')
    held.reported(MODULE, report('h-1'))
    /* The conversation's own id, not the handle: what every module's page knows it by. */
    expect(held.get(1, 'x')).toMatchObject({ phase: 'started', view: '/app?session=c-1' })
    expect(told).toEqual([1, 1])
    held.forget(1, 'x')
    expect(held.get(1, 'x')).toBeNull()
  })

  test('a module from before 2.99.0 answers once running: started at once', async () => {
    const { held } = make(() => ({ outcome: 'started', session: 's-1' }))
    expect(await held.start(ask())).toMatchObject({ phase: 'started', view: '/app?session=s-1' })
  })

  test('it could not start: in words, and another try starts anew', async () => {
    const { held, calls } = make((n) => accepted(`h-${n}`))
    await held.start(ask())
    held.reported(MODULE, report('h-1', { outcome: 'failed', conversation: null, why: 'Agent CLI is not signed in.' }))
    expect(held.get(1, 'x')).toMatchObject({ phase: 'failed', why: 'Agent couldn’t start “Place !7 in a space”: Agent CLI is not signed in.' })
    expect((await held.start(ask())).phase).toBe('starting')
    expect(calls()).toBe(2)
  })

  test('a report that overtakes the answer to its start is not lost', async () => {
    const { held } = make(() => accepted('h-1'), {
      fetch: (async () => {
        held.reported(MODULE, report('h-1'))
        return Response.json(accepted('h-1'))
      }) as unknown as typeof fetch,
    })
    expect(await held.start(ask())).toMatchObject({ phase: 'started', view: '/app?session=c-1' })
  })

  test('a module that never says what became of it has failed, after a while, and may be tried again', async () => {
    let now = 0
    const { held } = make(() => accepted('h-1'), { clock: () => now })
    await held.start(ask())
    now = STARTING_MOST_MS + 1
    expect(held.get(1, 'x')).toMatchObject({ phase: 'failed', why: expect.stringContaining('has not said whether it started') })
  })

  test('a start that throws is said, never swallowed', async () => {
    const { held, told } = make(() => accepted('h-1'), {
      originOf: async () => {
        throw new Error('the registry cannot be read')
      },
    })
    expect(await held.start(ask())).toMatchObject({ phase: 'failed', why: expect.stringContaining('the registry cannot be read') })
    expect(told).toEqual([1])
  })

  test('the words', () => {
    const task = { module: MODULE, name: 'Agent', phase: 'started' as const, view: null, why: '', where: 'Wide' }
    expect(taskSaid(task)).toBe('Agent started in a new conversation, kept on Wide. It proposes a space here, and nothing is adopted until you confirm it.')
    expect(taskSaid({ ...task, phase: 'starting' })).toBe('Starting Agent…')
    expect(taskSaid({ ...task, phase: 'failed', why: 'No.' })).toBe('No.')
    expect(taskAfter(task, 'Auth')).toBe('Agent proposes Auth. Press Adopt to confirm it or choose another.')
    expect(taskAfter({ ...task, phase: 'failed', why: 'No.' }, null)).toBe('No.')
    expect(taskAfter(null, null)).toBeNull()
  })
})

describe('a module that is not running is brought up for the task', () => {
  const deps = (over: Partial<WakeDeps> = {}) => {
    const begun: string[] = []
    let looks = 0
    let now = 0
    const made: WakeDeps = {
      nameOf: () => 'Agent',
      ready: () => looks >= 2,
      stoppedByPerson: () => false,
      startable: () => ({ ok: true }),
      begin: (module) => begun.push(module),
      starting: () => true,
      look: async () => void (looks += 1),
      wait: async (ms) => void (now += ms),
      clock: () => now,
      ...over,
    }
    return { made, begun }
  }

  test('started once and waited for until it answers; one that answers is left alone', async () => {
    const { made, begun } = deps()
    expect(await wakeForTask(made, MODULE)).toEqual({ ok: true })
    expect(begun).toEqual([MODULE])
    const up = deps({ ready: () => true })
    expect(await wakeForTask(up.made, MODULE)).toEqual({ ok: true })
    expect(up.begun).toEqual([])
  })

  test('one the person stopped stays stopped; one that cannot be started, or does not come up, is said', async () => {
    const stopped = deps({ stoppedByPerson: () => true })
    expect(await wakeForTask(stopped.made, MODULE)).toEqual({ ok: false, why: 'Agent is stopped. Press Start on it in the Kehikko modules menu, then try again.' })
    expect(stopped.begun).toEqual([])
    const cannot = deps({ startable: () => ({ ok: false, why: 'it has no folder set.' }) })
    expect(await wakeForTask(cannot.made, MODULE)).toEqual({ ok: false, why: 'Agent is not running, and Kehikot cannot start it: it has no folder set.' })
    const never = deps({ ready: () => false })
    expect(await wakeForTask(never.made, MODULE, 2000)).toEqual({ ok: false, why: 'Agent is not running and did not answer within 2 s of being started.' })
  })
})
