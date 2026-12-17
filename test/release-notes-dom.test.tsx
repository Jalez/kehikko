import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'

/*
 * The release-notes button and dialog, in a DOM: a press shows the notes
 * without choosing the row, the dialog reads and fails inside itself, "Open on
 * GitHub" opens the release page outside, and Escape puts focus back on the
 * button. In a process of its own for the reason `updates-panel.test.tsx`
 * gives: Radix decides at load whether it has a DOM.
 */

const inChild = process.env.RELEASE_NOTES_DOM === '1'

if (!inChild) {
  test('the release-notes dialog, rendered in a process of its own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], {
      env: { ...process.env, RELEASE_NOTES_DOM: '1' },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const out = `${run.stdout.toString()}${run.stderr.toString()}`
    if (run.exitCode !== 0) console.error(out)
    expect(run.exitCode).toBe(0)
    expect(out).toMatch(/\b4 pass/)
  }, 60_000)
}

let answer: (url: string) => Response | Promise<Response>
const opened: string[] = []

let React: typeof import('react')
let act: typeof import('react').act
let createRoot: typeof import('react-dom/client').createRoot
let TooltipProvider: typeof import('../src/components/ui/tooltip.tsx').TooltipProvider
let VersionPicker: typeof import('../src/canvas/Versions.tsx').VersionPicker

beforeAll(async () => {
  if (!inChild) return
  GlobalRegistrator.register()
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  globalThis.fetch = (async (url: string) => answer(String(url))) as typeof fetch
  window.open = ((url: string) => {
    opened.push(url)
    return null
  }) as typeof window.open
  React = await import('react')
  act = React.act
  ;({ createRoot } = await import('react-dom/client'))
  ;({ TooltipProvider } = await import('../src/components/ui/tooltip.tsx'))
  ;({ VersionPicker } = await import('../src/canvas/Versions.tsx'))
})

afterAll(async () => {
  if (!inChild) return
  await GlobalRegistrator.unregister()
})

let unmount: (() => void) | null = null
afterEach(() => {
  if (!inChild) return
  act(() => unmount?.())
  unmount = null
  document.body.innerHTML = ''
  opened.length = 0
  delete (globalThis as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
})

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const listing = {
  module: 'kehikot.notes',
  name: 'Notes',
  latest: { version: '2.1.0', commit: 'abc1234', dataVersion: 2, release: 'v2.1.0' },
  repo: 'Jalez/kehikko-notes',
  pinned: null,
  recorded: 2,
  versions: [
    { tag: 'v2.1.0', compatible: true, incompatible: null, dataVersion: 2, blocked: null, prepared: true, running: true, release: true },
    { tag: 'v2.0.0', compatible: true, incompatible: null, dataVersion: 2, blocked: null, prepared: false, running: false, release: true },
  ],
  hint: null,
  error: null,
}

const notes = (tag: string) => ({
  repo: 'Jalez/kehikko-notes',
  tag,
  name: `Notes ${tag}`,
  body: `### What's new\n- **Faster** search\n\n<script>window.hacked = true</script>`,
  url: `https://github.com/Jalez/kehikko-notes/releases/tag/${tag}`,
  publishedAt: '2026-10-19T11:35:41Z',
  prerelease: false,
})

const settle = () => act(async () => await new Promise((resolve) => setTimeout(resolve, 10)))

async function render(node: React.ReactNode) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => root.render(<TooltipProvider>{node}</TooltipProvider>))
  unmount = () => root.unmount()
  await settle()
  return host
}

async function click(element: Element) {
  await act(async () => {
    element.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
    element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
    element.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, button: 0 }))
    ;(element as HTMLElement).focus?.()
    ;(element as HTMLElement).click()
  })
  await settle()
}

async function escape() {
  await act(async () => {
    const target = document.activeElement ?? document.body
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  })
  await settle()
}

const dialog = () => document.querySelector('[data-testid="release-notes"]')
const picker = () => document.querySelector('[data-slot="popover-content"]')

describe.skipIf(!inChild)('a module’s version picker', () => {
  test('the notes button shows that version’s notes without pinning it, and Escape gives focus back', async () => {
    const asked: string[] = []
    answer = (url) => {
      asked.push(url)
      if (url.startsWith('/host/versions')) return json(listing)
      if (url.startsWith('/host/release-notes')) return json(notes('v2.0.0'))
      return json({})
    }
    let picked = 0
    await render(
      <VersionPicker module="kehikot.notes" name="Notes" kehikko={1} pinned={null} current="2.1.0" onPicked={() => picked++} />,
    )
    await click(document.querySelector('[data-testid="version-control"]')!)
    expect(picker()).not.toBeNull()

    const button = document.querySelector('[aria-label="Show release notes for v2.0.0"]') as HTMLButtonElement
    expect(button).not.toBeNull()
    await click(button)

    /* Nothing was chosen: no POST, nothing picked. */
    expect(asked.filter((u) => u === '/host/versions')).toEqual([])
    expect(picked).toBe(0)
    expect(asked).toContain('/host/release-notes?repo=Jalez%2Fkehikko-notes&tag=v2.0.0')

    expect(dialog()).not.toBeNull()
    expect(dialog()!.textContent).toContain("What's new in Notes v2.0.0")
    expect(dialog()!.textContent).toContain('Faster')
    /* The script in the notes is text. */
    expect(dialog()!.querySelector('script')).toBeNull()
    expect((window as { hacked?: boolean }).hacked).toBeUndefined()
    /* The picker stays open behind it. */
    expect(picker()).not.toBeNull()

    await escape()
    expect(dialog()).toBeNull()
    expect(picker()).not.toBeNull()
    expect(document.activeElement).toBe(button)
    /* Handed back quietly: its tooltip is not raised. */
    expect(document.querySelector('[role="tooltip"]')).toBeNull()
  })

  test('an app release shows only its What’s new section, not the install steps or the footer', async () => {
    const body = [
      "### What's new",
      '- **Faster** search',
      '',
      '### Install',
      '**Download** `Kehikot_0.1.25.dmg` for Macs.',
      '',
      '<sub>Built from [Jalez/kehikko@abc1234](https://github.com/Jalez/kehikko/commit/abc1234)</sub>',
    ].join('\n')
    answer = (url) => (url.startsWith('/host/versions') ? json(listing) : json({ ...notes('v2.1.0'), body }))
    await render(<VersionPicker module="kehikot.notes" name="Notes" kehikko={1} pinned={null} current="2.1.0" onPicked={() => {}} />)
    await click(document.querySelector('[data-testid="version-control"]')!)
    await click(document.querySelectorAll('[aria-label="Show release notes for v2.1.0"]')[1]!)
    /* While they are read, when they cannot be, and when no change has a detail, the notes hold nothing to focus, and
       WebKit (the app) does not focus a scrolling box by itself: the body takes the keyboard, with a name. */
    const scroller = document.querySelector<HTMLElement>('[data-testid="release-notes-body"]')!
    expect(scroller.tabIndex).toBe(0)
    expect(scroller.getAttribute('role')).toBe('region')
    expect(scroller.getAttribute('aria-label')).toBe('Release notes')
    const text = scroller.textContent!
    expect(text).toContain('Faster')
    expect(text).not.toContain('Install')
    expect(text).not.toContain('Download')
    expect(text).not.toContain('Built from')
    /* The title already says it; the section's own heading is not repeated. */
    expect(text).not.toContain("What's new")
    expect(document.querySelector('[data-testid="release-notes-github"]')).not.toBeNull()
  })

  test('Open on GitHub opens the release page outside', async () => {
    answer = (url) => (url.startsWith('/host/versions') ? json(listing) : json(notes('v2.1.0')))
    await render(<VersionPicker module="kehikot.notes" name="Notes" kehikko={1} pinned={null} current="2.1.0" onPicked={() => {}} />)
    await click(document.querySelector('[data-testid="version-control"]')!)
    await click(document.querySelectorAll('[aria-label="Show release notes for v2.1.0"]')[1]!)
    const github = document.querySelector('[data-testid="release-notes-github"]')!
    expect(github.textContent).toContain('Open on GitHub')
    await click(github)
    expect(opened).toEqual(['https://github.com/Jalez/kehikko-notes/releases/tag/v2.1.0'])
  })

  test('notes that cannot be read say so in the dialog, and still open on GitHub', async () => {
    answer = (url) =>
      url.startsWith('/host/versions')
        ? json(listing)
        : json({ error: 'GitHub could not be reached — this computer may be offline.', url: 'https://github.com/Jalez/kehikko-notes/releases/tag/v2.0.0' }, 502)
    await render(<VersionPicker module="kehikot.notes" name="Notes" kehikko={1} pinned={null} current="2.1.0" onPicked={() => {}} />)
    await click(document.querySelector('[data-testid="version-control"]')!)
    await click(document.querySelector('[aria-label="Show release notes for v2.0.0"]')!)
    const trouble = document.querySelector('[data-testid="release-notes-trouble"]')
    expect(trouble?.textContent).toContain("Couldn't load the release notes — open on GitHub.")
    expect(trouble?.textContent).toContain('offline')
    await click(document.querySelector('[data-testid="release-notes-github"]')!)
    expect(opened).toEqual(['https://github.com/Jalez/kehikko-notes/releases/tag/v2.0.0'])
  })
})

