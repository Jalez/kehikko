import { expect } from 'bun:test'
import { trackerRowSchema, type TrackerRow } from 'kehikot-module-protocol'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'
import { trackerDecisionRefs } from '../../server/inbox/trackerDecisions.ts'
import { Inbox } from '../../server/inbox/inbox.ts'
import { open } from '../../server/projects/canvasesSchema.ts'
import { answerInbox, type InboxDoor } from '../../src/host/inboxDoor.ts'
import { goToQuestion } from '../../src/app/goArrived.ts'
import { promptRevision } from '../../src/shared/conversationPrompt.ts'
import { shownId } from '../../src/host/inboxDecisionKeys.ts'
import { trackerTargetKind, trackerTargetRef, trackerTargetUrl, type TrackerTarget } from '../../src/shared/trackerDecision.ts'
import type { Kehikot } from '../harness/world.ts'

const module = 'example.agent'
const session = 'conversation-1'
const revision = 'a'.repeat(40)
const first: TrackerTarget = { tracker: 'github', host: 'github.com', repo: 'org/app', number: 10, condition: 'merged', revision }
const second: TrackerTarget = { tracker: 'gitlab', host: 'gitlab.com', repo: 'org/app', number: 20, condition: 'merged', revision }
const issue: TrackerTarget = { tracker: 'gitlab', host: 'gitlab.com', repo: 'org/app', number: 30, condition: 'closed' }

function reading(target: TrackerTarget, state: TrackerRow['state'], headSha?: string): TrackerRow {
  return trackerRowSchema.parse({ ...target, ref: trackerTargetRef(target), kind: trackerTargetKind(target),
    title: 'Review item', state, url: trackerTargetUrl(target), links: [], readAt: new Date().toISOString(), headSha })
}

function recordTerminalOutcomes() {
  using db = open(':memory:')
  db.exec("insert into projects (id, name, path, rank) values (1, 'Test', '/test', 0)")
  const inbox = new Inbox(db)
  const { item } = inbox.askTrackerDecision(1, { module, name: 'Agent', session, label: 'Approve changes' }, [first])
  inbox.report(1, module, 'Agent', [{
    id: 'unrelated', state: 'attention', label: 'Choose a name',
    question: { text: 'Choose a name', to: { module, session } },
  }])
  inbox.reconcileTrackerDecisions(1, [reading(first, 'closed')], () => false)
  expect(inbox.open(1).map((entry) => entry.id)).toEqual(['unrelated'])
  const closed = inbox.entry(1, module, item.id)
  expect(closed?.answered).toBeUndefined()
  expect(closed?.detail).toContain('closed without merging')

  const exact = inbox.askTrackerDecision(1, { module, name: 'Agent', session, label: 'Approve changes' }, [first, second])
  inbox.reconcileTrackerDecisions(1, [reading(first, 'merged', revision)], () => true)
  expect(inbox.entry(1, module, exact.item.id)?.closed).toBeNull()
  inbox.reconcileTrackerDecisions(1, [reading(second, 'merged', revision)], () => true)
  expect(inbox.entry(1, module, exact.item.id)).toMatchObject({
    how: 'tracker-resolved',
    question: { choices: [], trackerTargets: [{ outcome: 'merged' }, { outcome: 'merged' }] },
  })
  expect(inbox.entry(1, module, exact.item.id)?.answered).toBeUndefined()
}

export const trackerDecisionSteps = defineSteps<Kehikot>((define) => {
  define('tracker updates arrive for an Inbox question after it was shown to me', async () => {
    using db = open(':memory:')
    db.exec("insert into projects (id, name, path, rank) values (1, 'Test', '/test', 0)")
    const inbox = new Inbox(db)
    const { item } = inbox.askTrackerDecision(1, { module, name: 'Agent', session, label: 'Proceed with reviewed work' }, [first, second, issue])
    inbox.report(1, module, 'Agent', [])
    expect(inbox.open(1)).toHaveLength(1)

    const notices: string[] = []
    const notify = (entry: typeof item) => {
      expect(entry.question?.to).toEqual({ module, session })
      notices.push(entry.detail!)
      return true
    }
    const merged = reading(first, 'merged', revision)
    expect(inbox.reconcileTrackerDecisions(1, [reading({ ...first, repo: 'other/app' }, 'merged')], notify)).toBeNull()
    const wrongIdentity = [
      reading({ ...first, host: 'other.example' }, 'merged', revision),
      reading({ ...first, number: 11 }, 'merged', revision),
      reading({ ...first, condition: 'closed' }, 'closed'),
    ]
    const before = { ...merged, readAt: new Date(item.opened - 1).toISOString() }
    expect(inbox.reconcileTrackerDecisions(1, [...wrongIdentity, before], notify)).toBeNull()
    expect(inbox.reconcileTrackerDecisions(1, [reading(first, 'merged')], notify)).toBeNull()
    inbox.reconcileTrackerDecisions(1, [merged], notify)
    const partial = inbox.entry(1, module, item.id)!
    expect(partial.entered).toBeGreaterThan(item.entered)
    expect(partial.question?.text).toContain(trackerTargetRef(second))
    expect(partial.question?.text).not.toContain(trackerTargetRef(first))
    expect(partial.detail).toContain(trackerTargetUrl(first))
    expect(partial.answered).toBeUndefined()
    const oldLine = { module, id: item.id, prompt: promptRevision(item) }
    const cannotGo = () => { throw new Error('Opened a stale question') }
    expect(goToQuestion([partial], oldLine, cannotGo)).toBe(false)
    expect(goToQuestion([partial], { module, id: shownId(item) }, cannotGo)).toBe(false)
    expect(goToQuestion([partial], { module, id: shownId(partial) }, (entry) => {
      expect(entry.session).toBe(session)
      expect(inbox.went(1, [{ module, id: entry.id, entered: entry.entered }]).changed).toBe(0)
    })).toBe(true)
    const old = inbox.reply(1, item, 'Approve remaining items', () => { throw new Error('Stale answer was sent') })
    expect(old.ok).toBe(false)

    const door: Pick<InboxDoor, 'entries' | 'answer'> = {
      entries: () => inbox.open(1),
      answer: async () => { throw new Error('The previous Inbox button was accepted') },
    }
    const latePress = await answerInbox('inbox.answer', { module, id: shownId(item), choice: 'Approve remaining items' }, true, door as InboxDoor)
    expect(latePress).toMatchObject({ ok: true, data: { outcome: 'declined' } })

    const restarted = new Inbox(db)
    expect(trackerDecisionRefs(restarted.open(1))).toEqual([trackerTargetRef(second), trackerTargetRef(issue)])
    expect(restarted.reconcileTrackerDecisions(1, [merged, reading(second, 'open')], notify)).toBeNull()
    restarted.reconcileTrackerDecisions(1, [reading(second, 'merged', 'b'.repeat(40)), reading(issue, 'closed')], notify)
    expect(restarted.open(1)).toHaveLength(0)
    expect(restarted.entry(1, module, item.id)).toMatchObject({ how: 'tracker-resolved', question: { choices: [] } })
    expect(restarted.entry(1, module, item.id)?.answered).toBeUndefined()
    expect(notices).toHaveLength(2)
    expect(notices[1]).toContain('revision changed')
  })

  define('a closed unmerged change is recorded without an approval', recordTerminalOutcomes)
})
