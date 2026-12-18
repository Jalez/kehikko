/**
 * The screens tier: the page itself, in a real browser, on bee only.
 *
 * `Pilot` runs `pilot.mjs` (Playwright under node, as the `dev/` drives do) and sends it one order at a time.
 * The screen objects — `Bar` and `SpacePicker` — are the only place a selector is written; a scenario speaks
 * through them. The world is the quick tier's (a fresh host, with the page served, the person and an agent),
 * and a page error or a 500 the page met fails the scenario like one behind the host.
 */
import { join } from 'node:path'
import type { Subprocess } from 'bun'

import type { World } from '../dsl.ts'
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
    if (!answer.ok) throw new Error(answer.why ?? `${op} failed`)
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
const KEHIKKO_BUTTON = 'button[aria-label="switch kehikko"]'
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
    await this.pilot.order('until', { selector: KEHIKKO_BUTTON, want: name })
  }
}

/** The space picker in the bar. */
export class SpacePicker {
  constructor(private readonly pilot: Pilot) {}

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

/* A container on the kehikko, by its module (`Container.tsx`), and the crown its header and tile wear (`PrimaryCrown.tsx`). */
const CONTAINER = (module: string) => `[data-module="${module}"]`
const CROWN = '[data-primary-crown]'
const BADGE = '[data-primary-badge]'
const CROWN_WORDS = 'Primary agent of this kehikko'

/** The containers' crowns: which container is this kehikko's primary agent, as the person sees it. */
export class Crowns {
  constructor(private readonly pilot: Pilot) {}

  /** Until `module`'s header wears the crown beside its name, saying what it means; answers its words. */
  async onName(module: string): Promise<string> {
    await this.pilot.order('countUntil', { selector: `${CONTAINER(module)} header ${CROWN}`, want: 1 })
    const said = await this.pilot.order<string>('attr', { selector: `${CONTAINER(module)} header ${CROWN}`, name: 'aria-label' })
    if (said !== CROWN_WORDS) throw new Error(`the crown says "${said}", not "${CROWN_WORDS}"`)
    return said
  }

  /** Until `module`'s icon wears the small crown (the header's, or the tile's), saying what it means, and no crown button is drawn. */
  async onIcon(module: string): Promise<void> {
    await this.pilot.order('present', { selector: `${CONTAINER(module)} ${BADGE}` })
    const said = (await this.pilot.order<string | null>('attr', { selector: `${CONTAINER(module)} ${BADGE}`, name: 'aria-label' }))
      ?? (await this.pilot.order<string | null>('attr', { selector: `${CONTAINER(module)} ${BADGE}`, name: 'title' }))
    if (said !== CROWN_WORDS) throw new Error(`the badge says "${said}", not "${CROWN_WORDS}"`)
    await this.pilot.order('countUntil', { selector: `${CONTAINER(module)} ${CROWN}`, want: 0 })
  }

  /** Until `module`'s container wears no crown at all. */
  async none(module: string): Promise<void> {
    await this.pilot.order('countUntil', { selector: `${CONTAINER(module)} :is(${CROWN}, ${BADGE})`, want: 0 })
  }

  /** Until exactly one container on the kehikko wears a crown. */
  async onlyOne(): Promise<void> {
    await this.pilot.order('countUntil', { selector: `[data-module]:has(${CROWN}, ${BADGE})`, want: 1 })
  }

  /** "Make primary agent" in `module`'s Container menu (or its "⋯"). */
  async makePrimary(module: string): Promise<void> {
    await this.pilot.order('click', { selector: `${CONTAINER(module)} header :is([data-menu="frame"], [data-menu="more"])` })
    await this.pilot.order('click', { selector: '[data-frame="primary"][data-primary="make"]' })
  }

  /** From the crown on `module`, make the agent `other` primary instead. */
  async switchFromCrown(module: string, other: string): Promise<void> {
    await this.pilot.order('click', { selector: `${CONTAINER(module)} header ${CROWN}` })
    await this.pilot.order('click', { selector: `[data-menu-content="primary"] [data-primary-agent="${other}"]` })
  }

  /** `module`'s Container menu says it is the primary agent now, as the current one. */
  async menuSaysCurrent(module: string): Promise<void> {
    await this.pilot.order('click', { selector: `${CONTAINER(module)} header :is([data-menu="frame"], [data-menu="more"])` })
    await this.pilot.order('until', { selector: '[data-frame="primary"][data-primary="current"]', want: 'current' })
    await this.pilot.order('key', { key: 'Escape' })
  }

  /** A picture of `module`'s container, for the visual record (`SHOTS`). */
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
  readonly crowns: Crowns

  private constructor(readonly host: Host) {
    this.person = new Person(host)
    this.agent = new Agent(host)
    this.pilot = new Pilot()
    this.bar = new Bar(this.pilot)
    this.picker = new SpacePicker(this.pilot)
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

export const screens = (scenario: string) => Screens.open(scenario)
