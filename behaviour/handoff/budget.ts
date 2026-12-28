import { expect } from 'bun:test'
import { runStateOf, type StepRunState } from 'kehikot-module-protocol'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import { atWork } from '../../server/agents/atWork.ts'
import { budgetDigest, budgetLines, budgetOf } from '../../server/agents/orchestrator/budget.ts'
import { quietStalled, RUN_IN_CALL_MS } from '../../server/agents/orchestrator/quietRuns.ts'
import { root, type Fixture } from './fixture.ts'

function check(w: Fixture, state: StepRunState | undefined, working: number, starting: number, unknown: number, stalled = false) {
  const { starts, parent } = w.host
  const now = Date.now()
  const limits = { atWork: 1, startsAnHour: 10, depth: 2 }
  const budget = budgetOf(starts, { project: 1, parent: parent.id, top: [], now }, () => state, () => stalled)
  expect(budget.counted).toHaveLength(working + starting + unknown)
  const read = budgetLines(budget, limits, 'Root', now, ids => ids.join('/')).join('\n')
  expect(read).toContain(`${working} at work. ${starting} starting, ${unknown} unknown`)
  if (state === 'waits') expect(read).toContain('Waiting for the person, not counted (1)')
  const wake = budgetDigest(budget, { wake: 1, facts: [], open: { watches: 0, queued: 0 } }, limits)
  expect(wake).toContain(`At work ${working} of 1`)
  if (starting + unknown) expect(wake).toContain(`${starting} starting, ${unknown} unknown`)
}

async function probe(facts: Parameters<typeof runStateOf>[1]) {
  const answer = async () => {
    if (!facts) throw new DOMException('Timed out', 'TimeoutError')
    return Response.json({ ok: true, place: { conversation: 'reviewer', epic: 'review', parts: [], kehikko: null, facts } })
  }
  return atWork({ originOf: async () => 'http://localhost', fetch: Object.assign(answer, { preconnect: fetch.preconnect }) },
    { module: 'test.agent', token: 'review', project: 'Test' })
}

export const budgetSteps = defineSteps<Fixture>(define => {
  define('the host restarts before it hears from the reviewer', w => w.restart())
  define('the review reserves a slot without claiming work in the read and wake', async w => {
    const { runs, caller } = w.host
    expect((await runs.readOrchestration(w.here, caller)).text).toContain('0 at work. 0 starting, 1 unknown')
    check(w, undefined, 0, 0, 1)
    const { starts, parent } = w.host
    const review = starts.underParents(1, [])[0]!
    const ask = {
      project: 1, module: root.module, asker: root, agent: review.agent, folder: review.folder,
      title: 'Repair', brief: 'Apply the fix', parent: { id: parent.id, depth: 1 },
      place: { epic: 'fix', parts: [], space: ['fix'], kehikko: null },
    }
    const limits = { running: 1, hour: 10, top: [] }
    for (const status of ['unknown', 'yes'] as const) {
      expect(starts.byConversation(ask, new Map([[review.id, status]]), limits)).toMatchObject({ ok: false, limit: 'running' })
    }
  })
  define('starting, idle, finished, permission and timed out turns are distinguished', async w => {
    check(w, 'starting', 0, 1, 0)
    for (const facts of [{ running: false }, { running: true, working: false }, { working: true, waits: 'permission' }] as const) {
      expect(await probe(facts)).toBe('no')
      check(w, runStateOf('started', facts), 0, 0, 0)
    }
    for (const facts of [{ running: true }, null]) {
      expect(await probe(facts)).toBe('unknown')
      check(w, runStateOf('started', facts), 0, 0, 1)
    }
  })
  define('a long tool call counts until the quiet limit releases it', async w => {
    expect(await probe({ running: true, working: true })).toBe('yes')
    const call = { state: 'working', heard: 0, inCall: true }
    check(w, 'working', 1, 0, 0, quietStalled(call, RUN_IN_CALL_MS - 1))
    check(w, 'working', 0, 0, 0, quietStalled(call, RUN_IN_CALL_MS))
  })
})
