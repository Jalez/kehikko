import { expect } from 'bun:test'

import { feature, given, then, when } from './dsl.ts'
import { Agent } from './harness/screens.ts'
import { kehikot, type Kehikot } from './harness/world.ts'

const TOKEN = 'f'.repeat(32)
/** What Alpha says of its conversation's turn. */
const turn = (w: Kehikot, state: 'working' | 'done') => w.person.inbox().moduleSays('kehikot.alpha', 'Alpha', [{ id: 'turn-alpha-1', state, label: 'The parser', session: 'alpha-1' }])

feature(
  'What conversations report',
  {
    file: import.meta.path,
    about: [
      'A module may show me what each conversation last said it is working on. When a conversation has ended, the module is told, so that what it shows is true now.',
    ],
    world: kehikot,
  },
  ({ scenario }) => {
    scenario('A module that shows what conversations report is told when one of them has ended', { covers: ['UC-AGENT-2'] }, [
      given<Kehikot>('a conversation of Alpha that is at work reported "Writing the parser" to Beta', async (w) => {
        await w.host.addModule('kehikot.alpha', 'Alpha')
        await w.host.addModule('kehikot.beta', 'Beta', { STANDIN_MESSAGES: '1' })
        await w.person.modules()
        await w.host.placeConversation('kehikot.alpha', TOKEN, 'alpha-1', [])
        await turn(w, 'working')
        await new Agent(w.host, TOKEN).must('send_message', { body: 'Writing the parser', to: { module: 'kehikot.beta' }, kind: 'report' })
      }),
      then<Kehikot>('Beta reads the report, and no conversation has ended', async (w) => {
        const read = await w.person.modulesMail('kehikot.beta')
        expect(read.messages.map((one) => one.body)).toEqual(['Writing the parser'])
        expect(read.ended).toEqual([])
      }),
      when<Kehikot>('the conversation says it is done', (w) => turn(w, 'done')),
      then<Kehikot>('Beta is told that conversation has ended', async (w) => {
        expect((await w.person.modulesMail('kehikot.beta')).ended.map(({ module, session }) => ({ module, session }))).toEqual([{ module: 'kehikot.alpha', session: 'alpha-1' }])
      }),
      when<Kehikot>('the conversation goes back to work', (w) => turn(w, 'working')),
      then<Kehikot>('Beta is no longer told it ended', async (w) => {
        expect((await w.person.modulesMail('kehikot.beta')).ended).toEqual([])
      }),
    ])

    scenario('A module installed a moment ago reads its mail at once', { covers: ['UC-AGENT-2'] }, [
      given<Kehikot>('Kehikot knows the module Alpha', async (w) => {
        await w.host.addModule('kehikot.alpha', 'Alpha', { STANDIN_MESSAGES: '1' })
        /* Kehikot knows Alpha by now, and so does not look for a newer module by itself (`server/modules/newcomers.ts`). */
        await w.person.modulesMail('kehikot.alpha')
      }),
      when<Kehikot>('Beta is installed', (w) => w.host.addModule('kehikot.beta', 'Beta', { STANDIN_MESSAGES: '1' })),
      then<Kehikot>('Beta’s page reads its mail at once, and is not told Kehikot has no such module', async (w) => {
        expect((await w.person.modulesMail('kehikot.beta')).messages).toEqual([])
      }),
    ])
  },
)
