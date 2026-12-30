/**
 * The screens tier: the page itself, in a real browser, on bee only.
 *
 * `Pilot` runs `pilot.mjs` (Playwright under node, as the `dev/` drives do) and sends it one order at a time.
 * The screen objects — `Bar`, `SpacePicker` and `ContainerScreen` — are the only place a selector is written; a scenario speaks
 * through them. The world is the quick tier's (a fresh host, with the page served, the person and an agent),
 * and a page error or a 500 the page met fails the scenario like one behind the host.
 */
import { join } from 'node:path'
import type { Subprocess } from 'bun'

import type { GherkinWorld as World } from 'kehikot-module-protocol/testing/gherkin'
import { Host } from './host.ts'
import { Agent, Person, nodeAt, type Path } from './screens.ts'

const BROWSER = process.env.BEHAVIOUR_BROWSER ?? 'chromium'

export class Pilot {
  private readonly child: Subprocess<'pipe', 'pipe', 'inherit'>
  private readonly waiting = new Map<number, (answer: { ok: boolean; value?: unknown; why?: string }) => void>()
  private next = 1

  constructor() {
    this.child = Bun.spawn([process.env.NODE ?? 'node', join(import.meta.dir, 'pilot.mjs'), BROWSER], { stdin: 'pipe', stdout: 'pipe', stderr: 'inherit' })
    void this.listen()
  }

  private async listen(): Promise<void> {
    const decoder = new TextDecoder()
    let held = ''
    for await (const chunk of this.child.stdout as unknown as AsyncIterable<Uint8Array>) {
      held += decoder.decode(chunk, { stream: true })
      for (let end = held.indexOf('\n'); end >= 0; end = held.indexOf('\n')) {
        const line = held.slice(0, end)
        held = held.slice(end + 1)
        if (!line.trim()) continue
        const answer = JSON.parse(line) as { id: number; ok: boolean; value?: unknown; why?: string }
        this.waiting.get(answer.id)?.(answer)
        this.waiting.delete(answer.id)
      }
    }
    for (const [id, done] of this.waiting) done({ ok: false, why: `the browser ended (order ${id} unanswered)` })
    this.waiting.clear()
  }

  async order<T = unknown>(op: string, said: Record<string, unknown> = {}): Promise<T> {
    const id = this.next++
    const answer = await new Promise<{ ok: boolean; value?: unknown; why?: string }>((done) => {
      this.waiting.set(id, done)
      this.child.stdin.write(`${JSON.stringify({ id, op, ...said })}\n`)
      this.child.stdin.flush()
    })
    if (!answer.ok) throw new Error(`${op}${said.selector ? ` ${said.selector}` : ''}: ${answer.why ?? 'failed'}`)
    return answer.value as T
  }

  async close(): Promise<void> {
    await this.order('close').catch(() => {})
    this.child.kill('SIGTERM')
    await this.child.exited
  }
}

/* The breadcrumbs (`src/canvas/PlaceCrumbs.tsx`): the project first, where the page stands last. */
const CRUMBS = 'nav[data-place-crumbs]'
const HERE = '[data-crumb-current]'
const CURRENT_KEHIKKO = 'button[data-kehikko-current-name]'
const words = (text: string) => text.replace(/[\s›]+/g, '')

/** The bar across the top: which project, space and kehikko I am on. */
export class Bar {
  constructor(private readonly pilot: Pilot) {}

  /** Until the breadcrumbs name this space (its path of names from Root, or Root: the project, standing last). */
  async saysSpace(space: string): Promise<void> {
    if (space.trim() === 'Root') {
      await this.pilot.order('until', { selector: `${CRUMBS}:not(:has([data-crumb-go]))`, want: '' })
      return
    }
    const last = space.split('›').pop()!.trim()
    await this.pilot.order<string>('until', { selector: `${HERE} [data-crumb-name]`, want: last })
    const said = await this.pilot.order<string>('text', { selector: CRUMBS })
    if (!words(said).includes(words(space))) throw new Error(`the bar says "${said}", not "${space}"`)
  }

  async saysKehikko(name: string): Promise<void> {
    await this.pilot.order('until', { selector: CURRENT_KEHIKKO, want: name })
  }
}

/** The space picker in the bar. */
export class SpacePicker {
  constructor(private readonly pilot: Pilot) {}

  async settings(path: string, name: string) {
    await this.pilot.order('click', { selector: HERE })
    if (path) await this.pilot.order('fill', { selector: '[data-space-picker] [data-space-filter]', value: name })
    // MenuRow hides actions until hover or focus. At Root the first child gets focus.
    await this.pilot.order('hover', { selector: `[data-space-picker] [data-space-row="${path}"]` })
    await this.pilot.order('click', { selector: `[data-space-picker] [data-space-settings="${path}"]` })
    await this.pilot.order('wait', { selector: '[data-settings="space"] [data-settings-target="primary-agent"]' })
  }

  /** Go to a space by its ids and name, in the list of every space: Root by going back up to it, any other by finding it by name. */
  async go(path: Path, name: string): Promise<void> {
    await this.pilot.order('click', { selector: HERE })
    if (!path.length) {
      await this.pilot.order('click', { selector: '[data-space-picker] [data-space-crumb=""]' }).catch(() => {})
      await this.pilot.order('click', { selector: '[data-space-picker] [data-space-row=""] button', text: 'Root' })
    } else {
      await this.pilot.order('fill', { selector: '[data-space-picker] [data-space-filter]', value: name })
      await this.pilot.order('click', { selector: `[data-space-picker] [data-space-row="${path.join('/')}"] button`, text: name })
    }
    await this.pilot.order('settled')
  }
}

/**
 * The kehikko a row names, as the person reads it: its name, whether it is drawn in a border of its own as its space's
 * own, and whether it is marked as the one on screen. A row of the space picker and a row of the pinned places alike.
 */
export interface KehikkoMarkSeen {
  name: string | null
  own: boolean
  onScreen: boolean
  where: string | null
}

async function markOf(pilot: Pilot, row: string): Promise<KehikkoMarkSeen> {
  await pilot.order('wait', { selector: row, state: 'visible' })
  const mark = `${row} [data-space-kehikko]`
  const name = (await pilot.order<number>('count', { selector: mark })) ? await pilot.order<string | null>('attr', { selector: mark, name: 'data-space-kehikko' }) : null
  const own = name !== null && (await pilot.order<string | null>('attr', { selector: mark, name: 'data-kehikko-own' })) !== null
  const onScreen = name !== null && (await pilot.order<string | null>('attr', { selector: mark, name: 'data-kehikko-current' })) !== null
  const said = name !== null ? await pilot.order<string | null>('attr', { selector: mark, name: 'title' }) : null
  if (own && !said?.includes('own kehikko')) throw new Error(`the bordered kehikko ${name} does not say it is the space's own: "${said}"`)
  const where = (await pilot.order<number>('count', { selector: `${row} [data-space-where]` })) ? await pilot.order<string>('text', { selector: `${row} [data-space-where]` }) : null
  return { name, own, onScreen, where }
}

/** The space picker's row of one space, opened at the space above it. */
export async function pickerRow(pilot: Pilot, path: Path): Promise<KehikkoMarkSeen> {
  await pilot.order('click', { selector: HERE })
  /* Up to Root, then into each space above it, as a hand goes there. */
  await pilot.order('click', { selector: '[data-space-picker] [data-space-crumb=""]' }).catch(() => {})
  const above = path.slice(0, -1)
  for (let depth = 1; depth <= above.length; depth++) await pilot.order('click', { selector: `[data-space-picker] [data-space-row="${above.slice(0, depth).join('/')}"] [data-space-into]` })
  const seen = await markOf(pilot, `[data-space-picker] [data-space-row="${path.join('/')}"]`)
  await pilot.order('press', { selector: '[data-space-picker] [role="grid"]', key: 'Escape' })
  return seen
}

/** The pinned places in the bar: the menu, and each pin's row in it. */
export class Pinned {
  constructor(private readonly pilot: Pilot) {}

  async open(): Promise<void> {
    await this.pilot.order('click', { selector: '[data-testid="pinned-menu"]' })
    await this.pilot.order('wait', { selector: '[data-testid="pinned-list"]', state: 'visible' })
  }

  /** The pin of a space, found as the space picker's row is (`data-space-row`), read as the person reads it: its space's name, and its kehikko. */
  async row(path: Path): Promise<KehikkoMarkSeen & { space: string }> {
    const row = `[data-testid="pinned-list"] [data-pinned][data-space-row="${path.join('/')}"]`
    const seen = await markOf(this.pilot, row)
    const space = await this.pilot.order<string>('text', { selector: `${row} [data-row-name]` })
    return { ...seen, space }
  }

  async close(): Promise<void> {
    await this.pilot.order('press', { selector: '[data-testid="pinned-list"]', key: 'Escape' })
  }
}

/**
 * One module's container on the kehikko, and the bars the host draws on it: its header (hidden in focus mode until
 * the pointer is over it), its footer, its filter and its find bar. The module is a stand-in, whose page says on its
 * body what it was told (`test/fixtures/standin/page.ts`).
 */
export class ContainerScreen {
  private readonly at: string

  constructor(
    private readonly pilot: Pilot,
    readonly id: string,
  ) {
    this.at = `[data-rows-mode][data-module="${id}"]`
  }

  /** Until its page is up and the host has greeted it. */
  async greeted(): Promise<void> {
    await this.pilot.order('pageSays', { module: this.id, key: 'greeted', want: 'greeted' })
  }

  /** Until its page says `want` under `key` on its body. */
  async pageSays(key: string, want: string): Promise<string> {
    return this.pilot.order<string>('pageSays', { module: this.id, key, want })
  }

  /** Until the footer item `item` says `want`. */
  async footerSays(item: string, want: string): Promise<void> {
    await this.pilot.order('until', { selector: `${this.at} [data-footer-item="${item}"]`, want })
  }

  async pressFooter(item: string): Promise<void> {
    await this.pilot.order('click', { selector: `${this.at} [data-footer-item="${item}"]` })
  }

  /** The filter control in its header, and one option in its menu. */
  async choose(option: string): Promise<void> {
    await this.pilot.order('click', { selector: `${this.at} [data-control="filter"]` })
    await this.pilot.order('click', { selector: '[role="menuitem"]', text: option })
  }

  /** The find key pressed with the keyboard in its container (on its filter control), and `query` typed. */
  async find(query: string): Promise<void> {
    await this.pilot.order('press', { selector: `${this.at} [data-control="filter"]`, key: 'ControlOrMeta+f' })
    await this.pilot.order('wait', { selector: `${this.at} [data-find-bar] input` })
    await this.pilot.order('fill', { selector: `${this.at} [data-find-bar] input`, value: query })
  }

  /**
   * A click in its page's field, as a person's hand puts focus there, and the find key pressed on the
   * keyboard: the key goes to the page in the frame, never to the host's own page.
   */
  async findKeyInPage(): Promise<unknown> {
    return this.pilot.order<unknown>('keyIn', { module: this.id, selector: '#field', key: 'ControlOrMeta+f' })
  }

  /** Until the find bar is drawn and its input holds focus; failing, with what the page heard of the key. */
  async findOpened(heard: unknown): Promise<void> {
    try {
      await this.pilot.order('wait', { selector: `${this.at} [data-find-bar] input:focus` })
    } catch (error) {
      throw new Error(`${error instanceof Error ? error.message : String(error)} — the page heard: ${JSON.stringify(heard)}`)
    }
  }

  async findSays(want: string): Promise<void> {
    await this.pilot.order('until', { selector: `${this.at} [data-find-bar] [role="status"]`, want })
  }

  async closeFind(): Promise<void> {
    await this.pilot.order('press', { selector: `${this.at} [data-find-bar] input`, key: 'Escape' })
  }

  async findGone(): Promise<void> {
    await this.pilot.order('wait', { selector: `${this.at} [data-find-bar]`, state: 'detached' })
  }

  /** The pointer over the middle of its page, and off the container. */
  async point(): Promise<void> {
    await this.pilot.order('point', { selector: `[data-frame="${this.id}"]` })
  }

  async pointAway(): Promise<void> {
    await this.pilot.order('pointAway', { selector: this.at })
  }

  /** Until its header is revealed, or hidden as focus mode hides it. */
  async headerShown(): Promise<void> {
    await this.pilot.order('wait', { selector: `${this.at}[data-rows="hide"] .container-reveal[data-revealed]` })
  }

  async headerHidden(): Promise<void> {
    await this.pilot.order('wait', { selector: `${this.at}[data-rows="hide"] .container-reveal:not([data-revealed])` })
  }
}

/* A container on the kehikko, by its module (`Container.tsx`), and the crown its header and tile wear (`PrimaryCrown.tsx`). */
const CONTAINER = (module: string) => `[data-module="${module}"]`
const CROWN = '[data-primary-crown]'
const BADGE = '[data-primary-badge]'
const CROWN_WORDS = 'Primary agent of this space'
/* The Container menu's trigger: its own, or the one "⋯" under 220 px. */
const FRAME_MENU = (module: string) => `${CONTAINER(module)} header :is([data-menu="frame"], [data-menu="more"])`

/** The containers' crowns: which container is this kehikko's primary agent, as the person sees it. */
export class Crowns {
  constructor(private readonly pilot: Pilot) {}

  private warning = '[role="status"]:has-text("Assigned agents missing")'

  async openMissingAgents(): Promise<void> {
    await this.pilot.order('click', { selector: this.warning + ':has-text("Alpha, Beta") button', text: 'Add module' })
  }

  async restoreAgent(module: string): Promise<void> {
    await this.pilot.order('click', { selector: `[data-module-row="${module}"] [data-row-primary]`, text: 'Add to this kehikko' })
    await this.pilot.order('wait', { selector: CONTAINER(module), state: 'visible' })
    await this.pilot.order('wait', { selector: this.warning, state: 'detached' })
  }

  /** Until `module`'s header wears the crown beside its name, saying what it means. */
  async onName(module: string): Promise<void> {
    const crown = `${CONTAINER(module)} header ${CROWN}`
    await this.pilot.order('wait', { selector: crown, state: 'visible' })
    const said = await this.pilot.order<string | null>('attr', { selector: crown, name: 'aria-label' })
    if (said !== CROWN_WORDS) throw new Error(`the crown says "${said}", not "${CROWN_WORDS}"`)
  }

  /** Until `module`'s icon wears the small crown (the header's, or a tile's), saying what it means, and no crown button is drawn. */
  async onIcon(module: string): Promise<void> {
    const badge = `${CONTAINER(module)} ${BADGE}`
    await this.pilot.order('wait', { selector: badge, state: 'visible' })
    const said = (await this.pilot.order<string | null>('attr', { selector: badge, name: 'aria-label' })) ?? (await this.pilot.order<string | null>('attr', { selector: badge, name: 'title' }))
    if (said !== CROWN_WORDS) throw new Error(`the small crown says "${said}", not "${CROWN_WORDS}"`)
    await this.pilot.order('wait', { selector: `${CONTAINER(module)} ${CROWN}`, state: 'detached' })
  }

  /** Until `module`'s container wears no crown at all. */
  async none(module: string): Promise<void> {
    await this.pilot.order('wait', { selector: `${CONTAINER(module)} :is(${CROWN}, ${BADGE})`, state: 'detached' })
  }

  /** How many containers on the kehikko wear a crown, now. */
  async worn(): Promise<number> {
    return this.pilot.order<number>('count', { selector: `[data-module]:has(${CROWN}, ${BADGE})` })
  }

  async secondary(module: string, action: 'make' | 'clear'): Promise<void> {
    await this.pilot.order('click', { selector: FRAME_MENU(module) })
    await this.pilot.order('click', { selector: `[data-secondary="${action}"]` })
  }

  async silver(module: string, where: 'header' | 'tile' | 'none'): Promise<void> {
    const badge = `${CONTAINER(module)} [data-secondary-badge]`
    const selector = where === 'none' ? badge : `${CONTAINER(module)} ${where === 'tile' ? '[data-tile]' : 'header'} [data-secondary-badge]`
    await this.pilot.order('wait', { selector, state: where === 'none' ? 'detached' : 'visible' })
    if (where === 'none') return
    if (await this.pilot.order('count', { selector: badge }) !== 1) throw new Error('Expected one secondary crown')
    if (await this.pilot.order('attr', { selector, name: 'aria-label' }) !== 'Secondary agent of this space') throw new Error('Missing secondary label')
  }

  /** "Make primary agent" in `module`'s Container menu. */
  async makePrimary(module: string): Promise<void> {
    await this.pilot.order('click', { selector: FRAME_MENU(module) })
    await this.pilot.order('click', { selector: '[data-frame="primary"][data-primary="make"]' })
  }

  /** From the crown on `module`, make the agent `other` primary instead. */
  async switchFromCrown(module: string, other: string): Promise<void> {
    await this.pilot.order('click', { selector: `${CONTAINER(module)} header ${CROWN}` })
    await this.pilot.order('click', { selector: `[data-menu-content="primary"] [data-primary-agent="${other}"]` })
  }

  /** `module`'s Container menu says it is the primary agent now, as the current one; the menu closed again. */
  async menuSaysCurrent(module: string): Promise<void> {
    await this.pilot.order('click', { selector: FRAME_MENU(module) })
    await this.pilot.order('until', { selector: '[data-frame="primary"][data-primary="current"]', want: 'current' })
    await this.pilot.order('press', { selector: '[data-frame="primary"][data-primary="current"]', key: 'Escape' })
  }

  /** A picture of `module`'s container, for the visual record (`SHOTS`, kept by the browser job). */
  async shot(module: string, name: string): Promise<void> {
    if (!process.env.SHOTS) return
    await this.pilot.order('shotOf', { selector: CONTAINER(module), path: join(process.env.SHOTS, `crown-${name}.png`) })
  }
}

export class Screens implements World {
  readonly person: Person
  readonly agent: Agent
  readonly pilot: Pilot
  readonly bar: Bar
  readonly picker: SpacePicker
  readonly pinned: Pinned
  readonly crowns: Crowns
  /** Whatever a scenario keeps between its steps. */
  readonly kept = new Map<string, unknown>()

  private constructor(readonly host: Host) {
    this.person = new Person(host)
    this.agent = new Agent(host)
    this.pilot = new Pilot()
    this.bar = new Bar(this.pilot)
    this.picker = new SpacePicker(this.pilot)
    this.pinned = new Pinned(this.pilot)
    this.crowns = new Crowns(this.pilot)
  }

  static async open(scenario: string): Promise<Screens> {
    const host = new Host(scenario, { page: true })
    await host.start()
    return new Screens(host)
  }

  /** The page opens, as the app opens it. */
  async openPage(): Promise<void> {
    /* With the launch code, as the desktop shell opens it: the host gives the page its session and sends it on. */
    await this.pilot.order('goto', { url: this.host.launchUrl })
    await this.pilot.order('settled')
  }

  /** A module's container on the kehikko shown. */
  container(id: string): ContainerScreen {
    return new ContainerScreen(this.pilot, id)
  }

  /** What the person is looking at, before the page opens: a space by its ids (Root is `[]`). */
  async lookingAt(path: Path): Promise<void> {
    const project = await this.person.project()
    const tree = await this.person.spaces()
    if (path.length && !nodeAt(tree, path)) throw new Error(`no space at ${path.join('/')}`)
    const response = await this.host.fetch('/host/subject', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', origin: this.host.pageOrigin },
      body: JSON.stringify({ project: project.id, space: path.length ? { ids: path, picked: [] } : null }),
    })
    if (!response.ok) throw new Error(`the page could not be pointed at ${path.join('/') || 'Root'}: ${response.status}`)
  }

  async problems(): Promise<string[]> {
    return [...this.host.problems(), ...(await this.pilot.order<string[]>('problems').catch((error) => [`the browser: ${error.message}`]))]
  }

  async end(): Promise<void> {
    if (process.env.SHOTS) await this.pilot.order('shot', { path: join(process.env.SHOTS, `behaviour-${Date.now()}.png`) }).catch(() => {})
    await this.pilot.close()
    await this.host.stop()
  }
}

/** The world a `@world:screens` feature plays in. */
export const screens = (scenario: string) => Screens.open(scenario)
