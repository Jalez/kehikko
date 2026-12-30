/** `features/recovery.feature`: a module that fails recovers. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import { checkRestartDeadline } from '../harness/restartDeadline.ts'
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
  define('I get a warning for a stalled restart and the original reason for a refusal', checkRestartDeadline)
  define('Alpha registers during a manifest request whose connection breaks', (w) => {
    w.host.addStartedModule(ALPHA, 'Alpha', 0, 'Alpha', true)
  })
  define('I open a kehikko containing Alpha', async (w) => {
    await w.person.arrange([{ i: ALPHA, x: 0, y: 0, w: 8, h: 10 }])
    await w.person.openProject(w.host.project)
    await answering(w)
  })
  define('Kehikot asks again without waiting for the retry timer', (w) => {
    const elapsed = readFileSync(join(w.host.root, 'modules', ALPHA + '.json.elapsed'), 'utf8')
    /* A retry that slept would take at least the first 300 ms interval. */
    expect(Number(elapsed)).toBeLessThan(300)
  })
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
