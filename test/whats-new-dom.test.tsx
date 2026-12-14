import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'

import type { InstalledModule, Position } from '../src/shared/whatsNew.ts'

/*
 * "What's new" as a viewer of release notes, rendered: it never opens by itself and keeps nothing (no record, no
 * POST, no notice); asked for, it lists Kehikot and every installed module with their notes, a "Preparing…" row
 * fills in from that module's copy alone, the notes stay text, and the layout folds under 640 pixels. Settings ›
 * About has no "Show What's new after updates" switch any more.
 *
 * In a process of its own for the reason `updates-panel.test.tsx` gives: Radix decides at load whether it has a DOM.
 */

const inChild = process.env.WHATS_NEW_DOM === '1'
const TESTS = 9

if (!inChild) {
  test('"What\'s new", rendered in a process of its own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], {
      env: { ...process.env, WHATS_NEW_DOM: '1' },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const out = `${run.stdout.toString()}${run.stderr.toString()}`
    if (run.exitCode !== 0) console.error(out)
    expect(run.exitCode).toBe(0)
    expect(out).toMatch(new RegExp(`\\b${TESTS} pass`))
  }, 120_000)
}

let React: typeof import('react')
let act: typeof import('react').act
let createRoot: typeof import('react-dom/client').createRoot
let WhatsNew: typeof import('../src/canvas/WhatsNew.tsx')
let WhatsNewClient: typeof import('../src/host/whatsNewClient.ts')
let JobSteps: typeof import('../src/host/jobSteps.ts')
let Settings: typeof import('../src/canvas/Settings.tsx')
let TooltipProvider: typeof import('../src/components/ui/tooltip.tsx').TooltipProvider

beforeAll(async () => {
  if (!inChild) return
  GlobalRegistrator.register()
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  globalThis.fetch = (async (url: string, init?: RequestInit) => answer(String(url), init)) as typeof fetch
  window.open = ((url: string) => {
    opened.push(url)
    return null
  }) as typeof window.open
  React = await import('react')
  act = React.act
  ;({ createRoot } = await import('react-dom/client'))
  WhatsNew = await import('../src/canvas/WhatsNew.tsx')
  WhatsNewClient = await import('../src/host/whatsNewClient.ts')
  JobSteps = await import('../src/host/jobSteps.ts')
  Settings = await import('../src/canvas/Settings.tsx')
  ;({ TooltipProvider } = await import('../src/components/ui/tooltip.tsx'))
})

afterAll(async () => {
  if (!inChild) return
  await GlobalRegistrator.unregister()
})

const opened: string[] = []
let unmount: (() => void) | null = null
afterEach(() => {
  if (!inChild) return
  act(() => unmount?.())
  unmount = null
  document.body.innerHTML = ''
  opened.length = 0
  offline = false
})

/** One job as `/host/steps` says it, ended. */
const stepsJob = (id: string, step: 'done' | 'failed') => ({ id, name: id, kind: 'update', step, detail: null, fraction: null, stepMs: 0, totalMs: 1234, steps: [], stalled: false, cancellable: false })

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/* ---- the fake host ---- */

interface Copy {
  id: string
  name: string
  position: Position
}

let host: {
  copies: Copy[]
  updating: string[]
  /** Each `GET /host/whats-new`: the module it named, or null for every copy. */
  reads: (string | null)[]
  /** Anything posted to `/host/whats-new` (there should be nothing). */
  posts: string[]
  /** What `/host/steps` answers. */
  jobs: Record<string, unknown>
}
let offline = false

const at = (release: string | null, commit: string | null = null): Position => ({ release, commit })
const copy = (id: string, name: string, release: string): Copy => ({ id, name, position: at(release) })

function start(copies: Copy[]) {
  host = { copies, updating: [], reads: [], posts: [], jobs: {} }
}

function installed(): InstalledModule[] {
  return host.copies.map((one) => ({
    id: one.id,
    name: one.name,
    repo: `Jalez/kehikko-${one.name.toLowerCase()}`,
    follows: one.position.release ? 'release' : 'main',
    position: one.position,
    works: one.position.release ? { [one.position.release]: 'Works with Kehikot 0.1.39 and later' } : {},
  }))
}

const notesOf = (repo: string, tag: string) => ({
  repo,
  tag,
  name: tag,
  body: `### What's new\n- **Faster** ${tag}\n- <img src=x onerror="window.hacked=1">\n\n<sub>Built from abc1234</sub>`,
  url: `https://github.com/${repo}/releases/tag/${tag}`,
  publishedAt: '2026-10-19T11:35:41Z',
  prerelease: false,
})

function answer(url: string, init?: RequestInit): Response {
  if (url.startsWith('/host/whats-new/mentions')) return json({ told: 0 })
  if (url.startsWith('/host/whats-new')) {
    if (init?.method === 'POST') {
      host.posts.push(String(init.body))
      return json({ error: 'no such route' }, 404)
    }
    const module = new URL(url, 'http://x').searchParams.get('module')
    host.reads.push(module)
    return json({ modules: installed().filter((one) => module === null || one.id === module), updating: host.updating })
  }
  if (url.startsWith('/host/steps')) return json({ jobs: host.jobs, active: false })
  if (url.startsWith('/host/release-notes')) {
    const query = new URL(url, 'http://x').searchParams
    if (offline) return json({ error: 'GitHub could not be reached — this computer may be offline.', url: 'https://github.com/x' }, 502)
    return json(notesOf(query.get('repo')!, query.get('tag')!))
  }
  return json({}, 404)
}

/* ---- rendering ---- */

const tick = (ms = 10) => act(async () => await new Promise((resolve) => setTimeout(resolve, ms)))

/** Wait, in small steps, until `check` holds or `ms` have passed. */
async function until(check: () => boolean, ms = 2000) {
  const end = Date.now() + ms
  while (!check() && Date.now() < end) await tick(15)
}

async function render(node: React.ReactNode) {
  const root = document.createElement('div')
  document.body.appendChild(root)
  const made = createRoot(root)
  await act(async () => made.render(<TooltipProvider>{node}</TooltipProvider>))
  unmount = () => made.unmount()
  await tick()
  return root
}

const dialog = () => document.querySelector('[data-whats-new]')
const items = () => [...document.querySelectorAll('[data-whats-new] [data-item]')].map((one) => one.getAttribute('data-item'))

async function click(element: Element) {
  await act(async () => {
    ;(element as HTMLElement).focus?.()
    ;(element as HTMLElement).click()
  })
  await tick()
}

/** Asked for (Help, Settings › About, a module's notes): the dialog opens. */
async function openIt() {
  act(() => WhatsNewClient.openWhatsNew())
  await until(() => dialog() !== null)
  expect(dialog()).not.toBeNull()
}

describe.skipIf(!inChild)('asked for, never by itself', () => {
  test('nothing opens and nothing is posted on its own: one read of what is installed, at start', async () => {
    start([copy('kehikot.journeys', 'Journeys', 'v1.6.0')])
    await render(<WhatsNew.WhatsNewHost app="0.1.43" />)
    await tick(250)
    expect(dialog()).toBeNull()
    expect(document.querySelector('[data-testid="whats-new-notice"]')).toBeNull()
    expect(host.reads).toEqual([null])
    expect(host.posts).toEqual([])
  })

  test('opened: Kehikot and every installed module, each at its installed release, its notes as text', async () => {
    start([copy('kehikot.notes', 'Notes', 'v2.0.0'), copy('kehikot.journeys', 'Journeys', 'v1.6.0')])
    await render(<WhatsNew.WhatsNewHost app="0.1.43" />)
    await openIt()
    expect(items()).toEqual(['kehikot', 'kehikot.journeys', 'kehikot.notes'])
    expect(document.querySelector('[data-testid="whats-new-range"]')!.textContent).toBe('Kehikot and your modules, as installed')
    expect(document.querySelector('[data-item="kehikot.journeys"]')!.textContent).toContain('1.6.0')
    await act(async () => {
      document.querySelector('[data-item="kehikot.journeys"]')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
    })
    const pane = () => document.querySelector('[data-pane="kehikot.journeys"]')!
    await until(() => pane().querySelector('strong') !== null)
    expect(pane().querySelector('[data-testid="release-notes-works"]')!.textContent).toBe('Works with Kehikot 0.1.39 and later')
    /* Markdown only: the bold is an element, the tag is text, nothing ran. */
    expect(pane().querySelector('strong')!.textContent).toBe('Faster')
    expect(pane().querySelector('img')).toBeNull()
    expect((window as { hacked?: unknown }).hacked).toBeUndefined()
    await click(pane().querySelector('[data-testid="whats-new-github"]')!)
    expect(opened).toEqual(['https://github.com/Jalez/kehikko-journeys/releases'])
    /* "Got it" closes it, and nothing is recorded. */
    await click(document.querySelector('[data-testid="whats-new-got-it"]')!)
    await until(() => dialog() === null)
    expect(host.posts).toEqual([])
    expect(document.querySelector('[data-testid="whats-new-dont-show"]')).toBeNull()
  })

  test('a module still updating is a "Preparing…" row that fills in from its copy alone; no timer asks', async () => {
    start([copy('kehikot.c', 'C', 'v1.0.0'), copy('kehikot.d', 'D', 'v1.0.0')])
    host.updating = ['kehikot.c', 'kehikot.d']
    await render(<WhatsNew.WhatsNewHost app={null} />)
    await openIt()
    expect(document.querySelector('[data-item="kehikot.c"] [data-preparing]')!.textContent).toBe('Preparing…')
    /* C finishes and the Updates menu says so. */
    host.copies[0]!.position = at('v1.1.0')
    host.updating = ['kehikot.d']
    host.reads = []
    WhatsNewClient.pokeWhatsNew({ updated: 'kehikot.c' })
    await until(() => document.querySelector('[data-item="kehikot.c"] [data-preparing]') === null)
    expect(document.querySelector('[data-item="kehikot.c"]')!.textContent).toContain('1.1.0')
    expect(host.reads).toEqual(['kehikot.c'])
    /* D finishes, and while nothing says so no copy is read again. */
    host.copies[1]!.position = at('v1.1.0')
    host.updating = []
    host.reads = []
    await tick(300)
    expect(host.reads).toEqual([])
    /* The host's news that D's update ended: D's copy alone is read. */
    host.jobs = { 'kehikot.d': stepsJob('kehikot.d', 'done') }
    await act(async () => JobSteps.announceStepsChanged())
    await until(() => document.querySelector('[data-item="kehikot.d"] [data-preparing]') === null)
    expect(host.reads).toEqual(['kehikot.d'])
    expect(items()).toEqual(['kehikot.c', 'kehikot.d'])
  })
})

describe.skipIf(!inChild)('the dialog', () => {
  test('offline, the pane says so and the rest still shows', async () => {
    offline = true
    start([copy('kehikot.journeys', 'Journeys', 'v1.6.0')])
    await render(<WhatsNew.WhatsNewHost app="0.1.43" />)
    await openIt()
    await until(() => document.querySelector('[data-testid="release-notes-offline"]') !== null)
    expect(items()).toEqual(['kehikot', 'kehikot.journeys'])
    expect(document.querySelector('[data-testid="release-notes-offline"]')!.textContent).toBe(
      'The release notes could not be read just now — this computer may be offline. They come back here once GitHub can be reached.',
    )
  })

  test('a module following main says so, with no notes to read', async () => {
    start([{ id: 'kehikot.board', name: 'Board', position: at(null, 'bbb2222') }])
    await render(<WhatsNew.WhatsNewHost app={null} />)
    await openIt()
    const pane = document.querySelector('[data-pane="kehikot.board"]')!
    expect(pane.querySelector('[data-testid="whats-new-main"]')!.textContent).toContain('follows the latest version (no releases yet)')
  })

  test('a module the host reports twice (a My modules install that is also listed) is one row', async () => {
    start([copy('kehikot.monitor', 'Monitor', 'v0.3.0'), copy('kehikot.monitor', 'Monitor', 'v0.3.0')])
    await render(<WhatsNew.WhatsNewHost app={null} />)
    await openIt()
    expect(items()).toEqual(['kehikot.monitor'])
    act(() => WhatsNewClient.openWhatsNew())
    await tick(100)
    expect(items().filter((one) => one === 'kehikot.monitor')).toHaveLength(1)
  })

  test('keyboard: "Got it" has the focus, the list is a tab list the arrows walk, Escape closes', async () => {
    start([copy('kehikot.journeys', 'Journeys', 'v1.6.0')])
    await render(<WhatsNew.WhatsNewHost app="0.1.43" />)
    await openIt()
    await until(() => document.activeElement?.getAttribute('data-testid') === 'whats-new-got-it')
    expect(document.activeElement?.textContent).toBe('Got it')
    const list = document.querySelector('[data-whats-new] [role="tablist"]')!
    expect(list.getAttribute('aria-label')).toBe('Release notes')
    expect(list.getAttribute('aria-orientation')).toBe('vertical')
    expect(list.className).toContain('sm:overflow-y-auto')
    const first = list.querySelector('[role="tab"]') as HTMLElement
    first.focus()
    await act(async () => {
      first.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    })
    await tick()
    expect(document.activeElement?.getAttribute('data-item')).toBe('kehikot.journeys')
    await act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    await until(() => dialog() === null)
    expect(dialog()).toBeNull()
    expect(host.posts).toEqual([])
  })

  test('narrow: the list is a strip on top that scrolls sideways, and a column beside the notes from 640 pixels', async () => {
    start([])
    await render(<WhatsNew.WhatsNewHost app="0.1.43" />)
    await openIt()
    const tabs = dialog()!.querySelector('[data-slot="tabs"]')!
    const list = dialog()!.querySelector('[role="tablist"]')!
    const aside = dialog()!.querySelector('aside')!
    expect(tabs.className).toContain('flex-col')
    expect(tabs.className).toContain('sm:flex-row')
    expect(list.className).toContain('overflow-x-auto')
    expect(aside.className).toContain('sm:w-60')
    expect(dialog()!.className).toContain('max-w-[calc(100%-2rem)]')
  })
})

describe.skipIf(!inChild)('Settings › About', () => {
  test('no "Show What’s new after updates" switch; its What’s new link still opens the dialog', async () => {
    start([])
    await render(<Settings.SettingsDialog open onOpenChange={() => {}} load={() => new Promise(() => {})} section="about" />)
    await tick(50)
    expect(document.querySelector('[data-whats-new-setting]')).toBeNull()
    expect(document.body.textContent).not.toContain('Show What’s new after updates')
    expect(document.body.textContent).toContain('Updates themselves show in the modules menu')
  })
})
