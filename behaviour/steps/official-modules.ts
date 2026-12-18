/** `features/official-modules.feature`: installing a module from the official list, and proposing one for it. */
import { expect } from 'bun:test'
import { join } from 'node:path'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import { HOST_REPO } from '../../server/modules/official.ts'
import { AgentClient } from '../harness/agentClient.ts'
import type { Kehikot } from '../harness/world.ts'

const SAMPLE = { id: 'kehikot.sample', name: 'Sample', repo: 'someone/kehikko-sample', summary: 'A module published for this scenario.' }

interface Listed {
  id: string
  installed: boolean
  install?: { state: string; why?: string }
}

/** The official list as Settings › Modules reads it. */
async function officialList(w: Kehikot): Promise<Listed[]> {
  return ((await (await w.host.fetch('/host/official')).json()) as { modules: Listed[] }).modules
}

const sample = async (w: Kehikot) => (await officialList(w)).find((one) => one.id === SAMPLE.id)

export const officialModulesSteps = defineSteps<Kehikot>((define) => {
  define('the official list has the module Sample, published on GitHub', (w) => w.host.publish(SAMPLE))
  define('I open the official list', async (w) => {
    w.kept.set('offered', await sample(w))
  })
  define('Sample is offered, not installed', (w) => {
    expect(w.kept.get('offered')).toMatchObject({ id: SAMPLE.id, installed: false })
  })
  define('I install Sample, and wait for it', async (w) => {
    const begun = await w.person.post('/host/official/install', { module: SAMPLE.id })
    expect(begun.status, await begun.clone().text()).toBe(202)
    for (let tries = 0; tries < 600; tries++) {
      const listed = await sample(w)
      if (listed?.installed) return
      if (listed?.install?.state === 'failed') throw new Error(`the install failed: ${listed.install.why}`)
      await Bun.sleep(50)
    }
    throw new Error('Sample was not installed in 30 s')
  })
  define('the official list says Sample is installed', async (w) => {
    expect(await sample(w)).toMatchObject({ id: SAMPLE.id, installed: true })
    const registered = (await Bun.file(join(w.host.root, 'modules', `${SAMPLE.id}.json`)).json()) as { dir: string }
    expect(registered.dir).toBe(join(w.host.root, 'installed', SAMPLE.id))
  })
  define("an agent can use Sample's tools", async (w) => {
    const client = new AgentClient(w.host, `/m/${SAMPLE.id}/mcp`)
    await client.connect()
    expect(client.gaveUp).toBeNull()
    expect(client.tools).toEqual(['ping'])
  })

  define('I propose Alpha for the official list', async (w) => {
    const proposed = await w.person.post('/host/official/propose', { module: 'kehikot.alpha' })
    w.kept.set('proposed', { status: proposed.status, ...((await proposed.json()) as object) })
  })
  define('I propose Alpha again', async (w) => {
    const proposed = await w.person.post('/host/official/propose', { module: 'kehikot.alpha' })
    w.kept.set('again', { status: proposed.status, ...((await proposed.json()) as object) })
  })
  define("a proposal for Alpha is filed in Kehikot's own repository, naming Alpha's repository", (w) => {
    const [issue, ...more] = w.host.filed()
    expect(more).toEqual([])
    expect(issue).toMatchObject({ repo: HOST_REPO, title: 'Module proposal: Alpha (kehikot.alpha)' })
    expect(issue!.body).toContain('- **Repository:** https://github.com/someone/kehikko-alpha')
    expect(w.kept.get('proposed')).toEqual({ status: 201, url: issue!.url, number: 1, existing: false })
  })
  define('I am pointed to the proposal already open, and no second one is filed', (w) => {
    expect(w.host.filed()).toHaveLength(1)
    expect(w.kept.get('again')).toEqual({ status: 200, url: w.host.filed()[0]!.url, number: 1, existing: true })
  })
})
