/** `features/connector.feature`: my app's errors reach the space I chose. */
import { expect } from 'bun:test'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import { CARD, ConnectedApp, SORRY, type Stack } from '../harness/connectedApp.ts'
import type { WithMyApp } from '../harness/myApp.ts'
import { atEach } from './places.ts'

/** The languages my app is written in, as the outlines say them. */
const LANGUAGES = [{ language: 'Bun' }, { language: 'Python' }]

export const connectorSteps = defineSteps<WithMyApp>((define) => {
  atEach(define, 'my app, written in <language>, is in the project', LANGUAGES, async (w, { language }) => {
    w.app = await ConnectedApp.inProject(w.host, language as Stack)
  })
  /* What the skill has an agent do, with the host's own tools and the skill's own sender. */
  define('an agent follows the connector skill, and sends its errors to the Inbox of Auth', async (w) => {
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

  define('somebody meets an error in my app', async (w) => {
    w.kept.set('told', await w.app.fails())
  })
  define('my app answers them as it did before', (w) => {
    expect(w.kept.get('told')).toEqual({ status: 500, said: SORRY })
  })
  define('the error is news in the Inbox of Auth, without what was in the address after its “?”', async (w) => {
    const item = await w.arrived('No price for /cart')
    expect(item.place?.space).toEqual(['auth'])
    expect(item.state).toBe('done')
    expect(JSON.stringify(item)).not.toContain(CARD)
  })
  define('the agent was never shown my app’s key', (w) => {
    expect(w.kept.get('answers')).not.toContain(w.app.key())
  })

  define('the agent tries it out', async (w) => {
    expect(await w.app.tries()).toBe(true)
  })
  define('the try is in the Inbox of Auth, and does not need me', async (w) => {
    const item = await w.arrived('Trying it out')
    expect(item.place?.space).toEqual(['auth'])
    expect(item.state).toBe('done')
    expect(item.priority).toBe('low')
  })

  define('my app, with a page, is in the project', async (w) => {
    w.app = await ConnectedApp.inProject(w.host, 'Bun')
  })
  define('its page meets an error, and so does a game in a frame on it', async (w) => {
    expect(await w.app.pageFails()).toBe('204 204')
  })
  define('both are in the Inbox of Auth', async (w) => {
    for (const words of ['The cart is empty', 'The game lost its map']) expect((await w.arrived(words)).place?.space).toEqual(['auth'])
  })

  define('my app is in the project', async (w) => {
    w.app = await ConnectedApp.inProject(w.host, 'Bun')
  })
  define('I close Kehikot, and somebody meets an error in my app', async (w) => {
    await w.host.quit()
    w.kept.set('told', await w.app.fails())
  })
  define('it is still running, and answers the next one', async (w) => {
    expect((await w.app.fails()).status).toBe(500)
  })
})
