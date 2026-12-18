/** `features/bar.feature` (the screens tier): a container's footer, filter and find, and focus mode. */
import { expect } from 'bun:test'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import type { Screens } from '../harness/page.ts'

const ALPHA = 'kehikot.alpha'
/* As a new container is placed: half the canvas wide, wide enough for the footer's words and the whole find bar. */
const PLACED = { i: ALPHA, x: 0, y: 0, w: 12, h: 20 }
const FOOTER = [
  { kind: 'text', id: 'status', text: 'Ready' },
  { kind: 'run', id: 'compact', label: 'Compact', icon: 'refresh', align: 'end' },
]
const FILTERS = [{ id: 'show', label: 'Show', options: [{ id: 'all', label: 'Everything' }, { id: 'open', label: 'Open only' }], fallback: 'all' }]

/** Alpha installed with `env`, placed on the project's kehikko, and the app opened on it with Alpha's page greeted. */
async function opened(w: Screens, env: Record<string, string>): Promise<void> {
  await w.host.addModule(ALPHA, 'Alpha', env)
  await w.person.arrange([PLACED])
  await w.openPage()
  await w.container(ALPHA).greeted()
}

export const barSteps = defineSteps<Screens>((define) => {
  define('the module Alpha, with a footer and a filter, is on my kehikko, and I have opened the app', (w) =>
    opened(w, { STANDIN_FOOTER: JSON.stringify(FOOTER), STANDIN_FILTERS: JSON.stringify(FILTERS) }),
  )
  define(`Alpha's footer says "Ready"`, (w) => w.container(ALPHA).footerSays('status', 'Ready'))
  define(`I press "Compact" in Alpha's footer`, (w) => w.container(ALPHA).pressFooter('compact'))
  define(`Alpha is told I pressed "Compact"`, async (w) => {
    expect(await w.container(ALPHA).pageSays('footerPressed', 'compact')).toBe('compact')
  })

  define(`I choose "Open only" in Alpha's filter`, (w) => w.container(ALPHA).choose('Open only'))
  define('Alpha is told to show open ones only', async (w) => {
    expect(JSON.parse(await w.container(ALPHA).pageSays('filters', '"open"'))).toEqual({ show: 'open' })
  })
  /* Kept for the space, so another kehikko there shows Alpha the same. */
  define("the kehikko keeps that choice for Alpha's container", async (w) => {
    let kept: Record<string, unknown> | null = null
    for (let tries = 0; tries < 100 && !kept; tries++) {
      kept = await w.person.containerSetUp([], ALPHA)
      if (!kept) await Bun.sleep(50)
    }
    expect(kept).toEqual({ show: 'open' })
  })

  define(`I press the find key in Alpha's container and type "row 42"`, (w) => w.container(ALPHA).find('row 42'))
  define(`I click in Alpha's page and press the find key there`, async (w) => {
    w.kept.set('heard', await w.container(ALPHA).findKeyInPage())
  })
  define('the find bar over Alpha opens, ready for what I type', (w) => w.container(ALPHA).findOpened(w.kept.get('heard')))
  define('PROBE the find key pressed by script focus', async (w) => {
    const heard = await w.pilot.order('probeKey', { module: ALPHA, selector: '#field', key: 'ControlOrMeta+f' })
    console.log(`PROBE script focus: ${JSON.stringify(heard)}`)
    const clicked = await w.container(ALPHA).findKeyInPage()
    console.log(`PROBE click: ${JSON.stringify(clicked)}`)
  })
  define('I type "row 42"', (w) => w.pilot.order('type', { text: 'row 42' }))
  define(`the find bar over Alpha says "1 of 1"`, (w) => w.container(ALPHA).findSays('1 of 1'))
  define('I close the find bar', (w) => w.container(ALPHA).closeFind())
  define('the find bar over Alpha is gone', (w) => w.container(ALPHA).findGone())

  /* Focus mode is Settings › Appearance's "show headers and footers: on hover". */
  define('focus mode is on, and the module Alpha is on my kehikko, and I have opened the app', async (w) => {
    const set = await w.person.post('/host/settings', { appearance: { rows: 'hover' } })
    expect(set.status, await set.clone().text()).toBe(200)
    await opened(w, {})
  })
  define("Alpha's header is out of the way", (w) => w.container(ALPHA).headerHidden())
  define("I point at Alpha's page", (w) => w.container(ALPHA).point())
  define("Alpha's header shows", (w) => w.container(ALPHA).headerShown())
  define('I point away from Alpha', (w) => w.container(ALPHA).pointAway())
})
