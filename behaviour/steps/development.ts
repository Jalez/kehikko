/** `features/development.feature`: running a module from my own folder. */
import { expect } from 'bun:test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import type { Development } from '../../src/shared/development.ts'
import { AgentClient } from '../harness/agentClient.ts'
import type { Kehikot } from '../harness/world.ts'

/* An official module: on the list as it is published, which this host reads (`Host.publish`). */
const PUBLISHED = { id: 'kehikot.sample', name: 'Sample', repo: 'someone/kehikko-sample', summary: 'A module published for this scenario.' }
const SAMPLE = PUBLISHED.id

const mine = (w: Kehikot) => join(w.host.root, 'work', 'kehikko-sample')
const other = (w: Kehikot) => join(w.host.root, 'work', 'something-else')

/** "Kehikko development" as Settings › Development reads it, once no move is under way. */
async function settled(w: Kehikot): Promise<Development> {
  for (let tries = 0; tries < 400; tries++) {
    const state = (await (await w.host.fetch('/host/development')).json()) as Development
    if (!state.moving) return state
    await Bun.sleep(50)
  }
  throw new Error('modules were still moving')
}

/** What Settings › Development sends. */
async function change(w: Kehikot, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  return (await w.person.post('/host/development', body)).json() as Promise<Record<string, unknown>>
}

/** Where Settings › Development says Sample runs from; with what the last move came to, should it be asked why. */
async function runsFrom(w: Kehikot): Promise<{ runs: Development['modules'][number]['runs']; said: string }> {
  const state = await settled(w)
  const sample = state.modules.find((one) => one.id === SAMPLE)
  expect(sample, 'Sample is not in Settings › Development').toBeDefined()
  return { runs: sample!.runs, said: `${state.summary} ${JSON.stringify(sample!.move)}` }
}

/** Which copy answers: each says who it is in its summary. The module list as the page shows it once it has caught up. */
async function answers(w: Kehikot, who: string): Promise<void> {
  const client = new AgentClient(w.host, `/m/${SAMPLE}/mcp`)
  await client.connect()
  expect(client.gaveUp).toBeNull()
  let row = await w.person.moduleRow(SAMPLE)
  for (let tries = 0; tries < 200 && !(row.reached && row.line.startsWith(`${who}, a stand-in`)); tries++) {
    await Bun.sleep(50)
    row = await w.person.moduleRow(SAMPLE)
  }
  expect(row.reached).toBe(true)
  expect(row.line).toStartWith(`${who}, a stand-in`)
}

export const developmentSteps = defineSteps<Kehikot>((define) => {
  define('the official module Sample, run from its release', async (w) => {
    await w.host.publish(PUBLISHED)
    w.host.addStartedModule(SAMPLE, 'Sample', 0, SAMPLE)
    w.host.released(join(w.host.root, 'installed', SAMPLE), SAMPLE, '1.0.0')
    await answers(w, 'Sample')
  })
  define('my own copy of Sample in a folder of mine', (w) => {
    w.host.startable(mine(w), SAMPLE, 'My Sample', w.host.portOf(SAMPLE))
    writeFileSync(join(mine(w), 'package.json'), JSON.stringify({ name: 'kehikko-sample', version: '0.0.0-mine' }))
  })
  define('a folder of mine that holds some other program', (w) => {
    w.host.startable(other(w), SAMPLE, 'Something else', w.host.portOf(SAMPLE))
    writeFileSync(join(other(w), 'package.json'), JSON.stringify({ name: 'something-else' }))
  })
  define('I turn on Kehikko development and pick my folder for Sample', async (w) => {
    expect(await change(w, { on: true })).toMatchObject({ on: true })
    expect(await change(w, { module: SAMPLE, folder: mine(w) })).toMatchObject({ on: true })
  })
  define('I turn on Kehikko development and pick that folder for Sample', async (w) => {
    expect(await change(w, { on: true })).toMatchObject({ on: true })
    w.kept.set('refused', await change(w, { module: SAMPLE, folder: other(w) }))
  })
  define('Sample runs from my folder, and it is my copy that answers', async (w) => {
    const { runs, said } = await runsFrom(w)
    expect(runs, said).toEqual({ from: 'folder', dir: mine(w) })
    await answers(w, 'My Sample')
  })
  define('I put Sample back on its release', async (w) => {
    expect(await change(w, { module: SAMPLE, release: true })).toMatchObject({ on: true })
  })
  define('Sample runs from its release, and it is the release that answers', async (w) => {
    const { runs, said } = await runsFrom(w)
    expect(runs.from, said).toBe('release')
    await answers(w, 'Sample')
  })
  define('I am told the folder is not Sample', (w) => {
    expect(w.kept.get('refused')).toEqual({ error: `${other(w)} is not a copy of someone/kehikko-sample, so it is not Sample.` })
  })
  define('Sample still runs from its release', async (w) => {
    expect((await runsFrom(w)).runs.from).toBe('release')
    await answers(w, 'Sample')
  })
})
