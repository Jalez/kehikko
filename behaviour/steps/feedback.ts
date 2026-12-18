/** `features/feedback.feature`: sending feedback as an issue. */
import { expect } from 'bun:test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import type { Kehikot } from '../harness/world.ts'

const ALPHA = 'kehikot.alpha'
const BETA = 'kehikot.beta'
const REPO = 'someone/kehikko-alpha'

export const feedbackSteps = defineSteps<Kehikot>((define) => {
  define('the module Alpha, run from my own checkout of its repository on GitHub', async (w) => {
    const checkout = join(w.host.root, 'kehikko-alpha')
    mkdirSync(checkout)
    const git = (...words: string[]) => Bun.$`git -C ${checkout} -c user.name=Someone -c user.email=someone@example.org ${words}`.quiet()
    await git('init', '-q', '-b', 'main')
    await git('commit', '-q', '--allow-empty', '-m', 'Alpha')
    await git('remote', 'add', 'origin', `https://github.com/${REPO}.git`)
    w.host.github()
    await w.host.addModule(ALPHA, 'Alpha', {}, { dir: checkout })
    /* The module list, as the page shows it before I open Alpha's menu. */
    expect(await w.person.modules()).toContain(ALPHA)
  })
  define('the module Beta, which runs where no repository is known', async (w) => {
    w.host.github()
    await w.host.addModule(BETA, 'Beta')
  })
  define('I send feedback on {word}: {string}, saying {string}', async (w, name, title, text) => {
    const module = name === 'Alpha' ? ALPHA : BETA
    w.kept.set('sent', await w.person.sendFeedback(module, String(title), String(text), 'kehikko', 'auth'))
  })
  define("an issue {string} is filed in Alpha's repository, with what I said", (w, title) => {
    const [issue, ...more] = w.host.filed()
    expect(more).toEqual([])
    expect(issue).toMatchObject({ repo: REPO, title: String(title), number: 1 })
    expect(issue!.body).toStartWith('After a restart the rows come back unsorted.')
    expect(w.kept.get('sent')).toMatchObject({ repo: REPO, item: { number: 1, title: String(title), status: 'open', url: `https://github.com/${REPO}/issues/1` } })
  })
  define('the issue says it was sent from Kehikot about Alpha, and where', (w) => {
    expect(w.host.filed()[0]!.body).toMatch(new RegExp(`— Sent from Kehikot · module ${ALPHA} 0\\.1\\.0 \\([0-9a-f]{7}\\) · kehikko “kehikko” · space auth$`))
  })
  define('my feedback on Alpha lists it, open', async (w) => {
    const listed = await w.person.feedbackOn(ALPHA)
    expect(listed.repo).toBe(REPO)
    expect(listed.items.map(({ title, status }) => ({ title, status }))).toEqual([{ title: 'The list forgets its order', status: 'open' }])
  })
  define('I am told Beta has no repository to send feedback to', (w) => {
    const said = w.kept.get('sent') as { error?: string }
    expect(said.error).toContain(BETA)
    expect(said.error).toMatch(/no (directory|origin|repository)/)
  })
  define('no issue is filed', (w) => {
    expect(w.host.filed()).toEqual([])
  })
})
