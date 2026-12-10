import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'

/*
 * A module's update in the module list ("Kehikko modules"), rendered: the offer says what it brings,
 * on one line inside the module's own row, with "What's new" for every release it moves through —
 * "Reading what's new…" until the notes are in, and why when they could not be read; never a bare
 * version change. After an update the row wears an "Updated" badge where "Deprecated" goes, keeps
 * "What's new" for the release it moved to, and the badge goes once the list closes on it.
 *
 * Runs itself in a process of its own with happy-dom registered first, as `updates-panel.test.tsx`
 * does, for the reason said there: Radix decides at load whether it has a DOM.
 */

const inChild = process.env.MODULE_UPDATE_NOTES_DOM === '1'
const TESTS = 7

if (!inChild) {
  test('a module update’s notes in the module list, rendered in a process of its own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], { env: { ...process.env, MODULE_UPDATE_NOTES_DOM: '1' }, stdout: 'pipe', stderr: 'pipe' })
    const out = `${run.stdout.toString()}${run.stderr.toString()}`
    if (run.exitCode !== 0) console.error(out)
    expect(run.exitCode).toBe(0)
    expect(out).toMatch(new RegExp(`\\b${TESTS} pass`))
  }, 60_000)
}

let React: typeof import('react')
let act: typeof import('react').act
let createRoot: typeof import('react-dom/client').createRoot
let StandIn: typeof import('../dev/visual/moduleUpdatesStandIn.tsx')
let forgetSummaries: () => void
let answer: (url: string) => Promise<Response> | Response
let asked: string[] = []

beforeAll(async () => {
  if (!inChild) return
  GlobalRegistrator.register()
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  globalThis.fetch = (async (url: string) => {
    const at = String(url)
    if (at.startsWith('/host/release-notes')) {
      asked.push(new URL(at, 'http://x').searchParams.get('tag') ?? '')
      return answer(at)
    }
    return new Response('{}', { headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  React = await import('react')
  act = React.act
  ;({ createRoot } = await import('react-dom/client'))
  StandIn = await import('../dev/visual/moduleUpdatesStandIn.tsx')
  ;({ forgetSummaries } = await import('../src/canvas/UpdateSummaries.tsx'))
})

afterAll(async () => {
  if (inChild) await GlobalRegistrator.unregister()
})

let unmount: (() => void) | null = null
afterEach(() => {
  if (!inChild) return
  act(() => unmount?.())
  unmount = null
  asked = []
  forgetSummaries()
  document.body.innerHTML = ''
})

async function draw(props: Parameters<typeof StandIn.StandInList>[0]) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  /* In StrictMode, as the page runs: its double effects must not count as the list closing. */
  await act(async () => root.render(React.createElement(React.StrictMode, null, React.createElement(StandIn.StandInList, props))))
  unmount = () => root.unmount()
  return host
}

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 20)))
const rowOf = (id = 'kehikot.example') => document.querySelector(`[data-module-row="${id}"]`) as HTMLElement

if (inChild) {
  test('an update from 1.63.11 to 1.63.12 says what it brings on its row, and What’s new opens that release’s notes', async () => {
    answer = StandIn.notesAnswer
    await draw({ release: StandIn.offered('v1.63.11', ['v1.63.12']) })
    await settle()
    const row = rowOf()
    const change = row.querySelector('[data-inline-update-change]')!
    expect(change.textContent).toContain('1.63.11 → 1.63.12')
    /* The one-line gist: the first bullet's bold words, as text. */
    const gist = row.querySelector('[data-testid="updates-gist"]')!
    expect(gist.textContent).toBe('It no longer stops answering on a busy computer.')
    expect(gist.querySelector('b, strong, a')).toBeNull()
    const whatsNew = row.querySelector('[data-testid="updates-whats-new"]') as HTMLButtonElement
    await act(async () => whatsNew.click())
    await settle()
    const dialog = document.querySelector('[data-testid="release-notes"]')!
    expect([...dialog.querySelectorAll('[data-testid="release-notes-release"]')].map((one) => one.getAttribute('data-tag'))).toEqual(['v1.63.12'])
    expect(dialog.textContent).toContain('Try again shows that it is trying.')
  })

  test('several releases in between: the gist is the newest one’s, and What’s new lists every one, newest first', async () => {
    answer = StandIn.notesAnswer
    await draw({ release: StandIn.offered('v1.63.11', ['v1.63.14', 'v1.63.13', 'v1.63.12']) })
    await settle()
    const row = rowOf()
    expect(row.querySelector('[data-testid="updates-gist"]')?.textContent).toBe('What v1.63.14 brings.')
    await act(async () => (row.querySelector('[data-testid="updates-whats-new"]') as HTMLButtonElement).click())
    await settle()
    const dialog = document.querySelector('[data-testid="release-notes"]')!
    expect([...dialog.querySelectorAll('[data-testid="release-notes-release"]')].map((one) => one.getAttribute('data-tag'))).toEqual(['v1.63.14', 'v1.63.13', 'v1.63.12'])
    expect(dialog.textContent).toContain('It no longer stops answering on a busy computer.')
  })

  test('an offer whose notes are not read yet says “Reading what’s new…” beside its version, not nothing', async () => {
    let letGo: (() => void) | null = null
    answer = (url) => new Promise<Response>((resolve) => (letGo = () => resolve(StandIn.notesAnswer(url))))
    await draw({ release: StandIn.offered('v1.63.11', ['v1.63.12']) })
    const row = rowOf()
    expect(row.querySelector('[data-inline-update-change]')?.textContent).toContain('1.63.11 → 1.63.12')
    expect(row.querySelector('[data-testid="updates-gist-reading"]')?.textContent).toBe('Reading what’s new…')
    expect(row.querySelector('[data-testid="updates-whats-new"]')).not.toBeNull()
    await act(async () => letGo?.())
    await settle()
    expect(row.querySelector('[data-testid="updates-gist-reading"]')).toBeNull()
    expect(row.querySelector('[data-testid="updates-gist"]')?.textContent).toBe('It no longer stops answering on a busy computer.')
  })

  test('notes that could not be read say so, and why, instead of showing nothing', async () => {
    answer = () => new Response(JSON.stringify({ error: 'GitHub could not be reached', url: '' }), { status: 502, headers: { 'content-type': 'application/json' } })
    await draw({ release: StandIn.offered('v1.63.11', ['v1.63.12']) })
    await settle()
    const failed = rowOf().querySelector('[data-testid="updates-gist-failed"]')
    expect(failed?.textContent).toBe('What’s new could not be read: GitHub could not be reached.')
    expect(rowOf().querySelector('[data-testid="updates-whats-new"]')).not.toBeNull()
  })

  test('the update and its notes are inside the module’s own row, never a sibling item between rows', async () => {
    answer = StandIn.notesAnswer
    await draw({ release: StandIn.offered('v1.63.11', ['v1.63.12']) })
    await settle()
    const row = rowOf()
    for (const part of ['[data-inline-update-change]', '[data-testid="updates-gist"]', '[data-testid="updates-whats-new"]', '[data-inline-update="ready"]']) {
      const found = document.querySelector(part)
      expect(found).not.toBeNull()
      expect(row.contains(found)).toBe(true)
    }
    /* Every item of the list is a module's row: nothing floats between them. */
    const list = row.parentElement!
    expect([...list.children].every((item) => item.hasAttribute('data-module-row') || item.hasAttribute('data-available-row') || item.tagName !== 'LI')).toBe(true)
  })

  test('after an update: an “Updated” badge where Deprecated goes, its tooltip the detail, and What’s new for the release it moved to', async () => {
    answer = StandIn.notesAnswer
    await draw({ release: StandIn.level('v1.63.12'), outcome: StandIn.RESTARTED })
    await settle()
    const row = rowOf()
    const badge = row.querySelector('[data-module-updated]') as HTMLElement
    expect(badge.textContent).toBe('Updated')
    /* Deprecated's place and form: in the row's badges, a small outline badge. */
    expect(badge.closest('[data-module-badges]')).not.toBeNull()
    expect(badge.getAttribute('data-slot') ?? badge.className).toMatch(/badge|border/)
    expect(badge.className).toContain('text-success')
    expect(badge.getAttribute('aria-label')).toBe('Updated. Updated to 1.63.12 and restarted; anything it was running was ended.')
    await act(async () => badge.focus())
    await settle()
    expect(document.body.textContent).toContain('Updated to 1.63.12 and restarted; anything it was running was ended.')
    /* The sentence is the tooltip's alone now: the row itself does not say it. */
    expect(row.querySelector('[data-testid="updates-row"]')).toBeNull()
    expect(row.querySelector('[data-inline-update-change]')?.textContent).toContain('up to date · 1.63.12')
    expect(row.querySelector('[data-testid="updates-gist"]')?.textContent).toBe('It no longer stops answering on a busy computer.')
    await act(async () => (row.querySelector('[data-testid="updates-whats-new"]') as HTMLButtonElement).click())
    await settle()
    expect([...document.querySelectorAll('[data-testid="release-notes-release"]')].map((one) => one.getAttribute('data-tag'))).toEqual(['v1.63.12'])
  })

  test('the badge has been seen once the list closes on it: the engine is told, so the next open shows the module at rest', async () => {
    answer = StandIn.notesAnswer
    const seen: string[][] = []
    await draw({ release: StandIn.level('v1.63.12'), outcome: StandIn.RESTARTED, onSeen: (ids) => seen.push([...ids]) })
    await settle()
    expect(seen).toEqual([])
    act(() => unmount?.())
    unmount = null
    await settle()
    expect(seen).toEqual([['kehikot.example']])
  })
}
