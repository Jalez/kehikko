import { expect } from 'bun:test'

import { and, feature, given, then, when } from './dsl.ts'
import { ConnectedApp, SORRY, type Stack } from './harness/connectedApp.ts'
import type { InboxItem } from './harness/screens.ts'
import { Kehikot, STARTING_TREE } from './harness/world.ts'

/** The usual world, with an app of mine in the project. */
class WithMyApp extends Kehikot {
  app!: ConnectedApp

  /** An Inbox item whose words hold these, once it is there: an app's error arrives on its own time. */
  async arrived(words: string): Promise<InboxItem> {
    const until = Date.now() + 10_000
    while (Date.now() < until) {
      const found = (await this.person.inbox().items()).find((one) => one.label.includes(words))
      if (found) return found
      await Bun.sleep(50)
    }
    throw new Error(`nothing in the Inbox says "${words}"`)
  }

  override async end(): Promise<void> {
    await this.app?.stop()
    await super.end()
  }
}

const withMyApp = (scenario: string): Promise<WithMyApp> => Kehikot.openAs(WithMyApp, scenario)

const tree = given<WithMyApp>(`the project’s spaces are ${STARTING_TREE}`, (w) => w.startingTree())
const myApp = (stack: Stack) =>
  and<WithMyApp>('my app, written in <language>, is in the project', async (w) => {
    w.app = await ConnectedApp.inProject(w.host, stack)
  })
/** What the skill has an agent do, with the host's own tools and the skill's own sender. */
const followsTheSkill = when<WithMyApp>('an agent follows the connector skill, and sends its errors to the Inbox of Auth', async (w) => {
  const { agent, host, app } = w
  await agent.must('set_my_place', { project: host.project, epic: null })
  const answers = [await agent.must('connect_app', { name: 'Shop', kinds: [{ kind: 'bug.runtime', summary: 'An error the shop met.' }], envFile: app.envFile })]
  const id = /\(([a-z0-9-]+)\)/.exec(answers[0]!)![1]!
  answers.push(await agent.must('set_connection_route', { app: id, kind: 'bug.runtime', spaces: ['auth'], to: ['inbox'] }))
  app.addSender(await agent.skill('kehikot-connector'))
  await app.start()
  answers.push(await agent.must('read_connections'))
  w.kept.set('answers', answers.join('\n'))
})

feature(
  'My app’s errors reach the space I chose',
  {
    file: import.meta.path,
    about: [
      'One conversation connects an app of mine: the connector skill adds a small sender to it, and a route in Kehikot says where each kind goes. The app never says where, and never shows its key.',
    ],
    world: withMyApp,
  },
  ({ scenario, outline }) => {
    outline('An agent connects my app, and an error it meets is in the Inbox of the space I chose', { covers: ['UC-APP-1'] }, [{ language: 'Bun' }, { language: 'Python' }], ({ language }) => [
      tree,
      myApp(language as Stack),
      followsTheSkill,
      and<WithMyApp>('somebody meets an error in my app', async (w) => {
        w.kept.set('told', await w.app.fails())
      }),
      then<WithMyApp>('my app answers them as it did before', (w) => {
        expect(w.kept.get('told')).toEqual({ status: 500, said: SORRY })
      }),
      and<WithMyApp>('the error is news in the Inbox of Auth, without what was in the address after its “?”', async (w) => {
        const item = await w.arrived('No price for /cart')
        expect(item.place?.space).toEqual(['auth'])
        expect(item.state).toBe('done')
        expect(JSON.stringify(item)).not.toContain('4111')
      }),
      and<WithMyApp>('the agent was never shown my app’s key', (w) => {
        expect(w.kept.get('answers')).not.toContain(w.app.key())
      }),
    ])

    outline('Trying the connection out is quiet, and lands where the real errors will', { covers: ['UC-APP-1'] }, [{ language: 'Bun' }, { language: 'Python' }], ({ language }) => [
      tree,
      myApp(language as Stack),
      followsTheSkill,
      and<WithMyApp>('the agent tries it out', async (w) => {
        expect(await w.app.tries()).toBe(true)
      }),
      then<WithMyApp>('the try is in the Inbox of Auth, and does not need me', async (w) => {
        const item = await w.arrived('Trying it out')
        expect(item.place?.space).toEqual(['auth'])
        expect(item.state).toBe('done')
        expect(item.priority).toBe('low')
      }),
    ])

    scenario('An error in my app’s page, and one in a frame inside it, arrive through my app’s own server', { covers: ['UC-APP-1'] }, [
      tree,
      and<WithMyApp>('my app, with a page, is in the project', async (w) => {
        w.app = await ConnectedApp.inProject(w.host, 'Bun')
      }),
      followsTheSkill,
      and<WithMyApp>('its page meets an error, and so does a game in a frame on it', async (w) => {
        expect(await w.app.pageFails()).toBe('204 204')
      }),
      then<WithMyApp>('both are in the Inbox of Auth', async (w) => {
        for (const words of ['The cart is empty', 'The game lost its map']) expect((await w.arrived(words)).place?.space).toEqual(['auth'])
      }),
    ])

    scenario('My app works as before while Kehikot is closed', { covers: ['UC-APP-1'] }, [
      tree,
      and<WithMyApp>('my app is in the project', async (w) => {
        w.app = await ConnectedApp.inProject(w.host, 'Bun')
      }),
      followsTheSkill,
      when<WithMyApp>('I close Kehikot, and somebody meets an error in my app', async (w) => {
        await w.host.quit()
        w.kept.set('told', await w.app.fails())
      }),
      then<WithMyApp>('my app answers them as it did before', (w) => {
        expect(w.kept.get('told')).toEqual({ status: 500, said: SORRY })
      }),
      and<WithMyApp>('it is still running, and answers the next one', async (w) => {
        expect((await w.app.fails()).status).toBe(500)
      }),
    ])
  },
)
