import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { scopeOfContainer } from '../src/shared/scope.ts'
import { onMac } from '../src/host/openSettings.ts'
import { nextChordSaid } from '../src/shared/agentSettings.ts'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'

import { forgetEveryRead } from '../src/host/hostRead.ts'

/*
 * The introduction, the tour and the layout picker, rendered. In a process of
 * its own for the reason `header-menus.test.tsx` gives: Radix decides at load
 * whether it has a DOM.
 */

const inChild = process.env.ONBOARDING_DOM === '1'
const TESTS = 29

if (!inChild) {
  test('the introduction, the tour and the layout picker, rendered in a process of their own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], {
      env: { ...process.env, ONBOARDING_DOM: '1' },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const out = `${run.stdout.toString()}${run.stderr.toString()}`
    if (run.exitCode !== 0) console.error(out)
    expect(run.exitCode).toBe(0)
    expect(out).toMatch(new RegExp(`\\b${TESTS} pass`))
  }, 60_000)
}

let React: typeof import('react')
let act: typeof import('react').act
let createRoot: typeof import('react-dom/client').createRoot
let Onboarding: typeof import('../src/canvas/Onboarding.tsx')
let Intro: typeof import('../src/canvas/Intro.tsx')
let Layouts: typeof import('../src/canvas/Layouts.tsx')
let Bar: typeof import('../src/canvas/Bar.tsx')
let Reel: typeof import('../src/canvas/KehikkoReel.tsx')
let Box: typeof import('../src/canvas/Container.tsx')
let Tour: typeof import('../src/canvas/Tour.ts')
let Look: typeof import('../src/host/appearanceStore.ts')
let tour: typeof import('../src/host/tour.ts')
let onboarding: typeof import('../src/shared/onboarding.ts')
let onboardingClient: typeof import('../src/host/onboardingClient.ts')
let layouts: typeof import('../src/shared/layouts.ts')
let TooltipProvider: typeof import('../src/components/ui/tooltip.tsx').TooltipProvider

type TourView = import('../src/canvas/Tour.ts').TourView
type Facts = import('../src/host/tour.ts').Facts
type OnboardingState = import('../src/shared/onboarding.ts').Onboarding

/** Every request the page made, and what the fake host answers. */
let asked: Array<{ url: string; method: string; body: unknown }> = []
let answer: (url: string, method: string, body: unknown) => unknown = () => null

beforeAll(async () => {
  if (!inChild) return
  GlobalRegistrator.register()
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    const sent = init?.body ? JSON.parse(String(init.body)) : null
    asked.push({ url, method, body: sent })
    const body = answer(url, method, sent)
    return new Response(body === null ? '{}' : JSON.stringify(body), {
      status: body === null ? 404 : 200,
      headers: { 'content-type': 'application/json' },
    })
  }) as typeof fetch
  React = await import('react')
  act = React.act
  ;({ createRoot } = await import('react-dom/client'))
  Onboarding = await import('../src/canvas/Onboarding.tsx')
  /* The windows loaded on demand, as the page has them once one was opened (`canvas/Windows.ts`): the test's own
     one tick after opening is then enough, and no run waits on how fast this machine reads that file. */
  await import('../src/canvas/Windows.ts')
  Look = await import('../src/host/appearanceStore.ts')
  Intro = await import('../src/canvas/Intro.tsx')
  Layouts = await import('../src/canvas/Layouts.tsx')
  Bar = await import('../src/canvas/Bar.tsx')
  Reel = await import('../src/canvas/KehikkoReel.tsx')
  Box = await import('../src/canvas/Container.tsx')
  Tour = await import('../src/canvas/Tour.ts')
  tour = await import('../src/host/tour.ts')
  onboarding = await import('../src/shared/onboarding.ts')
  onboardingClient = await import('../src/host/onboardingClient.ts')
  layouts = await import('../src/shared/layouts.ts')
  ;({ TooltipProvider } = await import('../src/components/ui/tooltip.tsx'))
})

afterAll(async () => {
  if (!inChild) return
  await GlobalRegistrator.unregister()
})

let unmount: (() => void) | null = null
let guides: Array<{ stop(): void }> = []
afterEach(() => {
  if (!inChild) return
  act(() => unmount?.())
  unmount = null
  /* What the page read once per load is read again by the next test's page. */
  forgetEveryRead()
  for (const one of guides) one.stop()
  guides = []
  document.body.innerHTML = ''
  asked = []
  answer = () => null
})

async function render(node: React.ReactNode) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => root.render(<TooltipProvider>{node}</TooltipProvider>))
  unmount = () => root.unmount()
  return { host, again: (next: React.ReactNode) => act(async () => root.render(<TooltipProvider>{next}</TooltipProvider>)) }
}

const settle = (ms = 80) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)))

async function press(element: Element | null) {
  if (!element) throw new Error('nothing to press')
  await act(async () => {
    ;(element as HTMLElement).click()
  })
}

async function openMenu(trigger: Element | null) {
  if (!trigger) throw new Error('no trigger')
  await act(async () => {
    trigger.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' }))
  })
  await settle()
}

async function escape() {
  await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  await settle()
}

const nothing = () => {}

/** A drawer that records what the guide would have drawn. */
function recorder() {
  const views: TourView[] = []
  return {
    views,
    get last(): TourView | null {
      return views.at(-1) ?? null
    },
    drawer: {
      show: (view: TourView) => void views.push(view),
      hide: nothing,
    },
  }
}

/** The fake host's onboarding row, changed by what the page posts. */
function remembering(start: Partial<OnboardingState> = {}) {
  let state: OnboardingState = { ...onboarding.NOT_STARTED, intro: onboarding.INTRO_VERSION, spaces: 'taught', ...start }
  answer = (url, method, body) => {
    if (url.startsWith('/host/onboarding')) {
      if (method === 'POST') state = onboarding.edited(state, body as never)
      return state
    }
    /* What a fresh host says: nobody was asked anything, and nothing asks any more (`agentSettings.ts`). */
    if (url.startsWith('/host/settings')) return { ok: true, settings: { asked: false }, status: {} }
    return null
  }
  return {
    get state() {
      return state
    },
  }
}

function host(props: Partial<Parameters<typeof Onboarding.OnboardingHost>[0]> = {}) {
  return (
    <Onboarding.OnboardingHost
      project={1}
      open={null}
      registered={new Map()}
      onMade={nothing}
      onFill={nothing}
      onInstalled={nothing}
      layout={false}
      {...props}
    />
  )
}

describe('the introduction', () => {
  if (!inChild) return

  test('opens by itself with the welcome, walks the pitch in order, and ends on Show me around', async () => {
    remembering({ intro: 0 })
    const rec = recorder()
    await render(
      <>
        <button data-tour="project">project</button>
        {host({ drawer: rec.drawer })}
      </>,
    )
    await settle()
    const dialog = () => document.querySelector('[data-intro]')
    /* Welcome first: what it is, before anything about how. */
    expect(Intro.INTRO_SLIDES[0]!.id).toBe('welcome')
    expect(Intro.INTRO_SLIDES[0]!.title).toBe('Welcome to Kehikot')
    expect(dialog()?.getAttribute('data-intro')).toBe('welcome')
    expect(dialog()?.textContent).toContain('Welcome to Kehikot')
    expect(Intro.INTRO_SLIDES.map((one) => one.id)).toEqual(['welcome', 'together', 'spaces', 'scope', 'containers', 'keep-working', 'ways', 'agents', 'inbox', 'modules', 'settings', 'yours'])
    expect(document.querySelectorAll('[data-intro-dot]')).toHaveLength(Intro.INTRO_SLIDES.length)
    /* It pitches; it does not explain controls — that is the tour's job. */
    const words = Intro.INTRO_SLIDES.map((one) => one.body).join(' ').toLowerCase()
    expect(words).not.toMatch(/drag|resize|from any corner|the gear/)
    /* Scope, as a term: what a module's content belongs to, its five names, and that it shows on the module. */
    const scoped = Intro.INTRO_SLIDES.find((one) => one.id === 'scope')!
    expect(scoped.title).toBe('Every module says what it belongs to')
    for (const name of ['This computer', 'Project', 'Space', 'Sub-space', 'Kehikko']) expect(scoped.body).toContain(name)
    expect(scoped.body).toContain('menu says its scope')
    /* The host names no module and no vendor (`module-agnostic-text.test.ts`). */
    expect(words).not.toMatch(/claude|codex|\/journey|\/factory|test runs|queue of heavy work/)
    for (const said of ['keep running', 'design, research, development, review, learning', 'put an agent module on a kehikko', 'agents message each other', 'skills for this kehikko', 'go to an agent’s question in its conversation', 'use inbox', 'two rows', nextChordSaid(onMac()).toLowerCase(), 'releases', 'private modules', 'your computer', 'your team']) {
      expect(words).toContain(said)
    }
    /* A module of your own: how one is made and where it is added. */
    expect(Intro.INTRO_SLIDES.find((one) => one.id === 'modules')?.body).toContain(
      'Need something that isn’t there? Ask your agent to build it with /kehikot-module, starting from the module template, and add it from My modules.',
    )
    for (const id of Intro.INTRO_SLIDES.slice(1).map((one) => one.id)) {
      await press(document.querySelector('[data-intro-next]'))
      if (id === 'modules') expect(dialog()?.textContent).toContain('add it from My modules')
      expect(dialog()?.getAttribute('data-intro')).toBe(id)
      expect(document.querySelector('[data-intro-picture]')).not.toBeNull()
    }
    expect(document.querySelector('[data-intro-tour]')?.textContent).toContain('Show me around')
    expect(document.querySelector('[data-intro-explore]')?.textContent).toContain('I’ll explore myself')
    await press(document.querySelector('[data-intro-tour]'))
    await settle(150)
    expect(asked.some((one) => one.method === 'POST' && one.url === '/host/onboarding' && (one.body as { intro?: string }).intro === 'seen')).toBe(true)
    /* "Show me around" started the tour, at the project. */
    expect(rec.last?.title).toBe('Pick a project to start')
  })

  test('the five ways turn in the picture; with reduced motion every picture stands still', async () => {
    const was = window.matchMedia
    remembering()
    try {
      window.matchMedia = ((query: string) => ({
        matches: query.includes('reduce'),
        media: query,
        addEventListener: nothing,
        removeEventListener: nothing,
      })) as never
      await render(host())
      await act(async () => onboardingClient.openIntro())
      expect(document.querySelector('[data-intro]')?.getAttribute('data-motion')).toBe('still')
      for (let i = 0; i < Intro.INTRO_SLIDES.findIndex((one) => one.id === 'ways'); i++) await press(document.querySelector('[data-intro-next]'))
      expect(document.querySelector('[data-intro]')?.getAttribute('data-intro')).toBe('ways')
      expect([...document.querySelectorAll('[data-way]')].map((one) => one.getAttribute('data-way'))).toEqual([...Intro.WAYS])
      /* The first way stands for all five when still. */
      expect(document.querySelector('[data-way="design"]')?.getAttribute('class')).toContain('ia-first')
    } finally {
      window.matchMedia = was
    }
    /* The stylesheet stills every picture both ways: the dialog's own mark, and the media query. */
    const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8')
    expect(css).toContain("[data-motion='still'] .intro-art *")
    const media = css.slice(css.lastIndexOf('@media (prefers-reduced-motion: reduce)'))
    expect(media).toContain('.intro-art *')
    expect(media).toContain('animation: none !important')
  })

  test('the close has a row of its own, above the picture, and never sits on it', async () => {
    remembering()
    await render(host())
    await act(async () => onboardingClient.openIntro())
    const close = document.querySelector('[data-intro-close]')!
    const top = document.querySelector('[data-intro-top]')!
    const art = document.querySelector('[data-intro-art]')!
    expect(top.contains(close)).toBe(true)
    expect(art.contains(close)).toBe(false)
    expect(top.contains(art)).toBe(false)
    /* The row comes first, the picture after it. */
    expect(top.compareDocumentPosition(art) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    /* The dialog's own corner ✕, absolutely placed over whatever is there, is not drawn as well. */
    expect([...document.querySelectorAll('[role="dialog"] .sr-only')].filter((one) => one.textContent === 'Close')).toHaveLength(0)
    await press(close)
    expect(document.querySelector('[data-intro]')).toBeNull()
  })

  test('does not open by itself once seen; Help opens it again; Skip closes it', async () => {
    remembering()
    await render(host())
    await settle()
    expect(document.querySelector('[data-intro]')).toBeNull()
    await act(async () => onboardingClient.openIntro())
    expect(document.querySelector('[data-intro]')?.getAttribute('data-intro')).toBe('welcome')
    await press(document.querySelector('[data-intro-skip]'))
    expect(document.querySelector('[data-intro]')).toBeNull()
  })

  test('waits for a window already open, and opens when it closes', async () => {
    remembering({ intro: 0 })
    const blocker = document.createElement('div')
    blocker.setAttribute('role', 'dialog')
    document.body.appendChild(blocker)
    await render(host())
    await settle()
    expect(document.querySelector('[data-intro]')).toBeNull()
    blocker.remove()
    await settle(400)
    expect(document.querySelector('[data-intro]')).not.toBeNull()
  })
})

describe('Introducing: Spaces', () => {
  if (!inChild) return

  const ALL_SET: Facts = { project: true, projects: 1, epic: true, parts: false, kehikko: true }
  const posted = () => asked.filter((one) => one.method === 'POST' && one.url === '/host/onboarding').map((one) => one.body as Record<string, unknown>)
  const shownId = () => document.querySelector('[data-intro]')?.getAttribute('data-intro') ?? null

  test('a person who used the app before gets the card by itself, once; Help keeps it at the head of the Introduction', async () => {
    const store = remembering({ intro: onboarding.INTRO_VERSION, spaces: 'unseen', tour: { step: null, paused: false, finished: true } })
    await render(host())
    await settle()
    expect(shownId()).toBe('spaces-news')
    const dialog = document.querySelector('[data-intro]')!
    expect(dialog.textContent).toContain('Introducing: Spaces')
    expect(dialog.textContent).toContain('Epics and parts are now spaces')
    expect(dialog.textContent).toContain('Nothing was lost')
    expect(dialog.textContent).toContain('breadcrumb in the bar')
    expect(document.querySelector('[data-intro-retake]')?.textContent).toContain('Retake the tour')
    /* The same picture as the introduction's Spaces slide. */
    for (const frame of ['before', 'tree', 'deeper', 'deepest', 'kehikko', 'breadcrumb']) expect(dialog.querySelector(`[data-spaces-frame="${frame}"]`)).not.toBeNull()
    /* Followed by the introduction itself. */
    expect(document.querySelectorAll('[data-intro-dot]')).toHaveLength(Intro.INTRO_SLIDES.length + 1)
    await press(document.querySelector('[data-intro-close]'))
    await settle()
    expect(shownId()).toBeNull()
    expect(posted().at(-1)).toEqual({ spaces: 'news' })
    expect(store.state.spaces).toBe('news')

    /* The next start: not by itself again. */
    act(() => unmount?.())
    forgetEveryRead()
    document.body.innerHTML = ''
    await render(host())
    await settle()
    expect(shownId()).toBeNull()
    /* Help → Introduction starts on it. */
    await act(async () => onboardingClient.openIntro())
    expect(shownId()).toBe('spaces-news')
  })

  test('a new user gets the introduction, which explains spaces with the same picture, and never the card', async () => {
    const store = remembering({ intro: 0, spaces: 'unseen' })
    await render(host())
    await settle()
    expect(shownId()).toBe('welcome')
    expect(document.querySelectorAll('[data-intro-dot]')).toHaveLength(Intro.INTRO_SLIDES.length)
    expect(document.body.textContent).not.toContain('Introducing: Spaces')
    const spaces = Intro.INTRO_SLIDES.find((one) => one.id === 'spaces')!
    expect(spaces.body).toContain('a space can hold spaces of its own')
    expect(spaces.body).toContain('breadcrumb')
    /* How spaces work, not what changed. */
    expect(spaces.body.toLowerCase()).not.toMatch(/\bepics?\b|\bparts?\b|now|changed|used to/)
    await press(document.querySelector('[data-intro-next]'))
    await press(document.querySelector('[data-intro-next]'))
    expect(shownId()).toBe('spaces')
    expect(document.querySelector('[data-spaces-frame="tree"]')).not.toBeNull()
    /* No slide of the introduction says epic or part any more. */
    for (const one of Intro.INTRO_SLIDES) expect(`${one.title} ${one.body}`).not.toMatch(/\bepics?\b|\bparts?\b/i)
    await press(document.querySelector('[data-intro-close]'))
    await settle()
    expect(posted().at(-1)).toEqual({ intro: 'seen', spaces: 'taught' })
    expect(store.state.spaces).toBe('taught')
    await act(async () => onboardingClient.openIntro())
    expect(shownId()).toBe('welcome')
    expect(onboarding.spacesDue(store.state)).toBe(false)
  })

  test('Retake the tour closes the card and starts the tour', async () => {
    remembering({ intro: 2, spaces: 'unseen' })
    const rec = recorder()
    await render(
      <>
        <button data-tour="project">p</button>
        <button data-tour="space">s</button>
        {host({ drawer: rec.drawer, facts: ALL_SET })}
      </>,
    )
    await settle()
    expect(shownId()).toBe('spaces-news')
    await press(document.querySelector('[data-intro-retake]'))
    await settle(150)
    expect(shownId()).toBeNull()
    expect(posted()).toContainEqual({ intro: 'seen', spaces: 'news' })
    /* From the first thing not done: for someone set up, the bar — then the breadcrumb. */
    expect(rec.last?.title).toBe('Your projects')
    rec.last!.onNext()
    expect(rec.last?.title).toBe('Where you are')
  })

  test('the tour says space, never epic or part', () => {
    const facts: Facts[] = [tour.NO_FACTS, { ...ALL_SET, parts: true }]
    const said = tour.TOUR_STEPS.flatMap((step) => step.frames.flatMap((frame) => facts.map((one) => `${frame.title} ${tour.bodyOf(frame, one)} ${step.pass ?? ''}`)))
    expect(said.length).toBeGreaterThan(tour.TOUR_STEPS.length)
    for (const one of said) expect(one).not.toMatch(/\bepics?\b|\bparts?\b/i)
    expect(said.join(' ')).toContain('space')
    for (const words of [tour.PAUSED, tour.EXPLORING]) expect(`${words.title} ${words.body}`).not.toMatch(/\bepics?\b|\bparts?\b/i)
  })

  test('with reduced motion the spaces picture stands at its last frame', async () => {
    const was = window.matchMedia
    remembering({ intro: 3, spaces: 'unseen' })
    try {
      window.matchMedia = ((query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: nothing, removeEventListener: nothing })) as never
      await render(host())
      await settle()
      expect(shownId()).toBe('spaces-news')
      expect(document.querySelector('[data-intro]')?.getAttribute('data-motion')).toBe('still')
    } finally {
      window.matchMedia = was
    }
    /* Each part's own style is the final frame: no "before", the tree, the kehikko in its space, the breadcrumb. */
    const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8')
    const rule = (name: string) => css.slice(css.indexOf(`.intro-art .${name} {`), css.indexOf('}', css.indexOf(`.intro-art .${name} {`)))
    expect(rule('ia-sp-old')).toContain('opacity: 0')
    for (const name of ['ia-sp-tree', 'ia-sp-deep', 'ia-sp-deeper', 'ia-sp-card', 'ia-sp-crumb']) {
      expect(rule(name)).toContain('animation: ia-sp-')
      expect(rule(name)).not.toMatch(/opacity: 0|transform/)
    }
    /* Loopable, about nine seconds. */
    expect(rule('ia-sp-card')).toContain('9s ease-in-out infinite')
    expect(css).toContain("[data-motion='still'] .intro-art *")
  })
})

describe('the help menu', () => {
  if (!inChild) return

  test('the introduction, the tour, What’s new and Feedback, Continue only while paused, and no layouts', async () => {
    const { HelpMenu } = await import('../src/canvas/Help.tsx')
    let state: OnboardingState = { intro: 2, spaces: 'news', tour: { step: null, paused: false, finished: false } }
    await render(<HelpMenu read={async () => state} />)
    const items = () => [...document.querySelectorAll('[data-help]')].map((one) => one.getAttribute('data-help'))
    await openMenu(document.querySelector('[data-tour="help"]'))
    expect(items()).toEqual(['intro', 'restart', 'notes', 'feedback'])
    expect(document.querySelector('[data-help="restart"]')?.textContent).toBe('Take the tour')
    expect(document.querySelector('[data-help-menu]')?.textContent?.toLowerCase()).not.toContain('layout')
    await escape()

    state = { intro: 2, spaces: 'news', tour: { step: 'space', paused: true, finished: false } }
    await openMenu(document.querySelector('[data-tour="help"]'))
    expect(items()).toEqual(['intro', 'continue', 'restart', 'notes', 'feedback'])
    expect(document.querySelector('[data-help="continue"]')?.textContent).toContain('Continue tour')
    expect(document.querySelector('[data-help="restart"]')?.textContent).toBe('Restart tour')
  })
})

/** A page with the tour's controls on it, built by hand: what each step points at. */
function page(...extra: string[]) {
  document.body.innerHTML = `
    <div id="bar">
      <button data-tour="project">p</button>
      <button data-tour="space">space</button>
      <button data-tour="kehikko">k</button>
      <button data-tour="pinned">pinned</button>
      <button data-tour="pin">pin</button>
      <button data-tour="modules">modules</button>
      <button data-inbox-count>inbox</button>
      <button data-tour="updates">u</button>
      <button data-tour="settings">s</button>
      <button data-tour="help">?</button>
    </div>
    ${extra.join('\n')}`
}

function add(html: string): HTMLElement {
  const holder = document.createElement('div')
  holder.innerHTML = html
  const element = holder.firstElementChild as HTMLElement
  document.body.appendChild(element)
  return element
}

const CONTAINER =
  '<div class="react-grid-item"><div data-module="kehikot.paper"><header class="container-grip">h<button data-menu="frame">f</button><span data-header-menus>m</span><button data-tour="fold">v</button></header></div>' +
  ['nw', 'ne', 'sw', 'se'].map((c) => `<span class="react-resizable-handle react-resizable-handle-${c} corner-handle"></span>`).join('') +
  '</div>'

function guide(facts: Facts) {
  const rec = recorder()
  const said = { steps: [] as string[], paused: [] as string[], finished: 0 }
  const one = new Tour.Guide({
    facts: () => facts,
    onStep: (step) => said.steps.push(step),
    onPause: (step) => said.paused.push(step),
    onFinish: () => (said.finished += 1),
    drawer: rec.drawer,
    layout: false,
    patience: 0,
    settle: 5,
  })
  guides.push(one)
  return { one, rec, said }
}

/** The stops an existing user (a project, a space and a kehikko) is walked through, in order, with everything on screen. */
const EXISTING_USER = [
  'project-bar',
  'space-bar',
  'sub-space-bar',
  'kehikko-bar',
  'kehikko-skills',
  'pinned',
  'modules',
  'header',
  'fold',
  'frame',
  'menus',
  'corners',
  'inbox',
  'updates',
  'settings',
  'help',
]

const tick = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms))

/** The bar's spaces, for the renders of the whole bar: one space with one inside it, standing in the first. */
const SPACES = {
  tree: [{ id: 'one', name: 'One', children: [{ id: 'a', name: 'A', children: [] }] }],
  here: { path: [{ id: 'one', name: 'One' }], picked: [] } as never,
  all: false,
  onPick: () => {},
  onPickAll: () => {},
  onEdit: async () => ({ outcome: 'changed', why: '', path: null }),
  store: null,
}

/** Back, forward and reload, with nowhere to go. */
const NAV = { back: nothing, forward: nothing, canBack: false, canForward: false, onReload: nothing, canReload: false }

describe('the tour waits for the person', () => {
  if (!inChild) return

  test('the project, the space, a space inside it and the kehikko each move on only when done, following the menus as they open', async () => {
    page()
    const facts = { ...tour.NO_FACTS }
    const { one, rec, said } = guide(facts)
    one.start(null)
    expect(one.step).toBe('project')
    expect(rec.last).toMatchObject({ title: 'Pick a project to start', mode: 'wait', gotThis: true })
    /* Nothing to press past it: it waits for a project. */
    expect(rec.last?.next).toBeUndefined()
    one.refresh()
    await tick()
    expect(one.step).toBe('project')

    /* The menu opens: the tour points into it. */
    const item = add('<div role="menuitem" data-tour="add-project">add a project…</div>')
    await tick()
    expect(rec.last?.title).toBe('Add your project')
    expect(rec.last?.body).toContain('add a project…')
    /* The folder chooser opens: into that. */
    item.remove()
    const chooser = add('<div role="dialog"><button data-tour="add-folder">add this folder</button></div>')
    await tick()
    expect(rec.last?.title).toBe('Choose its folder')
    chooser.remove()

    facts.project = true
    one.refresh()
    await tick()
    expect(one.step).toBe('space')
    expect(rec.last).toMatchObject({ title: 'Create your first space', next: 'Skip for now' })
    const form = add('<div data-tour="space-form">new space</div>')
    await tick()
    expect(rec.last?.title).toBe('Name your space')
    form.remove()
    facts.epic = true
    one.refresh()
    await tick()
    expect(one.step).toBe('sub-space')
    expect(rec.last?.next).toBe('Next')
    rec.last!.onNext()
    expect(one.step).toBe('kehikko')
    expect(rec.last?.title).toBe('Your kehikot live here')
    expect(rec.last?.next).toBeUndefined()
    const menu = add('<div role="menuitem" data-tour="new-kehikko">new kehikko…</div>')
    await tick()
    expect(rec.last?.title).toBe('Create your first kehikko')
    menu.remove()
    const picker = add('<div role="dialog"><button data-layout-create>Create kehikko</button></div>')
    await tick()
    expect(rec.last?.body).toContain('Design, Research, Development, Review or Learning')
    /* An empty kehikko made is not a kehikko made: still waiting. */
    one.refresh()
    await tick()
    expect(one.step).toBe('kehikko')

    picker.remove()
    add(CONTAINER)
    facts.kehikko = true
    one.refresh()
    await tick()
    expect(one.step).toBe('project-bar')
    expect(rec.last).toMatchObject({ mode: 'show', next: 'Next', back: false })
    expect(said.steps).toEqual(['project', 'space', 'sub-space', 'kehikko', 'project-bar'])
  })

  test('the explanations: Next and Back over what is on screen, Done finishes', async () => {
    page(CONTAINER)
    const { one, rec, said } = guide({ project: true, projects: 1, epic: true, parts: false, kehikko: true })
    one.start(null)
    const ids = () => rec.views.map((view) => view.key.split(':')[0])
    expect(one.step).toBe('project-bar')
    for (let i = 0; i < EXISTING_USER.length - 1; i++) rec.last!.onNext()
    expect(ids()).toEqual(EXISTING_USER)
    expect(rec.last).toMatchObject({ next: 'Done', progress: `${EXISTING_USER.length} of ${EXISTING_USER.length}`, back: true })
    rec.last!.onBack()
    expect(one.step).toBe('settings')
    rec.last!.onNext()
    rec.last!.onNext()
    expect(said.finished).toBe(1)
    expect(one.running).toBe('idle')
  })

  test('skips what is done: everything done is the explanations only; a project and a space start at a space inside it', async () => {
    page(CONTAINER)
    const all = guide({ project: true, projects: 2, epic: true, parts: false, kehikko: true })
    all.one.start(null)
    expect(all.one.step).toBe('project-bar')
    all.one.stop()

    const some = guide({ project: true, projects: 1, epic: true, parts: false, kehikko: false })
    some.one.start(null)
    expect(some.one.step).toBe('sub-space')
    some.one.stop()

    const none = guide({ project: true, projects: 1, epic: false, parts: false, kehikko: false })
    none.one.start(null)
    expect(none.one.step).toBe('space')
    /* With projects to pick from, the menu's words say so. */
    expect(tour.bodyOf(tour.TOUR_STEPS[0]!.frames[1]!, { ...tour.NO_FACTS, projects: 3 })).toContain('Pick one of your projects')
  })

  test('“I’ve got this” pauses where it is and points at Help; Escape does the same; Continue picks up at that step', async () => {
    page()
    const facts = { project: true, projects: 1, epic: false, parts: false, kehikko: false }
    const { one, rec, said } = guide(facts)
    one.start(null)
    expect(one.step).toBe('space')
    rec.last!.onPause()
    expect(said.paused).toEqual(['space'])
    expect(rec.last).toMatchObject({ title: 'Tour paused!', gotThis: false, next: 'Got it' })
    expect(rec.last?.body).toBe('If you’d like to continue where you left off, open the Help menu and click Continue tour.')
    expect(rec.last?.element.getAttribute('data-tour')).toBe('help')
    /* Help opened: the note has done its job. */
    const help = add('<div data-help-menu role="menu"></div>')
    await tick()
    expect(one.running).toBe('idle')
    help.remove()

    /* Continue: the same step. */
    one.start('space')
    expect(one.step).toBe('space')
    expect(rec.last?.title).toBe('Create your first space')
    /* Escape pauses the same way — unless a menu or window is open, which Escape is closing. */
    const menu = add('<div role="menu"></div>')
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(said.paused).toEqual(['space'])
    menu.remove()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(said.paused).toEqual(['space', 'space'])
    expect(rec.last?.title).toBe('Tour paused!')

    /* Restart: from the first thing not done. */
    facts.epic = true
    one.start(null)
    expect(one.step).toBe('sub-space')
  })

  test('drawn by driver.js: every step has the “I’ve got this” box, and ticking it pauses', async () => {
    page()
    const facts = { ...tour.NO_FACTS }
    const paused: string[] = []
    const one = new Tour.Guide({ facts: () => facts, onStep: nothing, onPause: (step) => paused.push(step), onFinish: nothing, layout: false, settle: 5 })
    guides.push(one)
    one.start(null)
    await tick(50)
    const popover = document.querySelector('.driver-popover.kehikot-tour')
    expect(popover?.textContent).toContain('Pick a project to start')
    expect(document.documentElement.dataset.tourMode).toBe('wait')
    /* Waiting: the page stays usable. */
    expect(document.body.classList.contains('driver-active')).toBe(false)
    const box = popover?.querySelector<HTMLInputElement>('[data-tour-got-this]')
    expect(box?.closest('label')?.textContent).toBe(tour.GOT_THIS)
    box!.checked = true
    box!.dispatchEvent(new Event('change'))
    expect(paused).toEqual(['project'])
    await tick(50)
    expect(document.querySelector('.driver-popover.kehikot-tour')?.textContent).toContain('Tour paused!')
    one.stop()
    expect(document.documentElement.dataset.tourMode).toBeUndefined()
  })
})

describe('the tour in the app', () => {
  if (!inChild) return

  function controls(facts: Facts, drawer: ReturnType<typeof recorder>['drawer']) {
    return (
      <>
        <button data-tour="project">p</button>
        <button data-tour="space">space</button>
        <button data-tour="kehikko">k</button>
        <button data-tour="help">?</button>
        {host({ drawer, facts })}
      </>
    )
  }

  test('remembers each step, the pause and its step; Continue tour picks it up there; Restart starts from the first undone', async () => {
    const store = remembering()
    const rec = recorder()
    const facts = { project: true, projects: 1, epic: false, parts: false, kehikko: false }
    const { again } = await render(controls(facts, rec.drawer))
    await settle()
    await act(async () => onboardingClient.openTour('over'))
    await settle()
    expect(store.state.tour).toEqual({ step: 'space', paused: false, finished: false })
    /* The space is made: the app's facts move, the tour with them. */
    await again(controls({ ...facts, epic: true }, rec.drawer))
    await settle()
    expect(store.state.tour.step).toBe('sub-space')
    await act(async () => rec.last!.onPause())
    await settle()
    expect(store.state.tour).toEqual({ step: 'sub-space', paused: true, finished: false })
    expect(rec.last?.title).toBe('Tour paused!')
    await act(async () => onboardingClient.openTour('resume'))
    await settle()
    expect(rec.last?.title).toBe('Spaces hold spaces — if you like')
    expect(store.state.tour).toEqual({ step: 'sub-space', paused: false, finished: false })
    await act(async () => onboardingClient.openTour('over'))
    await settle()
    expect(store.state.tour.step).toBe('sub-space')
  })

  test('a tour left running picks up by itself when the page comes back', async () => {
    remembering({ tour: { step: 'kehikko', paused: false, finished: false } })
    const rec = recorder()
    await render(
      <>
        <button data-tour="kehikko">k</button>
        {host({ drawer: rec.drawer, facts: { project: true, projects: 1, epic: true, parts: false, kehikko: false } })}
      </>,
    )
    await settle(150)
    expect(rec.last?.title).toBe('Your kehikot live here')
  })

  test('every step’s control is found in the bar and a container as they are drawn', async () => {
    const presence = { id: 'kehikot.paper', at: 'http://127.0.0.1:7870', condition: 'ready', reached: true, name: 'Paper', line: '' } as never
    const canvas = { id: 1, key: 'k', name: 'writing', project: 1, placements: [] } as never
    const project = { id: 1, name: 'proj', path: '/p', epics: true } as never
    await render(
      <>
        <Reel.KehikkoFooter canvases={[canvas]} open={canvas} onOpen={nothing} onCreate={nothing} onDelete={nothing} />
        <Bar.Bar
          registry={{ presences: [] } as never}
          open={canvas}
          placed={[]}
          subject={{ epic: 'one', project } as never}
          projects={[project]}
          project={project}
          onProject={nothing}
          onAddProject={nothing}
          onShareProject={nothing}
          onForgetProject={nothing}
          spaces={SPACES}
          onPlace={nothing}
          onUnplace={nothing}
          pinned={{ places: [], here: null, canPin: true, onGo: nothing, onUnpin: nothing, onRepin: nothing, onOrder: nothing, onToggle: nothing, onOpen: nothing }}
          onTools={nothing}
          trouble={null}
          onLookAgain={nothing}
          looking={false}
          nav={NAV}
          inbox={{
            look: { number: null, attention: false, label: 'Inbox — nothing needs you' },
            module: null,
            placedHere: false,
            onFocusInbox: nothing,
            open: false,
            onOpenChange: nothing,
            offer: null,
            items: [],
            colour: true,
            onColour: nothing,
          }}
        />
        <div className="react-grid-item">
          <Box.Container
            presence={presence}
            showing={{ kind: 'page' } as never}
            fault={null}
            body={nothing}
            grow={false}
            onGrow={nothing}
            pinned={false}
            onPin={nothing}
            collapsed={false}
            onCollapse={nothing}
            header={[{ kind: 'run', id: 'compile', label: 'Compile' }] as never}
            filters={[]}
            chosen={{}}
            onChoose={nothing}
            onEverything={nothing}
            clear={null}
            onClear={nothing}
            refresh={undefined}
            refreshEvery={null}
            onRefresh={nothing}
            onRefreshEvery={nothing}
            selected={false}
            onSelect={nothing}
            onPrompts={nothing}
            onTools={nothing}
            onStarted={nothing}
            onRemove={nothing}
            kehikko="writing"
            space={null}
            scope={scopeOfContainer({ modes: [{ id: 'paper', scope: 'epic', scopeSays: 'the open epic’s paper' }] }, null)}
          />
        </div>
      </>,
    )
    await settle()
    /* The controls themselves: each waiting step's last frame, and every explanation. */
    /* The corner handles belong to the grid, not the container: stand one in. */
    const example = tour.pickExample(document, false)!
    example.setAttribute(tour.EXAMPLE_ATTR, '')
    example.insertAdjacentHTML('beforeend', '<span class="react-resizable-handle react-resizable-handle-se corner-handle"></span>')
    for (const step of tour.TOUR_STEPS) {
      const frame = step.frames.at(-1)!
      expect([step.id, tour.resolveFrame(frame, document, false) !== null]).toEqual([step.id, true])
    }
    expect(tour.resolveFrame(tour.TOUR_STEPS.find((one) => one.id === 'settings')!.frames[0]!, document, false)?.getAttribute('aria-label')).toBe('Settings')
    /* Inside the menus: opened, each has the item the tour points at. */
    await openMenu(document.querySelector('[data-tour="project"]'))
    expect(document.querySelector('[data-tour="add-project"]')?.textContent).toContain('add a project…')
    await escape()
    /* Where you are opens the space picker: its tree, + on a row for a space inside it, and new space… for one at the top. */
    await press(document.querySelector('[data-tour="space"]'))
    await settle()
    expect(document.querySelector('[data-tour="space-add"]')).not.toBeNull()
    expect(document.querySelector('[data-tour="new-space"]')?.textContent).toContain('new space…')
    await press(document.querySelector('[data-tour="new-space"]'))
    expect(document.querySelector('[data-tour="space-form"]')).not.toBeNull()
    await escape()
    await escape()
    await openMenu(document.querySelector('[data-tour="kehikko"]'))
    expect(document.querySelector('[data-tour="new-kehikko"]')?.textContent).toContain('new kehikko…')
  })

  test('every top-bar stop has its own control in the bar, in the bar’s order, and gives way gracefully when one is hidden', async () => {
    const project = { id: 1, name: 'proj', path: '/p', epics: true } as never
    const canvas = { id: 1, key: 'k', name: 'writing', project: 1, placements: [] } as never
    await render(
      <Bar.Bar
        registry={{ presences: [] } as never}
        open={canvas}
        placed={[]}
        subject={{ epic: 'one', project } as never}
        projects={[project]}
        project={project}
        onProject={nothing}
        onAddProject={nothing}
        onShareProject={nothing}
        onForgetProject={nothing}
        spaces={SPACES}
        onPlace={nothing}
        onUnplace={nothing}
        pinned={{ places: [], here: null, canPin: true, onGo: nothing, onUnpin: nothing, onRepin: nothing, onOrder: nothing, onToggle: nothing, onOpen: nothing }}
        onTools={nothing}
        trouble={null}
        onLookAgain={nothing}
        looking={false}
        nav={NAV}
      />,
    )
    await settle()
    const bar = document.querySelector('[data-testid="bar"]')!
    /* The kehikko is not a stop of the bar: it is the footer's reel (`KehikkoReel.tsx`). */
    expect(tour.resolveFrame(tour.TOUR_STEPS.find((one) => one.id === 'kehikko-bar')!.frames[0]!, bar, false)).toBeNull()
    const stops = ['project-bar', 'space-bar', 'pinned', 'settings', 'modules']
    /* Spaces inside spaces points at the + in the open picker, and at the breadcrumb while it is closed. */
    expect(tour.resolveFrame(tour.TOUR_STEPS.find((one) => one.id === 'sub-space-bar')!.frames[0]!, bar, false)?.getAttribute('data-tour')).toBe('space')
    const found = stops.map((id) => tour.resolveFrame(tour.TOUR_STEPS.find((one) => one.id === id)!.frames[0]!, bar, false))
    expect(found.every((element) => element !== null)).toBe(true)
    /* Left to right, as the bar draws them (the tour takes the modules button right after Pinned: it is the way in to everything else). */
    const all = [...bar.querySelectorAll('*')]
    const at = found.map((element) => all.indexOf(element!))
    expect(at).toEqual([...at].sort((a, b) => a - b))
    expect(new Set(at).size).toBe(stops.length)
    /* The Headers button and the light/dark button are gone: both are Settings › Appearance now. */
    expect(bar.querySelector('[data-tour="focus"], [data-tour="theme"]')).toBeNull()
    expect([...bar.querySelectorAll('button')].some((one) => /^Headers|switch to (light|dark)/.test(one.getAttribute('aria-label') ?? ''))).toBe(false)
    /* The pin button is a control of its own, beside the menu. */
    expect(bar.querySelector('[data-tour="pin"]')).not.toBeNull()
    /* Narrow: none of them is inside what the bar lets go of under 480 pixels; the labels go, the controls stay. */
    for (const element of found) expect(element!.closest('[class*="max-[480px]:hidden"]')).toBeNull()
    /* A control the window cannot draw is left out, not pointed at and not a crash. */
    /* With nothing pinned there is no menu: the step points at the Pin button. */
    expect(bar.querySelector('[data-tour="pinned"]')).toBeNull()
    bar.querySelector<HTMLElement>('[data-tour="pin"]')!.style.display = 'none'
    expect(tour.resolveFrame(tour.TOUR_STEPS.find((one) => one.id === 'pinned')!.frames[0]!, bar, false)).toBeNull()
    expect(tour.shownExplanations(document, false)).not.toContain(tour.stepIndex('pinned'))
    expect(tour.shownExplanations(document, false)).toContain(tour.stepIndex('modules'))
  })

  test('is drawn in the app’s own tokens, and waits without dimming or switching the page off', async () => {
    const source = readFileSync(new URL('../src/canvas/Tour.ts', import.meta.url), 'utf8')
    expect(source).toContain('popoverClass: TOUR_CLASS')
    expect(tour.TOUR_CLASS).toBe('kehikot-tour')
    const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8')
    expect(css).toContain("@import 'driver.js/dist/driver.css'")
    const block = css.slice(css.indexOf('.driver-popover.kehikot-tour {'))
    for (const token of ['var(--popover)', 'var(--popover-foreground)', 'var(--border)', 'var(--radius)', 'font-family: inherit']) {
      expect(block).toContain(token)
    }
    expect(css).toContain("html[data-tour-mode='wait'] .driver-overlay")
    /* Pinned exactly. */
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
    expect(pkg.dependencies['driver.js']).toMatch(/^\d+\.\d+\.\d+$/)
  })
})

describe('the layout picker', () => {
  if (!inChild) return

  test('offers the five ways first, says what a layout would install, and installs only on that press', async () => {
    const used: Array<{ id: string; install: string[] }> = []
    const shelves = {
      builtIn: [...layouts.BUILT_IN_LAYOUTS],
      project: [{ id: 'team', from: 'project' as const, name: 'Team', summary: '', containers: [{ module: 'acme.secret', x: 0, y: 0, w: 4, h: 4 }] }],
      mine: [],
      trouble: [],
    }
    await render(
      <Layouts.LayoutPicker
        open
        onOpenChange={nothing}
        mode="new"
        project={1}
        registered={new Map([['kehikot.claude', 'Claude']])}
        load={async () => shelves}
        loadOfficial={async () => [{ id: 'kehikot.references', name: 'References', installed: false }]}
        onUse={async (layout, _available, install) => {
          used.push({ id: layout.id, install })
          return null
        }}
      />,
    )
    await settle()
    const suggested = document.querySelector('[data-tour="layouts-suggested"]')!
    expect([...suggested.querySelectorAll('[data-layout-card]')].map((one) => one.getAttribute('data-layout-card'))).toEqual([
      'builtin:blank',
      'builtin:design',
      'builtin:research',
      'builtin:development',
      'builtin:review',
      'builtin:learning',
      'builtin:write-a-paper',
      'builtin:plan-an-epic',
      'builtin:start-simple',
    ])
    const card = (id: string) => document.querySelector(`[data-layout-card="${id}"]`)
    /* Each with its picture and its one line. */
    for (const id of ['design', 'research', 'development', 'review', 'learning']) {
      expect(card(`builtin:${id}`)?.querySelector('[data-layout-preview]')).not.toBeNull()
    }
    expect(card('builtin:design')?.textContent).toContain('Map if installed')
    expect(card('builtin:blank')?.getAttribute('aria-pressed')).toBe('true')
    expect(card('builtin:start-simple')?.querySelector('[data-layout-availability]')?.textContent).toBe('will install References')
    expect(card('project:team')?.querySelector('[data-layout-availability]')?.textContent).toBe('not available: acme.secret')

    await press(card('builtin:start-simple'))
    await press(document.querySelector('[data-layout-create]'))
    /* Asked, not done. */
    expect(document.querySelector('[data-layout-confirm]')?.textContent).toContain('References')
    expect(used).toEqual([])
    await press(document.querySelector('[data-layout-install]'))
    expect(used).toEqual([{ id: 'start-simple', install: ['kehikot.references'] }])

    /* "Create without them" makes it with nothing installed. */
    await press(card('builtin:start-simple'))
    await press(document.querySelector('[data-layout-create]'))
    await press(document.querySelector('[data-layout-without]'))
    expect(used.at(-1)).toEqual({ id: 'start-simple', install: [] })
    /* A host never asked to install anything by itself. */
    expect(asked.filter((one) => one.url.includes('/install'))).toEqual([])
  })

  test('the picture names each module where it sits: its icon and name in its rectangle, no separate list; the blank one shows Kehikko\'s mark', async () => {
    const long = 'unbreakablemodulenamewithoutanyseparatorsatallinit'
    const two = {
      id: 'two',
      from: 'builtin' as const,
      name: 'Two',
      summary: '',
      containers: [
        { module: 'kehikot.a', x: 0, y: 0, w: 6, h: 56 },
        { module: 'kehikot.long', x: 6, y: 0, w: 6, h: 56 },
      ],
    }
    await render(
      <Layouts.LayoutPicker
        open
        onOpenChange={nothing}
        mode="new"
        project={1}
        registered={new Map()}
        load={async () => ({ builtIn: [two], project: [], mine: [], trouble: [] })}
        loadOfficial={async () => [
          { id: 'kehikot.a', name: 'Alpha', installed: true },
          { id: 'kehikot.long', name: long, installed: true },
        ]}
        onUse={async () => null}
      />,
    )
    await settle()
    const card = (id: string) => document.querySelector(`[data-layout-card="builtin:${id}"]`)!
    const spots = (id: string) => [...card(id).querySelectorAll('[data-preview-module]')]

    /* Each rectangle holds its module's icon and its name. */
    expect(spots('two').map((el) => el.querySelector('.truncate')?.textContent)).toEqual(['Alpha', long])
    for (const spot of spots('two')) expect(spot.querySelector('svg')).not.toBeNull()
    /* A name is cut with an ellipsis and says itself in full. */
    expect(spots('two')[1]!.getAttribute('title')).toBe(long)
    /* The list under the description is gone. */
    expect(card('two').querySelector('[data-layout-chips]')).toBeNull()
    expect(card('two').querySelector('[data-layout-more]')).toBeNull()
    /* Blank: no rectangles, Kehikko's own mark in the middle. */
    expect(spots('blank')).toEqual([])
    expect(card('blank').querySelector('[data-layout-preview] .kehikko-mark')).not.toBeNull()
  })
})

const ALL_DONE: Facts = { project: true, projects: 1, epic: true, parts: false, kehikko: true }
const HIDDEN = () => Look.appearance.get().rows !== 'always' && !document.documentElement.classList.contains('tour-rows')
const stepOf = (rec: ReturnType<typeof recorder>) => rec.last?.key.split(':')[0]

describe('the tour and container headers', () => {
  if (!inChild) return

  /* A cookie jar that records every write (a blank page has none of its own). */
  const writes: string[] = []
  let jar = ''
  beforeAll(() => {
    Object.defineProperty(document, 'cookie', {
      configurable: true,
      get: () => jar,
      set: (value: string) => {
        writes.push(value)
        jar = value.split(';')[0]!
      },
    })
  })
  /* Settings › Appearance says headers reveal on hover: hidden until then. */
  const hide = () => {
    Look.appearance.set({ ...Look.appearance.get(), rows: 'hover' })
    jar = ''
    writes.length = 0
  }
  afterEach(() => {
    Look.appearance.set({ ...Look.appearance.get(), rows: 'always' })
    document.documentElement.classList.remove('tour-rows')
    jar = ''
    writes.length = 0
  })

  test('hidden headers are shown for the header stops, put back on leaving, pausing and finishing — and never written down', async () => {
    page(CONTAINER)
    hide()
    {
      const { one, rec } = guide(ALL_DONE)
      one.start('header')
      expect(stepOf(rec)).toBe('header')
      expect(HIDDEN()).toBe(false)
      expect(rec.last?.note).toBe(tour.HEADERS_NOTE)
      rec.last!.onNext()
      expect(stepOf(rec)).toBe('fold')
      rec.last!.onNext()
      expect(stepOf(rec)).toBe('frame')
      expect(HIDDEN()).toBe(false)
      expect(rec.last?.note).toBeUndefined()
      rec.last!.onNext()
      rec.last!.onNext()
      expect(stepOf(rec)).toBe('corners')
      expect(HIDDEN()).toBe(true)
      rec.last!.onBack()
      expect(stepOf(rec)).toBe('menus')
      expect(HIDDEN()).toBe(false)
      /* Pausing. */
      one.pause()
      expect(HIDDEN()).toBe(true)
      /* Finishing. */
      one.start('header')
      expect(HIDDEN()).toBe(false)
      for (let i = 0; i < EXISTING_USER.length - 1 - EXISTING_USER.indexOf('header'); i++) rec.last!.onNext()
      expect(HIDDEN()).toBe(true)
      rec.last!.onNext()
      expect(one.running).toBe('idle')
      expect(HIDDEN()).toBe(true)
      /* Stopping (the page going), and the page unloading. */
      one.start('header')
      expect(HIDDEN()).toBe(false)
      one.stop()
      expect(HIDDEN()).toBe(true)
      one.start('header')
      window.dispatchEvent(new Event('pagehide'))
      expect(HIDDEN()).toBe(true)
      one.stop()
      expect(writes).toEqual([])
      expect(Look.appearance.get().rows).toBe('hover')
    }
  })

  test('headers that were already shown are left alone and the stop says nothing about them', () => {
    page(CONTAINER)
    const { one, rec } = guide(ALL_DONE)
    one.start(null)
    expect(HIDDEN()).toBe(false)
    expect(rec.last?.note).toBeUndefined()
    one.stop()
    expect(HIDDEN()).toBe(false)
  })

  test('a container off screen is scrolled into view, and the one with menus is the example', () => {
    page(
      '<div class="react-grid-item" id="bare"><div data-module="a"><header class="container-grip">a<button data-menu="frame">f</button></header></div></div>',
      '<div class="react-grid-item" id="menus"><div data-module="b"><header class="container-grip">b<button data-menu="frame">f</button><span data-header-menus>m</span></header></div></div>',
      '<div class="react-grid-item" id="folded"><div data-module="c"><div class="container-reveal" data-collapsed="true"><header class="container-grip" data-dense="true">c<button data-menu="frame">f</button><span data-header-menus>m</span></header></div></div></div>',
    )
    const menus = document.getElementById('menus')!
    let scrolled = 0
    let top = 5000
    menus.getBoundingClientRect = () => ({ top, bottom: top + 200, left: 10, right: 300, width: 290, height: 200, x: 10, y: top, toJSON() {} }) as DOMRect
    menus.scrollIntoView = () => {
      scrolled += 1
      top = 20
    }
    const { one, rec } = guide(ALL_DONE)
    one.start('header')
    expect(menus.hasAttribute('data-tour-example')).toBe(true)
    expect(document.getElementById('bare')!.hasAttribute('data-tour-example')).toBe(false)
    expect(document.getElementById('folded')!.hasAttribute('data-tour-example')).toBe(false)
    expect(scrolled).toBe(1)
    expect(rec.last?.element.closest('.react-grid-item')).toBe(menus)
    one.stop()
    expect(menus.hasAttribute('data-tour-example')).toBe(false)
  })

  test('with no unfolded container the header, Container, menus and corner stops are left out, and the headers stay as they were', () => {
    page('<div class="react-grid-item"><div data-module="c"><div class="container-reveal" data-collapsed="true"><header class="container-grip" data-dense="true">c<button data-menu="frame">f</button></header></div></div></div>')
    hide()
    const { one, rec } = guide(ALL_DONE)
    one.start(null)
    expect(rec.views.map((view) => view.key.split(':')[0])).not.toContain('header')
    expect(rec.views.map((view) => view.key.split(':')[0])[0]).toBe('project-bar')
    expect(HIDDEN()).toBe(true)
    expect(tour.pickExample(document, false)).toBeNull()
  })

  test('the corner stop anchors on one corner and lights all four of the example only while it stands', async () => {
    page(CONTAINER)
    const drawn = new Tour.Guide({ facts: () => ALL_DONE, onStep: nothing, onPause: nothing, onFinish: nothing, layout: false, settle: 5 })
    guides.push(drawn)
    drawn.start('corners')
    await tick(50)
    expect(document.documentElement.hasAttribute('data-tour-corners')).toBe(true)
    const item = document.querySelector('.react-grid-item')!
    expect(item.hasAttribute('data-tour-example')).toBe(true)
    expect(item.querySelectorAll(':scope > .corner-handle')).toHaveLength(4)
    expect(document.querySelector('.driver-active-element')?.classList.contains('react-resizable-handle-se')).toBe(true)
    drawn.pause()
    await tick(50)
    expect(document.documentElement.hasAttribute('data-tour-corners')).toBe(false)
    drawn.stop()
    const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8')
    expect(css).toContain("html[data-tour-corners] [data-tour-example] > .corner-handle::after")
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{\s*html\[data-tour-corners\][^}]*animation: none/)
  })

  test('the layout name pills of the carousel keep a gap and fit the picture', () => {
    const names = ['Design', 'Research', 'Development', 'Review', 'Learning']
    const row = Intro.pillRow(names)
    for (let i = 1; i < row.length; i++) expect(row[i]!.x - (row[i - 1]!.x + row[i - 1]!.width)).toBeGreaterThanOrEqual(8)
    expect(row[0]!.x).toBeGreaterThanOrEqual(8)
    expect(row.at(-1)!.x + row.at(-1)!.width).toBeLessThanOrEqual(312)
    /* Development, the longest, has the widest pill. */
    expect(Math.max(...row.map((one) => one.width))).toBe(row[2]!.width)
  })
})
