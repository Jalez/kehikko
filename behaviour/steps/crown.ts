/** `features/crown.feature`: the primary agent wears a crown (the screens tier: the page in a real browser, on bee and in CI only). */
import { expect } from 'bun:test'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import type { Screens } from '../harness/page.ts'
import { atEach, type Define } from './places.ts'

const ALPHA = 'kehikot.alpha'
const BETA = 'kehikot.beta'
const NOTES = 'kehikot.notes'

/**
 * How wide a container is drawn, in the grid's 24 columns, at the page's 1400 px: about 380 px (the header has its
 * words), about 280 (its menus are icons), about 170 (one "⋯").
 */
const WORDS = 7
const ICONS = 5
const MERGED = 3

interface Shape {
  w: number
  collapsed?: boolean
  tiled?: boolean
}

/** The forms of Alpha's container the outline names, and what each draws. */
const FORMS: { form: string; shape: Shape; key: string }[] = [
  { form: 'its header has its words, about 380 px', shape: { w: WORDS }, key: '380' },
  { form: 'its menus are icons, about 280 px', shape: { w: ICONS }, key: '280' },
  { form: 'its menus are one “⋯”, under 220 px', shape: { w: MERGED }, key: '170' },
  { form: 'it is folded to its header', shape: { w: WORDS, collapsed: true }, key: 'folded' },
  { form: 'it is a tile', shape: { w: WORDS, tiled: true }, key: 'tile' },
]

/** The project's kehikko the page shows. */
async function shownKehikko(w: Screens): Promise<{ id: number }> {
  const project = await w.person.project()
  const kehikko = (await w.person.kehikot()).find((one) => one.project === project.id)
  if (!kehikko) throw new Error('the project has no kehikko')
  return kehikko
}

/** The modules on that kehikko, side by side, in these shapes: written as the page writes an arrangement. */
async function arrange(w: Screens, shapes: Record<string, Shape>): Promise<void> {
  const kehikko = await shownKehikko(w)
  let x = 0
  const placements = Object.entries(shapes).map(([i, shape]) => {
    const one = { i, x, y: 0, w: shape.w, h: 20, ...(shape.collapsed ? { collapsed: true } : {}), ...(shape.tiled ? { tiled: true } : {}) }
    x += shape.w
    return one
  })
  const done = await w.host.fetch(`/host/canvases/${kehikko.id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', origin: w.host.pageOrigin },
    body: JSON.stringify({ placements }),
  })
  if (!done.ok) throw new Error(`the kehikko could not be arranged: ${done.status}`)
}

/** Alpha and Beta say they run agent sessions (`STANDIN_AGENT`); Notes does not. */
async function addModules(w: Screens, notes: boolean): Promise<void> {
  await w.host.addModule(ALPHA, 'Alpha', { STANDIN_AGENT: '1' })
  await w.host.addModule(BETA, 'Beta', { STANDIN_AGENT: '1' })
  if (notes) await w.host.addModule(NOTES, 'Notes')
}

export const crownSteps = defineSteps<Screens>((define) => {
  define('the agent modules Alpha and Beta, and Notes, which is no agent, are on the kehikko I look at', async (w) => {
    await addModules(w, true)
    await arrange(w, { [ALPHA]: { w: WORDS }, [BETA]: { w: WORDS }, [NOTES]: { w: WORDS } })
  })
  atEach(define, 'the agent modules Alpha and Beta are on the kehikko I look at, Alpha drawn so that <form>', FORMS, async (w, { shape }) => {
    await addModules(w, false)
    await arrange(w, { [ALPHA]: shape, [BETA]: { w: WORDS } })
  })

  /* As Space settings writes it, once the host counts both agents on the kehikko (it looks at modules as they come). */
  define('Alpha is this space’s primary agent', async (w) => {
    const kehikko = await shownKehikko(w)
    const until = Date.now() + 30_000
    for (;;) {
      const said = (await (await w.host.fetch(`/host/kehikko-settings?kehikko=${kehikko.id}`)).json()) as { agents: { id: string }[] }
      if (said.agents.length === 2) break
      if (Date.now() > until) throw new Error(`the host counts ${said.agents.length} agents on the kehikko, not 2`)
      await Bun.sleep(200)
    }
    const done = await w.host.fetch('/host/kehikko-settings', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: w.host.pageOrigin },
      body: JSON.stringify({ kehikko: kehikko.id, space: '', primary: ALPHA }),
    })
    if (!done.ok) throw new Error(`Alpha could not be made primary: ${done.status}`)
  })

  define('Beta is secondary and only Notes remains on the kehikko', async (w) => {
    const { id } = await shownKehikko(w)
    const done = await w.host.fetch('/host/kehikko-settings', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: w.host.pageOrigin },
      body: JSON.stringify({ kehikko: id, space: '', secondary: BETA }),
    })
    expect(done.ok).toBe(true)
    await arrange(w, { [NOTES]: { w: WORDS } })
  })
  define('I press Add module in the warning naming Alpha and Beta', (w) => w.crowns.openMissingAgents())
  define('I can add Alpha from its open row and the warning disappears', (w) => w.crowns.restoreAgent(ALPHA))

  define('the page opens', (w) => w.openPage())

  define('Alpha’s header wears a crown beside its name that says “Primary agent of this space”', (w) => w.crowns.onName(ALPHA))
  define('Beta’s and Notes’s headers wear none', async (w) => {
    await w.crowns.none(BETA)
    await w.crowns.none(NOTES)
    expect(await w.crowns.worn()).toBe(1)
  })
  define('Alpha’s Container menu says it is the current primary agent', (w) => w.crowns.menuSaysCurrent(ALPHA))

  define('I press “Make primary agent” in Beta’s Container menu', async (w) => {
    await w.crowns.onName(ALPHA)
    /* A reload would lose this mark: the crown has to move on the page as it is. */
    await w.pilot.order('markPage')
    await w.crowns.makePrimary(BETA)
  })
  define('Beta wears the crown, and Alpha no longer does, with nothing reloaded', async (w) => {
    await w.crowns.onName(BETA)
    await w.crowns.none(ALPHA)
    expect(await w.crowns.worn()).toBe(1)
    expect(await w.pilot.order<boolean>('pageMarked')).toBe(true)
  })
  define('I press Beta’s crown and pick Alpha', (w) => w.crowns.switchFromCrown(BETA, ALPHA))
  define('the crown is back on Alpha', async (w) => {
    await w.crowns.onName(ALPHA)
    await w.crowns.none(BETA)
  })

  define('Alpha’s icon wears a small crown that says “Primary agent of this space”', (w) => w.crowns.onIcon(ALPHA))
  define('Beta wears none', (w) => w.crowns.none(BETA))

  secondarySteps(define)
  spaceSettingsSteps(define)
  visualSteps(define)
})

function visualSteps(define: Define<Screens>) {
  /* The visual record: Alpha in every form, light and dark, a picture each (`SHOTS`). */
  define('Alpha wears the crown at about 380, 280 and 170 pixels, folded and as a tile, in light and in dark', async (w) => {
    for (const scheme of ['light', 'dark'] as const) {
      /* As Settings › Appearance writes it: the page draws the theme it is told (dark unless chosen). */
      const set = await w.host.fetch('/host/settings', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: w.host.pageOrigin },
        body: JSON.stringify({ appearance: { theme: scheme } }),
      })
      if (!set.ok) throw new Error(`the theme could not be set to ${scheme}: ${set.status}`)
      for (const { shape, key } of FORMS) {
        await arrange(w, { [ALPHA]: shape, [BETA]: { w: WORDS } })
        /* Opened again on each arrangement: what is shown is the arrangement as the page first draws it. */
        await w.openPage()
        if (key === '380') await w.crowns.onName(ALPHA)
        else await w.crowns.onIcon(ALPHA)
        await w.crowns.shot(ALPHA, `${key}-${scheme}`)
      }
    }
  })
}

function secondarySteps(define: Define<Screens>) {
  define('I make Beta secondary in its Container menu', async (w) => {
    await w.crowns.onName(ALPHA)
    await w.crowns.secondary(BETA, 'make')
  })
  define('Beta wears a silver crown and Alpha keeps its gold crown', async (w) => {
    await w.crowns.silver(BETA, 'header')
    await w.crowns.silver(NOTES, 'none')
    await w.crowns.onName(ALPHA)
    await w.crowns.none(BETA)
  })
  define('I reopen the page with Beta as a tile', async (w) => {
    await arrange(w, { [ALPHA]: { w: WORDS }, [BETA]: { w: 1, tiled: true }, [NOTES]: { w: WORDS } })
    await w.openPage()
  })
  define('Beta’s centered icon wears one silver crown', (w) => w.crowns.silver(BETA, 'tile'))
  define('I clear the secondary agent from Beta’s Container menu', (w) => w.crowns.secondary(BETA, 'clear'))
  define('Beta loses its silver crown and Alpha stays primary', async (w) => {
    await w.crowns.silver(BETA, 'none')
    await w.crowns.onName(ALPHA)
  })
}

const GAMMA = 'kehikot.gamma'
const nested = 'auth/login/errors'

function spaceSettingsSteps(define: Define<Screens>) {
  define('Gamma joins the layout shared by Root and Auth › Login › Errors', async w => {
    await w.host.addModule(GAMMA, 'Gamma', { STANDIN_AGENT: '1' })
    await arrange(w, { [ALPHA]: { w: WORDS }, [BETA]: { w: WORDS }, [GAMMA]: { w: WORDS } })
    const parent: string[] = []
    for (const name of ['Auth', 'Login', 'Errors']) {
      await w.agent.must('edit_space', { project: w.host.project, create: { parent, name, summary: 'Test agent choices' } })
      parent.push(name.toLowerCase())
    }
    await w.lookingAt([])
  })
  define('from Root I choose Beta, Alpha and Gamma in order for Errors', async w => {
    await w.crowns.onName(ALPHA)
    await w.picker.settings(nested, 'Errors')
    await w.pilot.order('click', { selector: `[data-agent-cube="${BETA}"]` })
    await w.pilot.order('click', { selector: '[data-settings="space"] [data-primary-confirm]' })
    for (const role of ['secondary', 'tertiary']) {
      const selector = `[data-fallback="${role}"]:enabled`
      await w.pilot.order('press', { selector, key: 'ArrowDown' })
      await w.pilot.order('wait', { selector: selector + ':has(option:checked:not([value=""]))' })
    }
    await w.pilot.order('click', { selector: '[data-settings="space"] [data-modal-close]' })
  })
  define('Root still shows Alpha and only Errors has the three ranked agents', async w => {
    await w.bar.saysSpace('Root')
    await w.crowns.onName(ALPHA)
    const { id } = await shownKehikko(w)
    const read = async (space: string) => {
      const reply = await w.host.fetch(`/host/kehikko-settings?kehikko=${id}&space=${space}`)
      return (await reply.json() as { settings: { primary: string | null; tertiary?: string | null } }).settings
    }
    expect(await read(nested)).toMatchObject({ primary: BETA, secondary: ALPHA, tertiary: GAMMA })
    for (const path of ['', 'auth', 'auth/login']) expect((await read(path)).tertiary).toBeFalsy()
    await w.picker.settings('', 'Root')
    await w.pilot.order('wait', { selector: `[data-agent-cube="${ALPHA}"][aria-checked="true"]` })
    await w.pilot.order('click', { selector: '[data-settings="space"] [data-modal-close]' })
    await w.openPage()
    await w.crowns.onName(ALPHA)
    await w.picker.settings(nested, 'Errors')
    await w.pilot.order('wait', { selector: `[data-agent-cube="${BETA}"][aria-checked="true"]` })
    for (const [role, id] of [['secondary', ALPHA], ['tertiary', GAMMA]]) {
      await w.pilot.order('wait', { selector: `[data-fallback="${role}"]:has(option[value="${id}"]:checked)` })
    }
    await w.pilot.order('click', { selector: '[data-settings="space"] [data-modal-close]' })
    await w.bar.saysSpace('Root')
  })
}
