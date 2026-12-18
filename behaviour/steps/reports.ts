/** `features/reports.feature`: what conversations report. */
import { expect } from 'bun:test'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import { Agent } from '../harness/screens.ts'
import type { Kehikot } from '../harness/world.ts'

const TOKEN = 'f'.repeat(32)
/** What Alpha says of its conversation's turn. */
const turn = (w: Kehikot, state: 'working' | 'done') => w.person.inbox().moduleSays('kehikot.alpha', 'Alpha', [{ id: 'turn-alpha-1', state, label: 'The parser', session: 'alpha-1' }])

export const reportsSteps = defineSteps<Kehikot>((define) => {
  define('a conversation of Alpha that is at work reported "Writing the parser" to Beta', async (w) => {
    await w.host.addModule('kehikot.alpha', 'Alpha')
    await w.host.addModule('kehikot.beta', 'Beta', { STANDIN_MESSAGES: '1' })
    await w.person.modules()
    await w.host.placeConversation('kehikot.alpha', TOKEN, 'alpha-1', [])
    await turn(w, 'working')
    await new Agent(w.host, TOKEN).must('send_message', { body: 'Writing the parser', to: { module: 'kehikot.beta' }, kind: 'report' })
  })
  define('Beta reads the report, and no conversation has ended', async (w) => {
    const read = await w.person.modulesMail('kehikot.beta')
    expect(read.messages.map((one) => one.body)).toEqual(['Writing the parser'])
    expect(read.ended).toEqual([])
  })
  define('the conversation says it is done', (w) => turn(w, 'done'))
  define('Beta is told that conversation has ended', async (w) => {
    expect((await w.person.modulesMail('kehikot.beta')).ended.map(({ module, session }) => ({ module, session }))).toEqual([{ module: 'kehikot.alpha', session: 'alpha-1' }])
  })
  define('the conversation goes back to work', (w) => turn(w, 'working'))
  define('Beta is no longer told it ended', async (w) => {
    expect((await w.person.modulesMail('kehikot.beta')).ended).toEqual([])
  })

  /* A module installed a moment ago is found by the route it first calls (#1093). */
  define('Kehikot knows the module Alpha', async (w) => {
    await w.host.addModule('kehikot.alpha', 'Alpha', { STANDIN_MESSAGES: '1' })
    /* Kehikot knows Alpha by now, and so does not look for a newer module by itself (`server/modules/newcomers.ts`). */
    await w.person.modulesMail('kehikot.alpha')
  })
  define('Beta is installed', (w) => w.host.addModule('kehikot.beta', 'Beta', { STANDIN_MESSAGES: '1' }))
  define('Beta’s page reads its mail at once, and is not told Kehikot has no such module', async (w) => {
    expect((await w.person.modulesMail('kehikot.beta')).messages).toEqual([])
  })
})
