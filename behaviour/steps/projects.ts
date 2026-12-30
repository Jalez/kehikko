/** `features/projects.feature`: opening a project, switching, one whose folder has gone, and one that moved. */
import { expect } from 'bun:test'
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import { crumbsOf, returningCrumbs } from '../../src/host/placeCrumbs.ts'
import { Agent } from '../harness/screens.ts'
import type { Kehikot } from '../harness/world.ts'
import type { Define } from './places.ts'

const other = (w: Kehikot) => join(w.host.root, 'Other')

/** What a new conversation is told of its place: it is placed where the page is looking. */
async function placeOfANewConversation(w: Kehikot): Promise<string> {
  return new Agent(w.host).must('my_place')
}

export const projectsSteps = defineSteps<Kehikot>((define) => {
  define('the bar keeps Methods only while waiting for that same space and follows the refreshed path', () => {
    const pending = { ids: ['methods'], picked: [] }
    const root = crumbsOf(null, false)
    const methods = crumbsOf({ id: 'methods', path: [{ id: 'methods', name: 'Methods' }], picked: [] }, false)
    expect(returningCrumbs(root, pending, methods)).toEqual(methods)
    expect(returningCrumbs(root, pending)).toEqual(root)
    expect(returningCrumbs(root, { ids: ['results'], picked: [] }, methods)).toEqual(root)
    expect(returningCrumbs(root, null, methods)).toEqual(root)
    expect(returningCrumbs(root, { ...pending, picked: ['a', 'b'] }, methods).picked).toBe(2)
    expect(returningCrumbs(root, undefined, methods)).toEqual(root)
  })

  for (const sentence of ['I open the app on my project', 'I have opened the app on my project']) {
    define(sentence, async (w) => {
      const kehikko = await w.person.openProject(w.host.project)
      if (!w.kept.has('first kehikko')) w.kept.set('first kehikko', kehikko.id)
      w.kept.set('shown', kehikko.id)
    })
  }
  define('the project list has my project, found', async (w) => {
    const mine = (await w.person.projects()).find((one) => one.path === w.host.project)
    expect(mine, 'my project is not in the list').toBeDefined()
    expect(mine!.missing).toBe(false)
  })
  define('an agent here is told I am looking at my project, at Root', async (w) => {
    const said = await placeOfANewConversation(w)
    expect(said).toContain(`belongs to project (${w.host.project}), Root (the whole project)`)
    expect(said).toContain('The person is looking at this place now.')
  })
  define('it shows the same kehikko as before', (w) => {
    expect(w.kept.get('shown')).toBe(w.kept.get('first kehikko'))
  })

  define('I have added the folder "Other" as a project', async (w) => {
    mkdirSync(other(w))
    writeFileSync(join(other(w), 'README.md'), 'Another project of mine.\n')
    await w.person.addProject(other(w))
  })
  define('I switch to Other', (w) => w.person.openProject(other(w)))
  define('an agent here is told I am looking at Other, at Root', async (w) => {
    const said = await placeOfANewConversation(w)
    expect(said).toContain(`belongs to Other (${other(w)}), Root (the whole project)`)
    expect(said).toContain('The person is looking at this place now.')
  })

  define("Other's folder is deleted", (w) => rmSync(other(w), { recursive: true, force: true }))
  define("the project list says Other's folder is missing", async (w) => {
    /* The list as the page reads it again on the news that a folder went: the host notices on its own time. */
    let listed = (await w.person.projects()).find((one) => one.path === other(w))
    for (let tries = 0; tries < 200 && !listed?.missing; tries++) {
      await Bun.sleep(50)
      listed = (await w.person.projects()).find((one) => one.path === other(w))
    }
    expect(listed?.missing).toBe(true)
  })
  define('an agent that goes to Other is told {string}', async (w, sentence) => {
    const answer = await w.agent.call('jump', { project: 'Other' })
    expect(answer.text).toContain(String(sentence))
    expect(answer.text).toContain('Nothing moved.')
  })
  define("nothing made Other's folder again", (w) => {
    expect(existsSync(other(w))).toBe(false)
  })

  relocationSteps(define)
})

function relocationSteps(define: Define<Kehikot>) {
  /* A move as the person makes it: the folder renamed in the Finder, then "Locate…" on the project that went missing. */
  define("I move Other's folder to {string} and locate it there", async (w, name) => {
    const to = join(w.host.root, String(name))
    const project = (await w.person.projects()).find((one) => one.path === other(w))
    expect(project, 'Other is not in the list').toBeDefined()
    renameSync(other(w), to)
    const located = await w.host.fetch('/host/projects/locate', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: w.host.pageOrigin },
      body: JSON.stringify({ id: project!.id, path: to }),
    })
    expect(located.status, await located.clone().text()).toBe(200)
    expect((await w.person.projects()).find((one) => one.id === project!.id)?.path).toBe(to)
  })
  /* What a module's server asks (`GET /host/is-project`, protocol `isProjectResult`), as a program on this machine. */
  define("a module that asks whether Other's old folder is a project is told no, and that it moved to {string}", async (w, name) => {
    const said = (await (await w.host.fetch(`/host/is-project?path=${encodeURIComponent(other(w))}`)).json()) as Record<string, unknown>
    expect(said).toMatchObject({ ok: true, project: false, movedTo: join(w.host.root, String(name)) })
    expect(typeof said.id).toBe('string')
    w.kept.set('moved id', said.id)
  })
  define('a module that asks about {string} is told it is a project, with the same id', async (w, name) => {
    const said = (await (await w.host.fetch(`/host/is-project?path=${encodeURIComponent(join(w.host.root, String(name)))}`)).json()) as Record<string, unknown>
    expect(said).toMatchObject({ ok: true, project: true, id: w.kept.get('moved id') })
  })
}
