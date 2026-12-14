import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LIMITS } from 'kehikot-module-protocol'

import { ParentStore } from '../server/agents/orchestrator/store.ts'
import { AgentMessages } from '../server/messages/agentMessages.ts'
import { messageLimitsOf, retryAfterMs, setMessageLimits, waitSaid } from '../server/messages/messageLimits.ts'
import { open } from '../server/projects/canvases.ts'
import { addProject } from '../server/projects/projects.ts'
import { OUTSIDE } from '../src/shared/outside.ts'
import { parentChange } from '../src/shared/orchestrator.ts'

/* send_message's limits, the person's per project (Jalez/kehikko#776): Off or any number, refusals not counted, and when to try again. */

const root = mkdtempSync(join(tmpdir(), 'kehikko-message-limits-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

let db: ReturnType<typeof open>
let project: number
let now: number
let store: AgentMessages
let n = 0

beforeEach(() => {
  const dir = join(root, `p${n++}`)
  mkdirSync(dir)
  db = open(':memory:')
  const added = addProject(db, dir, 'p')
  if (!added.ok) throw new Error(added.why)
  project = added.project.id
  now = 1_000_000_000
  store = new AgentMessages(db, () => now)
})

const from = (session = 'a') => ({ module: 'stand.alpha', session, name: 'Alpha', epic: null, parts: [], kehikko: null })
const send = (session = 'a') => store.send(project, from(session), 'x', { project: true }, null)

describe('the window', () => {
  test('when the next send fits, from the times in the window', () => {
    expect(retryAfterMs([], 3, 60_000, 0)).toBe(0)
    expect(retryAfterMs([0, 10_000], 3, 60_000, 20_000)).toBe(0)
    /* The oldest of the three leaves at 60 s: 40 s from now. */
    expect(retryAfterMs([0, 10_000, 15_000], 3, 60_000, 20_000)).toBe(40_000)
    /* With five kept and a limit of three, the third oldest has to leave. */
    expect(retryAfterMs([0, 5_000, 10_000, 15_000, 18_000], 3, 60_000, 20_000)).toBe(50_000)
    expect(waitSaid(22_100)).toBe('23 s')
    expect(waitSaid(240_000)).toBe('4 min')
  })
})

describe('a conversation’s sends', () => {
  test('the defaults hold until the person sets others', () => {
    expect(messageLimitsOf(db, project)).toEqual({ messagesPerMinute: LIMITS.MESSAGES_PER_MINUTE, messagesPerHour: LIMITS.MESSAGES_PER_HOUR })
    for (let i = 0; i < LIMITS.MESSAGES_PER_MINUTE; i++) expect(send().ok).toBe(true)
    expect(send().ok).toBe(false)
  })

  test('the refusal says when the next one will go through', () => {
    setMessageLimits(db, project, { messagesPerMinute: 2 })
    expect(send().ok).toBe(true)
    now += 10_000
    expect(send().ok).toBe(true)
    now += 27_000
    const refused = send()
    expect(refused).toEqual({ ok: false, why: expect.stringContaining('at most 2. Nothing was sent; try again in 23 s') })
  })

  test('a refused send does not count: the next goes through exactly when the window frees one', () => {
    setMessageLimits(db, project, { messagesPerMinute: 2 })
    send()
    send()
    for (let i = 0; i < 20; i++) {
      now += 1_000
      expect(send().ok).toBe(false)
    }
    now = 1_000_000_000 + 60_000
    expect(send().ok).toBe(true)
  })

  test('Off is no limit; any number with no fixed most', () => {
    setMessageLimits(db, project, { messagesPerMinute: null, messagesPerHour: null })
    for (let i = 0; i < 200; i++) expect(send().ok).toBe(true)
    setMessageLimits(db, project, { messagesPerMinute: 1_000, messagesPerHour: 1_000_000 })
    expect(send().ok).toBe(true)
  })

  test('the hour’s limit, and another project keeps its own', () => {
    setMessageLimits(db, project, { messagesPerMinute: null, messagesPerHour: 3 })
    for (let i = 0; i < 3; i++) expect(send().ok).toBe(true)
    expect(send()).toEqual({ ok: false, why: expect.stringContaining('in the last hour: at most 3') })
    expect(send('b').ok).toBe(true)
  })

  test('outside Kehikot: the same limits by its address, and refusals not counted', () => {
    setMessageLimits(db, project, { messagesPerMinute: 1 })
    const outside = { module: OUTSIDE.module, session: 'addr-1', name: OUTSIDE.name, epic: null, parts: [], kehikko: null }
    expect(store.send(project, outside, 'x', { project: true }, null).ok).toBe(true)
    expect(store.send(project, outside, 'x', { project: true }, null)).toEqual({ ok: false, why: expect.stringContaining('try again in 60 s') })
  })
})

describe('the person’s setting', () => {
  test('the settings route takes Off or a whole number from 1, nothing else', () => {
    expect(parentChange({ messagesPerMinute: null, messagesPerHour: 5000 })).toEqual({ ok: true, change: { messagesPerMinute: null, messagesPerHour: 5000 } })
    for (const bad of [0, -1, 1.5, '6', true]) expect(parentChange({ messagesPerMinute: bad }).ok).toBe(false)
  })

  test('kept with the run limits, read back with them, and the run limits untouched', () => {
    const store = new ParentStore(db)
    store.setSettings(project, { messagesPerMinute: 12, messagesPerHour: null })
    expect(store.settings(project)).toMatchObject({ messagesPerMinute: 12, messagesPerHour: null, atWork: 3 })
    store.setSettings(project, { atWork: 5 })
    expect(store.settings(project)).toMatchObject({ messagesPerMinute: 12, messagesPerHour: null, atWork: 5 })
  })
})
