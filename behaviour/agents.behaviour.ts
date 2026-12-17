import { expect } from 'bun:test'

import { and, feature, given, then, when } from './dsl.ts'
import { Agent } from './harness/screens.ts'
import { kehikot, type Kehikot } from './harness/world.ts'

const TOKEN = 'f'.repeat(32)
/** What Alpha says of its conversation's turn. */
const turn = (w: Kehikot, state: 'working' | 'done') => w.person.inbox().moduleSays('kehikot.alpha', 'Alpha', [{ id: 'turn-alpha-1', state, label: 'The parser', session: 'alpha-1' }])

feature(
  'Agents and modules',
  {
    file: import.meta.path,
    about: [
      'Every agent module reaches Kehikot through the same door, so what one agent can do, any can. A module I uninstalled is gone until I install it again.',
    ],
    world: kehikot,
  },
  ({ scenario }) => {
    scenario('A conversation outside any project can send a message once it names its place', { covers: ['UC-AGENT-2'] }, [
      given<Kehikot>('a conversation that Kehikot does not know, in no project', (w) => w.agent.connect()),
      when<Kehikot>('it sends a message to the project', async (w) => {
        w.kept.set('first', await w.agent.call('send_message', { body: 'Who owns the login page?', to: { project: true } }))
      }),
      then<Kehikot>('it is told to name its place first, and nothing is sent', (w) => {
        const first = w.kept.get('first') as { text: string; failed: boolean }
        expect(first.failed).toBe(true)
        expect(first.text).toContain('set_my_place')
      }),
      when<Kehikot>('it names the project as its place and sends the message again', async (w) => {
        await w.agent.must('set_my_place', { project: w.host.project, epic: null })
        w.kept.set('second', await w.agent.must('send_message', { body: 'Who owns the login page?', to: { project: true } }))
      }),
      then<Kehikot>('the message is sent', (w) => {
        expect(w.kept.get('second')).toContain('Sent (message #1)')
      }),
      and<Kehikot>('it can read the message back', async (w) => {
        expect(await w.agent.must('read_messages')).toContain('"Who owns the login page?"')
      }),
    ])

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

    scenario('Adopting is a skill any agent conversation can use', { covers: ['UC-AGENT-3'] }, [
      when<Kehikot>('an agent module installs Kehikot’s adopt skill', async (w) => {
        w.kept.set('skill', await w.agent.skill('kehikko-spaces'))
      }),
      then<Kehikot>('the skill says how to read what no space holds and how to place each item', (w) => {
        const skill = w.kept.get('skill') as string
        expect(skill).toContain('name: kehikko-spaces')
        expect(skill).toContain('read_unadopted')
        expect(skill).toContain('adopt_item')
      }),
      when<Kehikot>('an agent asks what is waiting to be adopted in a project that tracks nothing', async (w) => {
        w.kept.set('waiting', await w.agent.must('read_unadopted', { project: w.host.project }))
      }),
      then<Kehikot>('it is told nothing is waiting', (w) => {
        expect(w.kept.get('waiting')).toContain('is waiting to be adopted')
        expect(w.kept.get('waiting')).toContain('No tracker item')
      }),
    ])

    scenario('A module I uninstalled stays uninstalled after a restart', { covers: ['UC-MOD-5'] }, [
      given<Kehikot>('the module Alpha is installed', async (w) => {
        await w.host.addModule('kehikot.alpha', 'Alpha')
        expect(await w.person.modules()).toContain('kehikot.alpha')
      }),
      when<Kehikot>('Alpha is stopped and I uninstall it', async (w) => {
        await w.host.stopModule('kehikot.alpha')
        await w.person.uninstall('kehikot.alpha')
      }),
      and<Kehikot>('the app restarts', (w) => w.host.restart()),
      then<Kehikot>('Alpha is not in the module list', async (w) => {
        expect(await w.person.modules()).not.toContain('kehikot.alpha')
      }),
    ])
  },
)
