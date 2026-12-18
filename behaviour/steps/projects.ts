/** `features/projects.feature`: opening a project, switching, and one whose folder has gone. */
import { expect } from 'bun:test'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import { Agent } from '../harness/screens.ts'
import type { Kehikot } from '../harness/world.ts'

const other = (w: Kehikot) => join(w.host.root, 'Other')

/** What a new conversation is told of its place: it is placed where the page is looking. */
async function placeOfANewConversation(w: Kehikot): Promise<string> {
  return new Agent(w.host).must('my_place')
}

export const projectsSteps = defineSteps<Kehikot>((define) => {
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
})
