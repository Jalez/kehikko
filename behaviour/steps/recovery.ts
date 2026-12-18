/** `features/recovery.feature`: a module that fails recovers. */
import { expect } from 'bun:test'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import { AgentClient } from '../harness/agentClient.ts'
import type { Kehikot } from '../harness/world.ts'

const ALPHA = 'kehikot.alpha'

/** An agent's connection to Alpha's door, which has Alpha's tools once Alpha answers. */
async function alphasTools(w: Kehikot): Promise<string[]> {
  const client = new AgentClient(w.host, `/m/${ALPHA}/mcp`)
  await client.connect()
  expect(client.gaveUp).toBeNull()
  return client.tools
}

/** Alpha's row in the module list once it says Alpha answers, as the page shows it after the news that it does. */
async function answering(w: Kehikot): Promise<{ condition: string; reached: boolean }> {
  for (let tries = 0; tries < 200; tries++) {
    const row = await w.person.moduleRow(ALPHA)
    if (row.reached && row.condition === 'ready') return row
    await Bun.sleep(50)
  }
  return w.person.moduleRow(ALPHA)
}

export const recoverySteps = defineSteps<Kehikot>((define) => {
  define('the module Alpha, which Kehikot starts and an agent is using', async (w) => {
    w.host.addStartedModule(ALPHA, 'Alpha', 0)
    /* The first use starts it. */
    expect(await alphasTools(w)).toEqual(['ping'])
    expect((await answering(w)).condition).toBe('ready')
  })
  define("Alpha's server dies", (w) => w.host.crash('Alpha'))
  define('the module list says Alpha stopped without answering', async (w) => {
    /* The host hears its child end at once; the list is what the page reads next. */
    for (let tries = 0; tries < 100; tries++) {
      const row = await w.person.moduleRow(ALPHA)
      if (!row.reached) {
        expect(row.line).toContain('Alpha was started and stopped again without answering')
        return
      }
      await Bun.sleep(50)
    }
    throw new Error('the module list still says Alpha answers')
  })
  define("I restart Alpha from its container's menu", async (w) => {
    const said = await w.person.restartModule(ALPHA)
    expect(said.ok, said.why).toBe(true)
  })
  define('Alpha answers again', async (w) => {
    const row = await answering(w)
    expect(row.condition).toBe('ready')
    expect(row.reached).toBe(true)
  })
  define("an agent can use Alpha's tools again", async (w) => {
    expect(await alphasTools(w)).toEqual(['ping'])
  })
})
