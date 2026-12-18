/**
 * `features/notices.feature`: a conversation is not told again what it already read. A queue tells the conversation
 * that asked how its run came out, and takes that back once the conversation has read the result itself
 * (Jalez/kehikko#1066). Alpha stands for the module that runs the conversations, Beta for the queue.
 */
import { expect } from 'bun:test'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import { Agent } from '../harness/screens.ts'
import type { Kehikot } from '../harness/world.ts'

const FIRST = `first-token-${'x'.repeat(24)}`
const SECOND = `second-token-${'y'.repeat(24)}`

const told = async (w: Kehikot, token: string, body: string, key?: string): Promise<number> => (await w.host.moduleAsks<{ id: number }>('kehikot.beta', 'messages.notify', { token, body, kind: 'report', ...(key ? { key } : {}) })).id
const takenBack = async (w: Kehikot, token: string, id: number): Promise<number[]> => (await w.host.moduleAsks<{ withdrawn: number[] }>('kehikot.beta', 'messages.withdraw', { token, ids: [id] })).withdrawn
/** What the conversation is handed now: its unread messages, which it is handed once. */
const handed = (w: Kehikot, token: string): Promise<string> => new Agent(w.host, token).must('read_messages', { unread: true })

export const noticesSteps = defineSteps<Kehikot>((define) => {
  define('two conversations at work, and the queue module Beta', async (w) => {
    await w.host.addModule('kehikot.alpha', 'Alpha')
    await w.host.addModule('kehikot.beta', 'Beta', { STANDIN_NOTICES: '1' })
    await w.person.modules()
    await w.host.placeConversation('kehikot.alpha', FIRST, 'alpha-1', [])
    await w.host.placeConversation('kehikot.alpha', SECOND, 'alpha-2', [])
  })

  define('Beta tells each of them that its run failed', async (w) => {
    w.kept.set('first', await told(w, FIRST, 'Run unit failed (exit 1).'))
    w.kept.set('second', await told(w, SECOND, 'Run types failed (exit 2).'))
  })
  define('the first conversation reads its result at Beta, which takes its message back', async (w) => {
    expect(await takenBack(w, FIRST, w.kept.get('first') as number)).toEqual([w.kept.get('first') as number])
  })
  define('the first conversation has nothing unread', async (w) => {
    expect(await handed(w, FIRST)).not.toContain('Run unit')
  })
  define('the second conversation is still told of its own run', async (w) => {
    expect(await handed(w, SECOND)).toContain('Run types failed (exit 2).')
  })

  define('the first conversation was told of its run, and the second was not yet', async (w) => {
    w.kept.set('first', await told(w, FIRST, 'Run unit failed (exit 1).'))
    expect(await handed(w, FIRST)).toContain('Run unit failed')
    w.kept.set('second', await told(w, SECOND, 'Run types failed (exit 2).'))
  })
  define('Beta asks to take both back from the first conversation', async (w) => {
    w.kept.set('taken', [...(await takenBack(w, FIRST, w.kept.get('first') as number)), ...(await takenBack(w, FIRST, w.kept.get('second') as number))])
  })
  define('nothing is taken back', (w) => {
    expect(w.kept.get('taken')).toEqual([])
  })
  define('the second conversation is told of its run', async (w) => {
    expect(await handed(w, SECOND)).toContain('Run types failed')
  })

  define('Beta told the first conversation of two runs, the second of them twice because it got no answer', async (w) => {
    w.kept.set('read', await told(w, FIRST, 'Run unit passed.', 'unit-run-key'))
    const once = await told(w, FIRST, 'Run types failed (exit 2).', 'types-run-key')
    expect(await told(w, FIRST, 'Run types failed (exit 2).', 'types-run-key')).toBe(once)
  })
  define('Beta takes back the first, and asks again because that answer was lost too', async (w) => {
    const id = w.kept.get('read') as number
    expect(await takenBack(w, FIRST, id)).toEqual([id])
    expect(await takenBack(w, FIRST, id)).toEqual([id])
  })
  define('the conversation is told of the other run, once', async (w) => {
    const said = await handed(w, FIRST)
    expect(said).not.toContain('Run unit')
    expect(said.split('Run types failed').length - 1).toBe(1)
    expect(await handed(w, FIRST)).not.toContain('Run types')
  })
})
