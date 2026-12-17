import { expect } from 'bun:test'

import { and, feature, given, then, when } from './dsl.ts'
import { AgentClient } from './harness/agentClient.ts'
import { kehikot, type Kehikot } from './harness/world.ts'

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

    scenario('A restart of Kehikot costs no agent conversation its tools', { covers: ['UC-AGENT-3'] }, [
      given<Kehikot>('the module Alpha, which Kehikot starts when an agent uses it and which takes its time to start', (w) => w.host.addStartedModule('kehikot.alpha', 'Alpha', 2_500)),
      and<Kehikot>('fifty agent conversations with the tools of Kehikot and of Alpha', async (w) => {
        const clients = Array.from({ length: 50 }, () => ['/mcp', '/m/kehikot.alpha/mcp'].map((door) => new AgentClient(w.host, door))).flat()
        w.kept.set('clients', clients)
        /* The first use starts Alpha; the rest find it up. */
        await clients[1]!.connect()
        await Promise.all(clients.map((one) => one.connect()))
        expect(clients.filter((one) => one.gaveUp).map((one) => one.gaveUp)).toEqual([])
        w.kept.set('tools', clients.map((one) => one.tools))
      }),
      when<Kehikot>('the app restarts, and every conversation reconnects at once', async (w) => {
        await w.host.restart()
        await Promise.all((w.kept.get('clients') as AgentClient[]).map((one) => one.connect()))
      }),
      then<Kehikot>('every conversation has the tools it had, and none waits for me to reconnect it', (w) => {
        const clients = w.kept.get('clients') as AgentClient[]
        expect(clients.filter((one) => one.gaveUp).map((one) => one.gaveUp)).toEqual([])
        expect(clients.map((one) => one.tools)).toEqual(w.kept.get('tools') as string[][])
        expect(clients[0]!.tools).toContain('send_message')
        expect(clients[1]!.tools).toEqual(['ping'])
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
