import { expect } from 'bun:test'

import { and, feature, given, then, when } from './dsl.ts'
import { AgentClient } from './harness/agentClient.ts'
import { kehikot, type Kehikot } from './harness/world.ts'

feature(
  'Restarting Kehikot',
  {
    file: import.meta.path,
    about: [
      'Many agent conversations may be open when Kehikot restarts, for an update or by itself. They all reconnect at once, and none of them should need me for it.',
    ],
    world: kehikot,
  },
  ({ scenario }) => {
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
  },
)
