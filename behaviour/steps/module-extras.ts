/** `features/module-extras.feature`: a module's settings, how-to, introduction and skills, and my own modules. */
import { expect } from 'bun:test'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'
import { SETTINGS_PATH } from 'kehikot-module-protocol'

import { helpFor } from '../../src/host/moduleHelp.ts'
import type { Kehikot } from '../harness/world.ts'

const ALPHA = 'kehikot.alpha'
const BETA = 'kehikot.beta'
const SKILL = 'alpha-notes'
const MINE = { id: 'kehikot.mine', name: 'Mine', repo: 'someone/kehikko-mine', summary: 'A module of my own, kept in a repository only I can read.' }

type Json = Record<string, unknown>
const json = async (response: Response): Promise<Json> => (await response.json()) as Json

/** Until a module's presence says something (`has`): the host reads a module that just came up on its next sweep. */
async function presence(w: Kehikot, id: string, has: (module: Json) => boolean): Promise<Json> {
  let last: Json | undefined
  for (let tries = 0; tries < 200; tries++) {
    const presences = (await json(await w.host.fetch('/host/modules'))).presences as { id: string; module?: Json | null }[]
    last = presences.find((one) => one.id === id)?.module ?? undefined
    if (last && has(last)) return last
    await Bun.sleep(50)
  }
  throw new Error(`${id} never said it: ${JSON.stringify(last ?? null).slice(0, 300)}`)
}

/** Alpha's settings, as Settings › Alpha reads them for my project. */
async function alphaSettings(w: Kehikot): Promise<Json> {
  const read = await json(await w.person.post('/host/module-settings', { module: ALPHA, project: (await w.person.project()).id }))
  expect(read.ok, JSON.stringify(read)).toBe(true)
  return read
}

/** The skills Alpha offers, as Settings › Alpha › Skills reads them. */
async function skills(w: Kehikot): Promise<{ writesTo: string; skills: { name: string; status: string; sha256: string | null; text: string | null }[] }> {
  await presence(w, ALPHA, (module) => Array.isArray((module.declares as Json | undefined)?.skills))
  const read = await json(await w.host.fetch(`/host/skills?module=${ALPHA}`))
  expect(read.ok, JSON.stringify(read)).toBe(true)
  return read as never
}

const alphaNotes = async (w: Kehikot) => (await skills(w)).skills.find((one) => one.name === SKILL)!

/** A module's source as it is written: a manifest read as text before anything runs, and a package that depends on the protocol. */
const MINE_FILES = {
  'manifest.ts': `import { MANIFEST_KIND, manifestSchema } from 'kehikot-module-protocol'\n\nexport const ID = '${MINE.id}'\n\nexport const manifest = manifestSchema.parse({\n  kind: MANIFEST_KIND,\n  id: ID,\n  name: '${MINE.name}',\n  summary: '${MINE.summary}',\n  tags: [],\n})\n`,
  'package.json': JSON.stringify({ name: 'kehikko-mine', version: '1.0.0', private: true, devDependencies: { 'kehikot-module-protocol': 'file:./protocol' } }),
  'protocol/package.json': JSON.stringify({ name: 'kehikot-module-protocol', version: '0.0.0' }),
}

/** My modules, as Settings › Modules reads them. */
const mine = async (w: Kehikot) => ((await json(await w.host.fetch('/host/mine'))).modules as { id: string; installed: boolean; install?: { state: string; why?: string } }[]).find((one) => one.id === MINE.id)

const settingsSteps = defineSteps<Kehikot>((define) => {
  define('the module Alpha, with a setting only I may change, is installed, and I have opened the app on my project', async (w) => {
    await w.host.addModule(ALPHA, 'Alpha', { STANDIN_SETTINGS: '1' })
    await w.person.openProject(w.host.project)
    await presence(w, ALPHA, (module) => Array.isArray((module.declares as Json | undefined)?.settings))
  })
  define('I set Alpha\'s Greeting to "Hei" in Settings', async (w) => {
    const said = await json(await w.person.post('/host/module-settings/set', { module: ALPHA, project: (await w.person.project()).id, key: 'greeting', value: 'Hei' }))
    expect(said.outcome, JSON.stringify(said)).toBe('saved')
  })
  for (const value of ['Hei', 'Hello']) {
    define(`Alpha's settings say the Greeting is "${value}"`, async (w) => {
      expect(((await alphaSettings(w)).values as Json).greeting).toBe(value)
    })
  }
  define('an agent reading Alpha\'s settings is told the Greeting is "Hei", and that only I may change it', async (w) => {
    expect(await w.agent.must('module_settings', { module: ALPHA })).toContain('Greeting [greeting, string, project]: "Hei" — only the person may change it.')
  })
  /* At the module's own door, where the tool says a change is made, claiming to be the person with a pass of its own making. */
  define('an agent asks Alpha itself to set the Greeting to "Moi", passing itself off as me', async (w) => {
    const response = await fetch(`${w.host.originOf(ALPHA)}${SETTINGS_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ project: w.host.project, key: 'greeting', value: 'Moi', by: 'person', pass: 'a'.repeat(43) }),
    })
    w.kept.set('answer', await json(response))
  })
  define('Alpha refuses it', (w) => {
    expect(w.kept.get('answer')).toMatchObject({ outcome: 'refused' })
  })
})

const aboutSteps = defineSteps<Kehikot>((define) => {
  define('the module Alpha, which says how to use it, is installed', (w) => w.host.addModule(ALPHA, 'Alpha', { STANDIN_ABOUT: '1' }))
  define('the module Beta is installed and not started, with an introduction in its copy', (w) => {
    w.host.addStartedModule(BETA, 'Beta', 0)
    const intro = { slides: [{ title: 'Meet Beta', body: 'Beta shows what is next.' }, { title: 'Start it', body: 'Put Beta on a kehikko.' }] }
    writeFileSync(join(w.host.root, 'installed', 'Beta', 'intro.json'), JSON.stringify(intro))
  })
  define('I open "How to use" for Alpha', async (w) => {
    w.kept.set('help', helpFor(await presence(w, ALPHA, (module) => helpFor(module) !== null)))
  })
  define('it says "Alpha keeps a greeting for each project."', (w) => {
    expect(w.kept.get('help')).toMatchObject({ summary: 'Alpha keeps a greeting for each project.', sections: [{ title: 'What it shows' }] })
  })
  define("I watch Beta's introduction", async (w) => {
    w.kept.set('intro', await json(await w.host.fetch(`/host/module-intro?module=${BETA}`)))
  })
  define('its first slide is "Meet Beta"', (w) => {
    expect(w.kept.get('intro')).toMatchObject({ from: 'installed', intro: { slides: [{ title: 'Meet Beta' }, { title: 'Start it' }] } })
  })
  define('Beta has still not been started', (w) => {
    expect(existsSync(join(w.host.root, 'installed', 'Beta', 'pid'))).toBe(false)
  })
})

const skillSteps = defineSteps<Kehikot>((define) => {
  define('the module Alpha, which offers the skill alpha-notes, is installed', (w) => w.host.addModule(ALPHA, 'Alpha', { STANDIN_SKILLS: '1' }))
  /* What I read is what is written: the press carries the text's hash. */
  define('I read alpha-notes and install it', async (w) => {
    const offered = await alphaNotes(w)
    expect(offered).toMatchObject({ status: 'absent' })
    expect(offered.text).toContain('Keep one note per day with Alpha.')
    const done = await w.person.post('/host/skills', { module: ALPHA, name: SKILL, press: 'install', sha256: offered.sha256 })
    expect(done.status, await done.clone().text()).toBe(200)
  })
  define("alpha-notes is in my agent's skills, as Alpha's", async (w) => {
    const { writesTo } = await skills(w)
    expect(await alphaNotes(w)).toMatchObject({ status: 'installed' })
    expect(await Bun.file(join(writesTo, SKILL, 'SKILL.md')).text()).toContain('Keep one note per day with Alpha.')
    expect(await Bun.file(join(writesTo, SKILL, '.kehikot-skill.json')).json()).toMatchObject({ module: ALPHA, name: SKILL })
  })
  define('I remove alpha-notes', async (w) => {
    const done = await w.person.post('/host/skills', { module: ALPHA, name: SKILL, press: 'remove' })
    expect(done.status, await done.clone().text()).toBe(200)
  })
  define("alpha-notes is no longer in my agent's skills", async (w) => {
    const { writesTo } = await skills(w)
    expect(await alphaNotes(w)).toMatchObject({ status: 'absent' })
    expect(existsSync(join(writesTo, SKILL))).toBe(false)
  })
})

const mineSteps = defineSteps<Kehikot>((define) => {
  define('the module Mine is in my private repository someone/kehikko-mine on GitHub', async (w) => {
    w.host.github()
    await w.host.repository(MINE, 0, MINE_FILES)
  })
  define('I check someone/kehikko-mine in My modules', async (w) => {
    const checked = await w.person.post('/host/mine/check', { repo: MINE.repo })
    w.kept.set('checked', { status: checked.status, ...(await json(checked)) })
  })
  define('I am shown Mine and its summary, from a private repository', (w) => {
    expect(w.kept.get('checked')).toMatchObject({ status: 200, ok: true, kind: 'mine', id: MINE.id, name: MINE.name, summary: MINE.summary, repo: MINE.repo, private: true })
  })
  define('I add it, and wait for its install', async (w) => {
    const added = await w.person.post('/host/mine/add', { repo: MINE.repo })
    expect(added.status, await added.clone().text()).toBe(202)
    for (let tries = 0; tries < 600; tries++) {
      const listed = await mine(w)
      if (listed?.installed) return
      if (listed?.install?.state === 'failed') throw new Error(`the install failed: ${listed.install.why}`)
      await Bun.sleep(50)
    }
    throw new Error('Mine was not installed in 30 s')
  })
  define('My modules says Mine is installed', async (w) => {
    expect(await mine(w)).toMatchObject({ id: MINE.id, name: MINE.name, repo: MINE.repo, installed: true })
    const registered = (await Bun.file(join(w.host.root, 'modules', `${MINE.id}.json`)).json()) as { dir: string }
    expect(registered.dir).toBe(join(w.host.root, 'installed', MINE.id))
  })
})

export const moduleExtrasSteps = [settingsSteps, aboutSteps, skillSteps, mineSteps].flat()
