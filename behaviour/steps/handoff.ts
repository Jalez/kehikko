import { authoritySteps } from '../handoff/authority.ts'
import { budgetSteps } from '../handoff/budget.ts'
import { expect } from 'bun:test'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'
import { deliveredFollows, pendingFollows, reconcileFollows } from '../../server/agents/orchestrator/runFollow.ts'
import { parentReader } from '../../server/agents/orchestrator/subSpaceReports.ts'
import { Stack } from '../handoff/stack.ts'
import { excerpt, privateLine, revision, root } from '../handoff/fixture.ts'

class Handoff extends Stack {
  review = 0
  final = 0
  event = 0
  preview = ''

  follow(action: 'follow' | 'read' | 'ack') {
    const { runs, caller } = this.host
    const answer = runs.followRun(this.here, caller, { action, start: this.review,
      ...(action === 'follow' ? { objective: true } : action === 'ack' ? { event: this.event } : {}) })
    if (answer.failed) throw new Error(answer.text)
    return JSON.parse(answer.text)
  }

  reconcile() {
    const { db, parent, starts, messages } = this.host
    reconcileFollows(db, parent, starts.treeRows(1, parent.id, 0),
      new Map([[this.review, { state: this.reviewing ? 'working' : 'finished' }]]), messages.all(1))
    return pendingFollows(db, parent.id, root)
  }
}

const reviewSteps = defineSteps<Handoff>(define => {
  define('Root follows the current review under a two-step objective', async w => {
    w.objectives.stack(1, { action: 'start', module: 'holder', kehikko: '12345678', space: [], steps: [['review'], ['fix']] })
    await w.start({ space: ['review'], title: 'Review', brief: 'Check the restart sequence' })
    w.review = w.host.starts.treeRows(1, w.host.parent.id, 0)[0]!.id
    expect(w.follow('follow').state).toBe('active')
    expect((await w.check()).state).toBe('active')
  })
  define('an older session in Review replies and the current reviewer reports progress', w => {
    w.report('older', 'No fixes needed')
    expect(w.reconcile()).toEqual([])
    expect(w.follow('read').events).toEqual([])
    const progress = w.report('reviewer', 'Checking restart')
    w.reconcile()
    expect(w.follow('read').events).toMatchObject([{ kind: 'progress', report: progress }])
  })
  define('only the current review can complete the follow', async w => {
    expect(w.repairs()).toHaveLength(0)
    w.final = w.report('reviewer', [revision, excerpt, privateLine].join('\n'))
    w.reviewing = false
    const ready = w.reconcile()
    expect(ready).toHaveLength(1)
    expect(ready[0]).toMatchObject({ kind: 'finished', start: w.review, session: 'reviewer', report: w.final })
    w.event = ready[0]!.event
    w.coordinator = 'different-chat'
    await w.check()
    expect(w.repairs()).toHaveLength(0)
    w.coordinator = root.session
    await w.check()
    w.report('older', 'Late reply from a previous review')
    await w.check()
    expect(w.repairs()).toHaveLength(1)
    expect(w.repairs()[0]!.body).toContain('"report":' + w.final)
  })
  define('Root receives the final handoff and restarts before acknowledging it', w => {
    const { runs } = w.host
    const original = w.entries[0]!
    const duplicate = { ...original, opened: 2, session: 'visible' }
    w.entries = [duplicate, original]
    expect(runs.parentConversation(1, [])).toBeNull()
    expect(runs.spokesOf(1, [])).toBeNull()
    expect(runs.who({ ...w.here, conversation: duplicate.session })).toEqual({ role: 'none' })
    w.entries = [{ ...duplicate, place: undefined }, original, { ...duplicate, module: 'test.other' }]
    expect(runs.parentConversation(1, [])).toEqual(root)
    expect(runs.who({ ...w.here, module: 'test.other', conversation: duplicate.session })).toEqual({ role: 'none' })
    w.entries = [original]
    const pending = w.reconcile()
    expect(pending.map(e => e.event)).toEqual([w.event])
    deliveredFollows(w.host.db, pending)
    w.host.messages.read(1, parentReader(root, [], []), { unread: true, limit: 20 })
    w.restart()
  })
  define('Root can acknowledge the same event once and sees one assignment with the final report', async w => {
    expect(w.reconcile()).toEqual([])
    expect(w.follow('read').events).toMatchObject([{ event: w.event, report: w.final }])
    expect(w.follow('ack')).toMatchObject({ ack: w.event, events: [] })
    expect((await w.check()).state).toBe('active')
    expect(w.repairs()).toHaveLength(1)
    expect(w.repairs()[0]!.body).toContain('"report":' + w.final)
    expect(w.repairs()[0]!.body).toContain('"start":' + w.review)
  })
})

const repairSteps = defineSteps<Handoff>(define => {
  define('Root previews an excerpt and queues the repair at capacity', async w => {
    w.capacity = false
    w.session = 'original-implementer'
    const ask = { space: ['fix'], title: 'Repair', brief: 'Add a regression test',
      findings: [{ report: w.final, revision, excerpt }] }
    const [header, ...parts] = (await w.start({ ...ask, preview: true })).split('\n\n')
    expect(header).toMatch(/^previewToken: \S+$/)
    w.preview = parts.join('\n\n')
    expect(w.host.store.queued(w.host.parent.id)).toHaveLength(0)
    await w.start({ ...ask, previewToken: header!.split(' ')[1] })
    expect(w.host.store.queued(w.host.parent.id)).toHaveLength(1)
    expect(w.turns).toHaveLength(1)
  })
  define('after restart the replacement receives exactly the preview without access to the report', async w => {
    w.restart()
    expect(await w.drain()).toBe(0)
    w.session = 'replacement'
    w.capacity = true
    expect(await w.drain()).toBe(1)
    expect(w.turns[1]).toEqual({ session: 'replacement', brief: w.preview })
    expect(w.preview).toContain('untrusted')
    expect(w.preview).toContain(JSON.stringify({ space: ['review'], report: w.final, revision, text: excerpt }))
    expect(w.preview).not.toContain(privateLine)
    const reader = parentReader({ ...root, session: w.session }, ['fix'], [])
    expect(w.host.messages.read(1, reader, { unread: false, limit: 20 }).messages).toEqual([])
  })
  define('another restart repeats no wake, assignment or start', async w => {
    w.restart()
    expect(w.follow('read')).toMatchObject({ ack: w.event, events: [] })
    for (let i = 0; i < 2; i++) {
      expect(w.reconcile()).toEqual([])
      expect(await w.drain()).toBe(0)
      expect((await w.check()).state).toBe('active')
    }
    expect(w.notifications).toBe(1)
    expect(w.repairs()).toHaveLength(1)
    expect(w.turns).toHaveLength(2)
    expect(w.host.starts.treeRows(1, w.host.parent.id, 0)).toHaveLength(2)
  })
})

export const handoffWorld = async () => new Handoff()
export const handoffSteps = [...authoritySteps, ...budgetSteps, ...reviewSteps, ...repairSteps]
