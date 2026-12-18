/** `features/pinned.feature` (the screens tier): a space's own kehikko in its own border, and pins drawn by the space row. */
import { expect } from 'bun:test'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import { pickerRow, type KehikkoMarkSeen, type Screens } from '../harness/page.ts'

const LOGIN = ['auth', 'login']
const AUTH = ['auth']
const BILLING = ['billing']

/** The kehikko a space uses, by name, as the host's rule says. */
async function ownOf(w: Screens, path: string[]): Promise<string> {
  const name = await w.person.kehikkoOf(path)
  if (!name) throw new Error(`${path.join('/')} uses no kehikko`)
  return name
}

const seen = (w: Screens): KehikkoMarkSeen => w.kept.get('row') as KehikkoMarkSeen

export const pinnedSteps = defineSteps<Screens>((define) => {
  define("I read Login's row in the space picker", async (w) => {
    w.kept.set('row', await pickerRow(w.pilot, LOGIN))
  })
  define("I read Billing's row in the space picker", async (w) => {
    w.kept.set('row', await pickerRow(w.pilot, BILLING))
  })
  define("it names Login's own kehikko in a border of its own, not as the one on screen", async (w) => {
    expect(seen(w)).toMatchObject({ name: await ownOf(w, LOGIN), own: true, onScreen: false })
  })
  define("it names Billing's own kehikko in a border of its own, marked as the one on screen", async (w) => {
    expect(seen(w)).toMatchObject({ name: await ownOf(w, BILLING), own: true, onScreen: true })
  })

  define("I have pinned Login with its own kehikko, and Auth with Billing's kehikko", async (w) => {
    await w.person.pin(LOGIN, await ownOf(w, LOGIN))
    await w.person.pin(AUTH, await ownOf(w, BILLING))
  })
  define('I open the pinned places', (w) => w.pinned.open())
  define("the pin of Login is drawn by the space picker's row: its name, where it is, and its own kehikko in a border of its own", async (w) => {
    const project = await w.person.project()
    const row = await w.pinned.row(LOGIN)
    expect(row).toMatchObject({ space: 'Login', where: `in ${project.name} › Auth`, name: await ownOf(w, LOGIN), own: true, onScreen: false })
  })
  define("the pin of Auth names Billing's kehikko without a border, marked as the one on screen", async (w) => {
    const row = await w.pinned.row(AUTH)
    expect(row).toMatchObject({ name: await ownOf(w, BILLING), own: false, onScreen: true })
  })
  define("the pin of Login shows the same kehikko mark as Login's row in the space picker", async (w) => {
    const { name, own, onScreen } = await w.pinned.row(LOGIN)
    await w.pinned.close()
    const picker = await pickerRow(w.pilot, LOGIN)
    expect({ name, own, onScreen }).toEqual({ name: picker.name, own: picker.own, onScreen: picker.onScreen })
  })
})
