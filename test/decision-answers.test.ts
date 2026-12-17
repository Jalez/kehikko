import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ActivityItem } from 'kehikot-module-protocol'

import { Inbox } from '../server/inbox/inbox.ts'
import { AgentMessages, type Sender } from '../server/messages/agentMessages.ts'
import { decidingDesk, decisionSaid, DECISION_WAKE_MS } from '../server/messages/decisionAnswers.ts'
import { reachWords } from '../server/messages/doorMessages.ts'
import { ORCHESTRATION_FROM } from '../server/messages/messageRoutes.ts'
import { whomFor } from '../server/messages/knockWhom.ts'
import { open } from '../server/projects/canvases.ts'
import { addProject, type Project } from '../server/projects/projects.ts'
import { answeredBySaid } from '../src/shared/conversationPrompt.ts'
import { askedOf, needsPerson, type Entry } from '../src/shared/inbox.ts'
import { OUTSIDE } from '../src/shared/outside.ts'

/**
 * #694: a message to a conversation waiting at the person's decision. A placed conversation's or an outside one's
 * message to it alone marks the decision answered in the one Inbox record (the person's line says an answer was sent
 * to it), knocks only the module that runs it (which types it in at its prompt), and the sender is told it waits at
 * the person's decision — and, once nothing was shown in `DECISION_WAKE_MS`, that it was not woken and is shown only
 * when the person opens that conversation. A module's notice, the person's own message and a message to everyone answer
 * nobody's question. Scratch database, stand-in modules, a fake clock.
 */

const ASKER = 'stand.asker'
const ROOT = 'stand.root'
const QUESTION = 'Set Request changes on !3183 now?'

let folder: string
let db: Database
let project: Project
let now: number
let inbox: Inbox
let messages: AgentMessages
let revs: number[]

const asking = (id: string, session = 'c-asker', text = QUESTION): ActivityItem =>
  ({ id, state: 'attention', label: `needs your decision: ${id}`, since: now, session, question: { text, to: { module: ASKER, session } } }) as ActivityItem

const placed: Sender = { module: ROOT, session: 'c-root', name: 'Root', epic: null, parts: [], kehikko: null }
const outside: Sender = { module: OUTSIDE.module, session: 'addr-1', name: OUTSIDE.name, epic: null, parts: [], kehikko: null }
const toAsker = { session: { module: ASKER, session: 'c-asker' } }

function desk() {
  /* The same wiring server.ts gives the messages desk. */
  const wired = decidingDesk(messages, inbox, (_project, rev) => revs.push(rev))
  return { decisions: { decision: wired.decision }, store: wired.messages }
}

const entry = (): Entry => inbox.open(project.id).find((one) => one.module === ASKER)!

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'decision-answers-')))
  db = open(join(folder, 'frame.sqlite'))
  const added = addProject(db, mkdtempSync(join(folder, 'thesis-')), 'thesis')
  if (!added.ok) throw new Error(added.why)
  project = added.project
  now = Date.parse('2026-12-10T12:00:00Z')
  inbox = new Inbox(db, () => now)
  messages = new AgentMessages(db, () => now)
  revs = []
  inbox.report(project.id, ASKER, 'Asker', [asking('decision')])
})
afterEach(() => {
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

describe('a message to a conversation waiting at the person’s decision', () => {
  test('from a placed conversation: the decision is answered by it in the Inbox, and only its module is knocked', () => {
    const { store } = desk()
    expect(needsPerson(entry())).toBe(true)
    const sent = store.send(project.id, placed, 'Yes, set Request changes.', toAsker, null)
    expect(sent.ok).toBe(true)
    const marked = entry()
    expect(marked.answered).toMatchObject({ by: 'session', space: 'a Root session', text: 'Yes, set Request changes.' })
    expect(needsPerson(marked)).toBe(false)
    expect(askedOf(marked)?.answered).toBe('An answer from a Root session was sent to it: Yes, set Request changes.')
    expect(revs).toHaveLength(1)
    /* The knock the desk makes for it (`changed(project, whomFor(to))`): the asker's session alone, which types it in. */
    expect(whomFor(toAsker)).toEqual([{ module: ASKER, session: 'c-asker' }])
  })

  test('from a conversation outside Kehikot: the same', () => {
    const { store } = desk()
    expect(store.send(project.id, outside, 'Stop at 10.', toAsker, null).ok).toBe(true)
    expect(entry().answered).toMatchObject({ by: 'session', space: 'a conversation outside Kehikot', text: 'Stop at 10.' })
    expect(needsPerson(entry())).toBe(false)
    expect(revs).toHaveLength(1)
  })

  test('marked once: a second message leaves the first answer, and a question asked again is unanswered', () => {
    const { store } = desk()
    store.send(project.id, placed, 'Yes.', toAsker, null)
    store.send(project.id, outside, 'No.', toAsker, null)
    expect(entry().answered?.text).toBe('Yes.')
    expect(revs).toHaveLength(1)
    now += 60_000
    inbox.report(project.id, ASKER, 'Asker', [asking('decision', 'c-asker', 'Then which PR first?')])
    expect(needsPerson(entry())).toBe(true)
  })

  test('a module’s notice, the host’s own word, the person’s message, a message to everyone and its own message answer nothing', () => {
    const { store } = desk()
    store.send(project.id, { ...placed, module: 'stand.queue', session: '', name: 'Queue' }, 'Run #4 passed.', toAsker, null, { notice: true })
    store.send(project.id, { ...ORCHESTRATION_FROM, session: '', epic: null, parts: [], kehikko: null }, 'Your parent says hi.', toAsker, null, { kind: 'report', notice: true })
    store.send(project.id, { ...placed, session: '', person: true }, 'I will decide myself.', toAsker, null)
    store.send(project.id, placed, 'Everyone: the build is green.', { project: true }, null)
    store.send(project.id, { ...placed, module: ASKER, session: 'c-asker' }, 'Note to self.', toAsker, null)
    expect(entry().answered).toBeUndefined()
    expect(needsPerson(entry())).toBe(true)
    expect(revs).toHaveLength(0)
  })

  test('a parent space’s own answer replaces a conversation’s (protocol 2.128.0 stays exact)', () => {
    const { store } = desk()
    store.send(project.id, placed, 'Postgres.', toAsker, null)
    const was = entry()
    expect(inbox.answerBySpace(project.id, ASKER, 'decision', was.entered, 'Postgres.', 'Auth')).not.toBeNull()
    expect(entry().answered).toMatchObject({ by: 'space', space: 'Auth' })
    /* Never the other way: a conversation's message does not replace the space's answer. */
    store.send(project.id, outside, 'SQLite.', toAsker, null)
    expect(entry().answered).toMatchObject({ by: 'space', text: 'Postgres.' })
  })

  test('the question it waits on stays what the sender is told, answered or not', () => {
    const { store, decisions } = desk()
    expect(decisions.decision(project.id, { module: ASKER, session: 'c-asker' })).toBe(QUESTION)
    store.send(project.id, placed, 'Yes.', toAsker, null)
    expect(decisions.decision(project.id, { module: ASKER, session: 'c-asker' })).toBe(QUESTION)
    expect(decisions.decision(project.id, { module: ASKER, session: 'c-other' })).toBeNull()
  })
})

describe('a message to a conversation stopped at its program’s permission prompt', () => {
  const PROMPT = 'waiting for your permission to use EnterWorktree: /w/behaviour-features'
  const prompted = () => inbox.report(project.id, ASKER, 'Asker', [asking('c-asker', 'c-asker', PROMPT)])

  test('answers nothing: the prompt still needs the person, and the sender is told only they can answer it', () => {
    prompted()
    const { store, decisions } = desk()
    expect(store.send(project.id, placed, 'Use another folder.', toAsker, null).ok).toBe(true)
    expect(entry().answered).toBeUndefined()
    expect(needsPerson(entry())).toBe(true)
    expect(revs).toHaveLength(0)
    const decides = decisions.decision(project.id, { module: ASKER, session: 'c-asker' })
    expect(decides).toBe(PROMPT)
    for (const waited of [0, DECISION_WAKE_MS * 3]) {
      const said = decisionSaid({ shown: false, decides }, waited)!
      expect(said).toContain('which no message answers. Only the person can')
      expect(said).not.toContain('so this is its answer')
    }
  })

  test('nor does a parent space’s answer', () => {
    prompted()
    expect(inbox.answerBySpace(project.id, ASKER, 'c-asker', entry().entered, 'Yes.', 'Auth')).toBeNull()
    expect(needsPerson(entry())).toBe(true)
  })

  test('a question of the agent’s own that speaks of a permission is answered as any other', () => {
    inbox.report(project.id, ASKER, 'Asker', [asking('decision', 'c-asker', 'I am waiting for your permission to merge #12: shall I?')])
    desk().store.send(project.id, placed, 'Yes.', toAsker, null)
    expect(entry().answered).toMatchObject({ by: 'session' })
  })

  test('an answer is said to be whose it is, never the person’s when another conversation sent it', () => {
    desk().store.send(project.id, placed, 'Yes.', toAsker, null)
    expect(answeredBySaid(entry().answered!)).toBe('a Root session sent it an answer; the person has not answered it')
    expect(answeredBySaid({})).toBe('the person answered it')
    expect(answeredBySaid({ by: 'space', space: 'Auth' })).toBe('Auth’s conversation answered it for the person')
  })
})

describe('what the sender is told', () => {
  const reach = (shown: boolean, at: string) => ({
    project,
    at,
    sessions: [{ module: ASKER, session: 'c-asker', shown, working: false, decides: QUESTION }],
  })

  test('at once: it waits at the person’s decision, this is its answer, its module wakes it with it', () => {
    const said = reachWords(reach(false, new Date(now).toISOString()), true, now + 5_000)
    expect(said).toContain('it waits at the person’s decision (“Set Request changes on !3183 now?”)')
    expect(said).toContain('its module wakes it with it at its prompt')
    expect(said).not.toContain('when its next turn starts')
  })

  test('not woken in time: it will not be delivered until the person opens that conversation', () => {
    const said = reachWords(reach(false, new Date(now).toISOString()), true, now + DECISION_WAKE_MS + 60_000)
    expect(said).toContain('its module has not woken it for this in 3 min')
    expect(said).toContain('it will not be delivered until the person opens that conversation')
    expect(said).toContain('the person’s Inbox says an answer was sent to it')
  })

  test('shown: shown it, whatever it waited on', () => {
    expect(reachWords(reach(true, new Date(now).toISOString()), true, now + DECISION_WAKE_MS * 10)).toContain('— shown it')
  })

  test('a recipient that waits on nothing is said as before', () => {
    expect(decisionSaid({ shown: false, decides: null }, DECISION_WAKE_MS * 10)).toBeNull()
    expect(decisionSaid({ shown: false }, 0)).toBeNull()
  })
})
