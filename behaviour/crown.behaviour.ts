import { and, feature, given, then, when } from './dsl.ts'
import { screens, type Screens } from './harness/page.ts'

const ALPHA = 'kehikot.alpha'
const BETA = 'kehikot.beta'
const NOTES = 'kehikot.notes'

/**
 * How wide each container is drawn, in the grid's columns, at the page's 1400 px: about 380 px (the header has its
 * words), about 280 (its menus are icons), about 170 (one "⋯").
 */
const WORDS = 7
const ICONS = 5
const MERGED = 3

type Shape = { w: number; collapsed?: boolean; tiled?: boolean }

/** The kehikko the page shows, with Alpha, Beta and Notes on it in these shapes. */
async function arrange(w: Screens, shapes: Record<string, Shape>): Promise<void> {
  const project = await w.person.project()
  const kehikko = (await w.person.kehikot()).find((one) => one.project === project.id)
  if (!kehikko) throw new Error('the project has no kehikko')
  let x = 0
  const placements = Object.entries(shapes).map(([i, shape]) => {
    const one = { i, x, y: 0, w: shape.w, h: 20, ...(shape.collapsed ? { collapsed: true } : {}), ...(shape.tiled ? { tiled: true } : {}) }
    x += shape.w
    return one
  })
  const done = await w.host.fetch(`/host/canvases/${kehikko.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json', origin: w.host.pageOrigin }, body: JSON.stringify({ placements }) })
  if (!done.ok) throw new Error(`the kehikko could not be arranged: ${done.status}`)
}

/** Alpha and Beta, two agent modules, and Notes, a module that is no agent; the host knows Alpha and Beta are agents. */
async function threeModules(w: Screens): Promise<void> {
  await w.host.addModule(ALPHA, 'Alpha', { STANDIN_AGENT: '1' })
  await w.host.addModule(BETA, 'Beta', { STANDIN_AGENT: '1' })
  await w.host.addModule(NOTES, 'Notes')
}

/** The kehikko's settings, as Kehikko settings writes them: `module` is its primary agent. */
async function choosePrimary(w: Screens, module: string): Promise<void> {
  const project = await w.person.project()
  const kehikko = (await w.person.kehikot()).find((one) => one.project === project.id)!
  /* Until the host has looked at the modules and counts both agents on this kehikko. */
  const until = Date.now() + 30_000
  for (;;) {
    const said = (await (await w.host.fetch(`/host/kehikko-settings?kehikko=${kehikko.id}`)).json()) as { agents: { id: string }[] }
    if (said.agents.length === 2) break
    if (Date.now() > until) throw new Error(`the host counts ${said.agents.length} agents on the kehikko, not 2`)
    await Bun.sleep(200)
  }
  const done = await w.person.post('/host/kehikko-settings', { kehikko: kehikko.id, primary: module })
  if (!done.ok) throw new Error(`${module} could not be made primary: ${done.status}`)
}

const COMPACT = [
  { form: 'its menus are icons (about 280 px)', key: 'icons', shape: { w: ICONS } as Shape },
  { form: 'its menus are one “⋯” (under 220 px)', key: 'merged', shape: { w: MERGED } as Shape },
  { form: 'it is folded to its header', key: 'folded', shape: { w: WORDS, collapsed: true } as Shape },
  { form: 'it is a tile', key: 'tile', shape: { w: WORDS, tiled: true } as Shape },
]

feature(
  'The primary agent wears a crown',
  {
    file: import.meta.path,
    about: [
      'The agent module that is this kehikko’s primary agent — the one its starts and shared news go to — wears a gold crown in its container’s header, and no other container does.',
      'Where the header shrinks to the module’s icon, the icon wears a small crown. I can make another agent primary from its container, and the crown moves at once.',
    ],
    tier: 'screens',
    world: screens,
  },
  ({ scenario, outline }) => {
    scenario('The primary agent wears a crown that says so, and no other container does', { covers: ['UC-AGENT-4'] }, [
      given<Screens>('the agent modules Alpha and Beta, and Notes, which is no agent, are on the kehikko I look at', async (w) => {
        await threeModules(w)
        await arrange(w, { [ALPHA]: { w: WORDS }, [BETA]: { w: WORDS }, [NOTES]: { w: WORDS } })
      }),
      and<Screens>('Alpha is this kehikko’s primary agent', (w) => choosePrimary(w, ALPHA)),
      when<Screens>('the page opens', (w) => w.openPage()),
      then<Screens>('Alpha’s header wears a crown beside its name that says “Primary agent of this kehikko”', (w) => w.crowns.onName(ALPHA)),
      and<Screens>('Beta’s and Notes’s headers wear none', async (w) => {
        await w.crowns.none(BETA)
        await w.crowns.none(NOTES)
        await w.crowns.onlyOne()
      }),
      and<Screens>('Alpha’s Container menu says it is the current primary agent', (w) => w.crowns.menuSaysCurrent(ALPHA)),
    ])

    scenario('Making another agent primary moves the crown at once, and back from the crown', { covers: ['UC-AGENT-4'] }, [
      given<Screens>('the agent modules Alpha and Beta, and Notes, are on the kehikko I look at, Alpha its primary agent', async (w) => {
        await threeModules(w)
        await arrange(w, { [ALPHA]: { w: WORDS }, [BETA]: { w: WORDS }, [NOTES]: { w: WORDS } })
        await choosePrimary(w, ALPHA)
        await w.openPage()
        await w.crowns.onName(ALPHA)
      }),
      when<Screens>('I press “Make primary agent” in Beta’s Container menu', (w) => w.crowns.makePrimary(BETA)),
      then<Screens>('Beta wears the crown, and Alpha no longer does, with nothing reloaded', async (w) => {
        await w.crowns.onName(BETA)
        await w.crowns.none(ALPHA)
        await w.crowns.onlyOne()
      }),
      when<Screens>('I press Beta’s crown and pick Alpha', (w) => w.crowns.switchFromCrown(BETA, ALPHA)),
      then<Screens>('the crown is back on Alpha', async (w) => {
        await w.crowns.onName(ALPHA)
        await w.crowns.none(BETA)
      }),
    ])

    outline('Where the header shrinks to the icon, the icon wears the crown', { covers: ['UC-AGENT-4'] }, COMPACT, ({ shape }) => [
      given<Screens>('the agent modules Alpha and Beta are on the kehikko I look at, Alpha its primary agent', async (w) => {
        await threeModules(w)
        await arrange(w, { [ALPHA]: shape, [BETA]: { w: WORDS } })
        await choosePrimary(w, ALPHA)
      }),
      when<Screens>('the page opens and <form>', (w) => w.openPage()),
      then<Screens>('Alpha’s icon wears a small crown that says “Primary agent of this kehikko”', (w) => w.crowns.onIcon(ALPHA)),
      and<Screens>('Beta wears none', (w) => w.crowns.none(BETA)),
    ])

    /* The visual record: the crowned container at every width, folded and as a tile, light and dark (`SHOTS`). */
    scenario('The crown is drawn the same in light and dark at every width', { covers: ['UC-AGENT-4'] }, [
      given<Screens>('the agent modules Alpha and Beta are on the kehikko I look at, Alpha its primary agent', async (w) => {
        await threeModules(w)
        await arrange(w, { [ALPHA]: { w: WORDS }, [BETA]: { w: WORDS } })
        await choosePrimary(w, ALPHA)
      }),
      when<Screens>('the page opens', (w) => w.openPage()),
      then<Screens>('Alpha wears the crown at about 380, 280 and 170 pixels, folded and as a tile, in light and in dark', async (w) => {
        for (const scheme of ['light', 'dark'] as const) {
          await w.pilot.order('scheme', { scheme })
          for (const [key, shape] of [['380', { w: WORDS }], ['280', { w: ICONS }], ['170', { w: MERGED }], ['folded', { w: WORDS, collapsed: true }], ['tile', { w: WORDS, tiled: true }]] as const) {
            await arrange(w, { [ALPHA]: shape, [BETA]: { w: WORDS } })
            if (key === '380') await w.crowns.onName(ALPHA)
            else await w.crowns.onIcon(ALPHA)
            await w.crowns.shot(ALPHA, `${key}-${scheme}`)
          }
        }
      }),
    ])
  },
)
