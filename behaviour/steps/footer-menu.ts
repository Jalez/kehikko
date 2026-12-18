/** `features/footer-menu.feature` (the screens tier): footer items a module marks to stand in ⋯ (protocol 2.206.0). */
import { expect } from 'bun:test'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import type { Screens } from '../harness/page.ts'

const ALPHA = 'kehikot.alpha'
const AT = `[data-rows-mode][data-module="${ALPHA}"]`
const FOOTER_ROW = `${AT} [role="toolbar"][data-footer-mode]`
const MARKED = ['by-space', 'links', 'copy']
const FOOTER = [
  { kind: 'text', id: 'count', text: '12 references' },
  { kind: 'toggle', id: 'by-space', label: 'By space', checked: false, group: 'Group', optional: true, align: 'end', menu: true },
  { kind: 'toggle', id: 'links', label: 'Titles and links', checked: true, group: 'Each line', optional: true, align: 'end', menu: true },
  { kind: 'run', id: 'copy', label: 'Copy', group: 'Copy', optional: true, align: 'end', menu: true },
  { kind: 'run', id: 'clear', label: 'Clear selection', align: 'end' },
]
/* Six of the twenty-four columns: narrow enough that the window it takes to make one 200 pixels wide is a window. */
const COLUMNS_WIDE = 6
const PLACED = { i: ALPHA, x: 0, y: 0, w: COLUMNS_WIDE, h: 20 }
const HEIGHT = 900

/** Sizes the window until Alpha's container is `px` wide: the container is a share of the canvas, so each try
 *  moves the window by what is missing over that share. Answers the width it came to. */
async function widthOf(w: Screens, px: number): Promise<number> {
  let window = 1400
  let now = 0
  for (let tries = 0; tries < 6; tries++) {
    await w.pilot.order('viewport', { width: Math.round(window), height: HEIGHT })
    await w.pilot.order('settled')
    await Bun.sleep(150)
    now = await w.pilot.order<number>('width', { selector: FOOTER_ROW })
    if (Math.abs(now - px) <= 2) break
    window += ((px - now) * 24) / COLUMNS_WIDE
  }
  return now
}

const inRow = (w: Screens, id: string) => w.pilot.order<number>('count', { selector: `${FOOTER_ROW} [data-footer-item="${id}"]` })

/** ⋯ opened, and the ids of the footer items it holds, as drawn. */
async function overflowOf(w: Screens): Promise<string[]> {
  await w.pilot.order('click', { selector: `${FOOTER_ROW} [data-footer-overflow] button` })
  await w.pilot.order('wait', { selector: '[data-menu-content] [data-item]' })
  const ids: string[] = []
  for (const id of [...MARKED, 'clear']) if ((await w.pilot.order<number>('count', { selector: `[data-menu-content] [data-item="${id}"]` })) > 0) ids.push(id)
  return ids
}

export const footerMenuSteps = defineSteps<Screens>((define) => {
  define("the module Alpha, with two ticks and a Copy marked for ⋯ in its footer, is on my kehikko", async (w) => {
    await w.host.addModule(ALPHA, 'Alpha', { STANDIN_FOOTER: JSON.stringify(FOOTER) })
    await w.person.arrange([PLACED])
    await w.openPage()
    await w.container(ALPHA).greeted()
  })
  define("Alpha's container is {int} px wide", async (w, px) => {
    const came = await widthOf(w, Number(px))
    expect(Math.abs(came - Number(px)), `the footer is ${came} px wide`).toBeLessThanOrEqual(2)
  })
  define("Alpha's footer row has neither tick nor Copy", async (w) => {
    for (const id of MARKED) expect(await inRow(w, id), `${id} in the row`).toBe(0)
  })
  define("Alpha's footer ⋯ holds both ticks and Copy", async (w) => {
    const held = await overflowOf(w)
    for (const id of MARKED) expect(held, `what ⋯ holds`).toContain(id)
    await w.pilot.order('press', { selector: '[data-menu-content]', key: 'Escape' })
  })
  define(`Alpha's footer still says "12 references"`, (w) => w.container(ALPHA).footerSays('count', '12 references'))
  define(`Alpha's footer row has "Clear selection"`, async (w) => {
    expect(await inRow(w, 'clear')).toBe(1)
  })
  define(`I press "By space" in Alpha's footer ⋯`, async (w) => {
    await overflowOf(w)
    await w.pilot.order('click', { selector: '[data-menu-content] [data-item="by-space"]' })
  })
  define(`Alpha is told I pressed "By space"`, async (w) => {
    expect(await w.container(ALPHA).pageSays('footerPressed', 'by-space')).toContain('by-space')
  })
})
