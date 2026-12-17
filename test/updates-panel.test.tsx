import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'

/*
 * The updates panel, rendered: one panel under the button whose content
 * changes in place — checking, then the results — and never a second one.
 *
 * ## Why this file runs itself in a process of its own
 *
 * Radix decides at module load whether it has a DOM
 * (`@radix-ui/react-use-layout-effect` picks a no-op when `document` is
 * missing), and `bun test` loads every file into one process. Once another
 * file has imported Radix without a DOM, a popover can never open here. So in
 * the shared run this file only spawns `bun test` on itself with
 * `UPDATES_PANEL_DOM=1`, in a fresh process where happy-dom is registered
 * before anything imports React or Radix, and passes when that run passes.
 */

const inChild = process.env.UPDATES_PANEL_DOM === '1'

if (!inChild) {
  test('the updates panel, rendered in a process of its own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], {
      env: { ...process.env, UPDATES_PANEL_DOM: '1' },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const out = `${run.stdout.toString()}${run.stderr.toString()}`
    if (run.exitCode !== 0) console.error(out)
    expect(run.exitCode).toBe(0)
    expect(out).toMatch(/\b34 pass/)
  }, 60_000)
}

type Json = Record<string, unknown>
let answer: (url: string, init?: RequestInit) => Promise<Json | Response>
let release: (() => void) | null = null
/** Requests the page aborted, as a real fetch would have been cut off by it. */
let aborted: string[] = []

let React: typeof import('react')
let act: typeof import('react').act
let createRoot: typeof import('react-dom/client').createRoot
let Updates: typeof import('../src/canvas/Updates.tsx').Updates
let UpdatesProvider: typeof import('../src/canvas/Updates.tsx').UpdatesProvider
let ModuleUpdatesBar: typeof import('../src/canvas/Updates.tsx').ModuleUpdatesBar
let ModuleUpdateDetail: typeof import('../src/canvas/Updates.tsx').ModuleUpdateDetail
let ModuleVersionLine: typeof import('../src/canvas/Updates.tsx').ModuleVersionLine
let useUpdates: typeof import('../src/canvas/Updates.tsx').useUpdates
let TooltipProvider: typeof import('../src/components/ui/tooltip.tsx').TooltipProvider
let forgetSummaries: () => void

beforeAll(async () => {
  if (!inChild) return
  GlobalRegistrator.register()
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    init?.signal?.addEventListener('abort', () => aborted.push(String(url)))
    const body = await answer(String(url), init)
    if (body instanceof Response) return body
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  React = await import('react')
  act = React.act
  ;({ createRoot } = await import('react-dom/client'))
  ;({ Updates, UpdatesProvider, ModuleUpdatesBar, ModuleUpdateDetail, ModuleVersionLine, useUpdates } = await import('../src/canvas/Updates.tsx'))
  ;({ TooltipProvider } = await import('../src/components/ui/tooltip.tsx'))
  ;({ forgetSummaries } = await import('../src/canvas/UpdateSummaries.tsx'))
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
  aborted = []
  forgetSummaries()
  document.body.innerHTML = ''
  delete (globalThis as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
})

/* A stand-in for the desktop app's updater (kehikko-desktop#8): the three
   commands through `__TAURI_INTERNALS__`, and `push` plays the shell calling
   `window.kehikotAppUpdate`. */
type AppStatus = {
  enabled: boolean
  current: string
  state: string
  version: string | null
  progress: number | null
  error: string | null
  checkedAt: number | null
}
function standIn(first: Partial<AppStatus>) {
  let now: AppStatus = { enabled: true, current: '0.1.1', state: 'uptodate', version: null, progress: null, error: null, checkedAt: Date.now(), ...first }
  const calls: string[] = []
  ;(globalThis as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {
    invoke: async (cmd: string) => {
      calls.push(cmd)
      if (cmd === 'check_for_update') now = { ...now, state: now.state === 'ready' ? 'ready' : 'checking' }
      return cmd === 'apply_update' ? null : now
    },
  }
  return {
    calls,
    async push(next: Partial<AppStatus>) {
      now = { ...now, ...next }
      await act(async () => (globalThis as { kehikotAppUpdate?: (s: unknown) => void }).kehikotAppUpdate?.(now))
    },
  }
}

const indicatorText = () => document.querySelector('[data-testid="updates-indicator"]')?.textContent ?? ''

const checkout = (id: string, behind: number, more: Json = {}) => ({
  id,
  name: id,
  dir: `/${id}`,
  branch: 'main',
  commit: 'abc1234',
  dirty: false,
  upstream: 'origin/main',
  behind,
  ahead: 0,
  incoming: Array.from({ length: behind }, (_, i) => ({ hash: `h${i}`, subject: `commit ${i}` })),
  fetchFailed: null,
  blocked: behind ? null : 'already up to date',
  ...more,
})

const check = (checkouts: Json[], restartable = false) => ({
  checked: new Date().toISOString(),
  checkouts,
  restartable,
})

async function mount(more: { disarmMs?: number } = {}) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => {
    root.render(
      <TooltipProvider>
        {/* As the bar draws them: one engine, the Updates menu, and the module list's Updates beside it. */}
        <UpdatesProvider markMs={0} {...more}>
          <Updates />
          <ModuleUpdatesHere />
        </UpdatesProvider>
      </TooltipProvider>,
    )
  })
  unmount = () => root.unmount()
  return host
}

async function press(host: HTMLElement) {
  const button = host.querySelector('button[aria-label]') as HTMLButtonElement
  await act(async () => {
    button.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
    button.click()
  })
}

const panels = () => document.querySelectorAll('[data-slot="popover-content"]')
/* What the Updates menu and the module list's Updates say, together: a module's row is in the list. */
const text = () => `${panels()[0]?.textContent ?? ''}${document.querySelector('[data-testid="module-list-stand-in"]')?.textContent ?? ''}`
const settle = () => act(async () => await new Promise((resolve) => setTimeout(resolve, 10)))

describe.skipIf(!inChild)('the updates panel', () => {
  test('a module that runs releases says them, and "What\'s new" shows every release since, newest first', async () => {
    const release = {
      follows: 'release',
      installed: 'v1.4.0',
      newest: 'v1.6.0',
      target: 'v1.6.0',
      notes: ['v1.6.0', 'v1.5.0'],
      needsNewer: null,
      repo: 'Jalez/kehikko-journeys',
      error: null,
    }
    const notesAsked: string[] = []
    answer = async (url) => {
      if (url.startsWith('/host/updates')) {
        return check([
          checkout('kehikot.journeys', 3, { name: 'Journeys', branch: null, upstream: 'v1.6.0', blocked: null, release }),
          checkout('kehikot.notes', 0, {
            name: 'Notes',
            release: { ...release, follows: 'main', installed: null, newest: null, target: null, notes: [], repo: null },
          }),
        ])
      }
      if (url.startsWith('/host/release-notes')) {
        const tag = new URL(url, 'http://x').searchParams.get('tag')!
        notesAsked.push(tag)
        return {
          repo: 'Jalez/kehikko-journeys',
          tag,
          name: `Journeys ${tag.slice(1)}`,
          body: `### What's new\n- in ${tag}\n\n<sub>Built from abc1234</sub>`,
          url: `https://github.com/Jalez/kehikko-journeys/releases/tag/${tag}`,
          publishedAt: null,
          prerelease: false,
        }
      }
      return {}
    }
    const host = await mount()
    await press(host)
    await settle()
    const title = document.querySelector('[data-testid="updates-row-title"]')
    expect(title?.textContent).toBe('Journeys1.4.0 → 1.6.0')
    expect(text()).not.toContain('new commits on')
    expect(text()).toContain('Update')
    /* What each release brings, newest first, from the notes' bullets. */
    expect([...document.querySelectorAll('[data-testid="updates-summary"]')].map((one) => one.textContent?.replace('•', '').trim())).toEqual(['in v1.6.0', 'in v1.5.0'])
    expect(document.querySelector('[data-testid="updates-summaries-more"]')).toBeNull()
    /* The level module says it follows main. */
    expect(document.querySelector('[data-testid="updates-release"]')?.textContent).toBe('follows the latest version (no releases yet)')

    const whatsNew = document.querySelector('[data-testid="updates-whats-new"]') as HTMLButtonElement
    await act(async () => whatsNew.click())
    await settle()
    const dialog = document.querySelector('[data-testid="release-notes"]')!
    expect(dialog.textContent).toContain("What's new in Journeys 1.5.0 → 1.6.0")
    const sections = [...dialog.querySelectorAll('[data-testid="release-notes-release"]')].map((one) => one.getAttribute('data-tag'))
    expect(sections).toEqual(['v1.6.0', 'v1.5.0'])
    expect(dialog.textContent).toContain('in v1.5.0')
    expect([...new Set(notesAsked)].sort()).toEqual(['v1.5.0', 'v1.6.0'])
    /* Markdown only: the footer is small text, never markup. */
    expect(dialog.querySelector('sub')).toBeNull()
  })

  test('lines the check carried (the update feed) are drawn at once, and no notes are asked for', async () => {
    const release = {
      follows: 'release',
      installed: 'v1.4.0',
      newest: 'v1.6.0',
      target: 'v1.6.0',
      notes: ['v1.6.0', 'v1.5.0'],
      needsNewer: null,
      repo: 'Jalez/kehikko-journeys',
      error: null,
      lines: { 'v1.6.0': ['fed in v1.6.0'], 'v1.5.0': ['fed in v1.5.0'] },
    }
    const asked: string[] = []
    answer = async (url) => {
      if (url.startsWith('/host/updates')) return check([checkout('kehikot.journeys', 3, { name: 'Journeys', branch: null, upstream: 'v1.6.0', blocked: null, release })])
      if (url.startsWith('/host/release-notes') || url.startsWith('/host/releases')) asked.push(url)
      return {}
    }
    const host = await mount()
    await press(host)
    await settle()
    expect([...document.querySelectorAll('[data-testid="updates-summary"]')].map((one) => one.textContent?.replace('•', '').trim())).toEqual(['fed in v1.6.0', 'fed in v1.5.0'])
    expect(document.querySelector('[data-testid="updates-summaries-reading"]')).toBeNull()
    expect(asked).toEqual([])
  })

  test('a release row and "What\'s new" say which Kehikot each release works with, and the skip sentence names the app', async () => {
    const release = {
      follows: 'release',
      installed: 'v1.4.0',
      newest: 'v1.6.0',
      target: 'v1.6.0',
      notes: ['v1.6.0', 'v1.5.0'],
      needsNewer: { tag: 'v1.7.0', protocol: '2.11.0' },
      repo: 'Jalez/kehikko-journeys',
      error: null,
      works: {
        'v1.6.0': { kind: 'from', need: '2.10.0', from: '0.1.39', until: null },
        'v1.5.0': { kind: 'unknown', need: '2.6.0' },
        'v1.7.0': { kind: 'unreleased', need: '2.11.0', newest: { app: '0.1.41', protocol: '2.10.0' } },
      },
    }
    answer = async (url) => {
      if (url.startsWith('/host/updates')) {
        return {
          ...check([checkout('kehikot.journeys', 3, { name: 'Journeys', branch: null, upstream: 'v1.6.0', blocked: null, release })]),
          protocol: '2.10.0',
        }
      }
      if (url.startsWith('/host/release-notes')) {
        const tag = new URL(url, 'http://x').searchParams.get('tag')!
        return {
          repo: 'Jalez/kehikko-journeys',
          tag,
          name: `Journeys ${tag.slice(1)}`,
          body: `### What's new\n- in ${tag}`,
          url: `https://github.com/Jalez/kehikko-journeys/releases/tag/${tag}`,
          publishedAt: null,
          prerelease: false,
        }
      }
      return {}
    }
    const host = await mount()
    await press(host)
    await settle()
    /* The sentence is a badge now: the first app it works with, quiet when this one meets it. */
    expect(document.querySelector('[data-testid="updates-works"]')).toBeNull()
    const badge = document.querySelector('[data-testid="updates-compat"]') as HTMLElement
    expect(badge.textContent).toBe('Kehikot 0.1.39+')
    expect(badge.hasAttribute('data-warn')).toBe(false)
    const needs = document.querySelector('[data-testid="updates-needs-newer"]') as HTMLElement
    expect(needs.textContent).toBe('1.7.0 is out; it needs a Kehikot newer than 0.1.41.')
    expect(needs.title).toBe('Module protocol 2.11 or later is needed; this Kehikot has module protocol 2.10.')

    const whatsNew = document.querySelector('[data-testid="updates-whats-new"]') as HTMLButtonElement
    await act(async () => whatsNew.click())
    await settle()
    const said = [...document.querySelectorAll('[data-testid="release-notes-works"]')].map((one) => one.textContent)
    expect(said).toEqual(['Works with Kehikot 0.1.39 and later', 'Needs a newer Kehikot'])
  })

  test('up to date, with a newer release that needs a newer Kehikot: said once, in two lines', async () => {
    const release = {
      follows: 'release',
      installed: 'v1.14.0',
      newest: 'v1.14.0',
      target: null,
      notes: ['v1.14.0'],
      needsNewer: { tag: 'v1.14.1', protocol: '2.37.0' },
      repo: 'Jalez/kehikko-journeys',
      error: null,
      works: {
        'v1.14.0': { kind: 'from', need: '2.30.0', from: '0.1.95', until: null },
        'v1.14.1': { kind: 'unreleased', need: '2.37.0', newest: { app: '0.1.95', protocol: '2.36.0' } },
      },
    }
    answer = async (url) => {
      if (url.startsWith('/host/updates')) {
        return { ...check([checkout('kehikot.journeys', 0, { name: 'Journeys', branch: null, upstream: 'v1.14.0', blocked: null, release })]),
          protocol: '2.36.0',
          /* The switch is on and the release waits for the app: the row is drawn, and used to say so a second time. */
          auto: { on: true, waiting: { 'kehikot.journeys': { until: 'app', target: 'v1.14.1', detail: '' } }, updated: [] },
        }
      }
      return {}
    }
    const host = await mount()
    await press(host)
    await settle()
    const row = document.querySelector('[data-testid="updates-row"]') as HTMLElement
    expect(row.querySelector('[data-testid="updates-row-title"]')?.textContent).toBe('Journeysup to date for this Kehikot · 1.14.0')
    expect(row.querySelector('[data-testid="updates-needs-newer"]')?.textContent).toBe('1.14.1 is out; it needs a Kehikot newer than 0.1.95.')
    expect(row.querySelector('[data-testid="updates-needs-newer"]')?.getAttribute('title')).toBe('Module protocol 2.37 or later is needed; this Kehikot has module protocol 2.36.')
    /* Not the installed release's "works with", not "waits for a newer Kehikot", not the protocol in the line. */
    expect(row.querySelector('[data-testid="updates-works"]')).toBeNull()
    expect(row.querySelector('[data-testid="updates-compat"]')).toBeNull()
    expect(row.querySelector('[data-testid="updates-auto-waiting"]')).toBeNull()
    expect(row.textContent).not.toContain('waits for')
    expect(row.textContent).not.toContain('Works with')
  })

  test('an update that skips releases lists every one\'s bold summaries as text, newest first, capped with "+N more" that opens the notes', async () => {
    const release = {
      follows: 'release',
      installed: 'v1.4.0',
      newest: 'v1.6.0',
      target: 'v1.6.0',
      notes: ['v1.6.0', 'v1.5.0'],
      needsNewer: null,
      repo: 'Jalez/kehikko-journeys',
      error: null,
      works: { 'v1.6.0': { kind: 'from', need: '2.10.0', from: '0.1.39', until: null } },
    }
    const bodies: Record<string, string> = {
      'v1.6.0': "### What's new\n- **Sixth, first** and more.\n- **<b>Sixth, second</b>** [linked](https://example.com).\n- No bold here. Second sentence.",
      'v1.5.0': "### What's new\n- **Fifth, first**\n- **Fifth, second**",
    }
    answer = async (url) => {
      if (url.startsWith('/host/updates')) {
        return { ...check([checkout('kehikot.journeys', 3, { name: 'Journeys', branch: null, upstream: 'v1.6.0', blocked: null, release })]), protocol: '2.10.0' }
      }
      if (url.startsWith('/host/release-notes')) {
        const tag = new URL(url, 'http://x').searchParams.get('tag')!
        return { repo: 'Jalez/kehikko-journeys', tag, name: null, body: bodies[tag], url: '', publishedAt: null, prerelease: false }
      }
      return {}
    }
    /* Inside an app older than the release needs: the badge warns. */
    standIn({ current: '0.1.38' })
    const host = await mount()
    await press(host)
    await settle()
    const row = document.querySelector('[data-testid="updates-row"]') as HTMLElement
    const lines = [...row.querySelectorAll('[data-testid="updates-summary"]')]
    expect(lines.map((one) => one.textContent?.replace('•', '').trim())).toEqual(['Sixth, first', '<b>Sixth, second</b>', 'No bold here.'])
    expect(lines.map((one) => one.getAttribute('data-tag'))).toEqual(['v1.6.0', 'v1.6.0', 'v1.6.0'])
    /* Text, never markup or a link. */
    expect(row.querySelector('[data-testid="updates-summaries"] b')).toBeNull()
    expect(row.querySelector('[data-testid="updates-summaries"] a')).toBeNull()
    const more = row.querySelector('[data-testid="updates-summaries-more"]') as HTMLButtonElement
    expect(more.textContent).toBe('+2 more')

    const badge = row.querySelector('[data-testid="updates-compat"]') as HTMLElement
    expect(badge.textContent).toBe('Kehikot 0.1.39+')
    expect(badge.hasAttribute('data-warn')).toBe(true)
    expect(badge.getAttribute('aria-label')).toBe('Kehikot 0.1.39+. Needs a newer Kehikot: update the app first')

    await act(async () => more.click())
    await settle()
    const dialog = document.querySelector('[data-testid="release-notes"]')!
    expect(dialog.textContent).toContain("What's new in Journeys 1.5.0 → 1.6.0")
  })

  test('while the notes are read the row keeps their place with quiet lines, and the menu scrolls', async () => {
    let let_go: (() => void) | null = null
    const release = {
      follows: 'release',
      installed: 'v1.4.0',
      newest: 'v1.6.0',
      target: 'v1.6.0',
      notes: ['v1.6.0', 'v1.5.0'],
      needsNewer: null,
      repo: 'Jalez/kehikko-journeys',
      error: null,
    }
    answer = async (url) => {
      if (url.startsWith('/host/updates')) {
        return check(Array.from({ length: 12 }, (_, i) => checkout(`kehikot.m${i}`, 1, { name: `M${i}`, branch: null, upstream: 'v1.6.0', blocked: null, release })))
      }
      if (url.startsWith('/host/release-notes')) {
        await new Promise<void>((resolve) => (let_go = resolve))
        return { repo: 'Jalez/kehikko-journeys', tag: 'v1.6.0', name: null, body: '- **One**', url: '', publishedAt: null, prerelease: false }
      }
      return {}
    }
    const host = await mount()
    await press(host)
    await settle()
    expect(document.querySelectorAll('[data-testid="updates-row"]').length).toBe(12)
    const waiting = document.querySelector('[data-testid="updates-summaries-reading"]') as HTMLElement
    expect(waiting.querySelectorAll('li').length).toBe(2)
    expect(document.querySelector('.updates-panel .overflow-auto')).not.toBeNull()
    void let_go
  })

  test('a module update leaves its step and bar to the module\'s own row: the update row under its name draws none', async () => {
    /* One bar per running job: the module list's row draws it (`ModuleRow`, `test/one-update-bar-dom.test.tsx`), so
       the whole update row it holds (`ModuleUpdateDetail`, drawn here without that row) draws no second one. */
    const Steps = await import('../src/host/jobSteps.ts')
    answer = (url) => Promise.resolve(url.startsWith('/host/updates') ? check([checkout('notes', 2)]) : {})
    const host = await mount()
    await press(host)
    await settle()
    await act(async () =>
      Steps.setStepsForTest({
        notes: { id: 'notes', name: 'notes', kind: 'update', step: 'installing', detail: null, fraction: null, stepMs: 1000, totalMs: 12_000, steps: [], stalled: false, cancellable: true },
      }),
    )
    const rows = document.querySelectorAll('[data-testid="updates-row"]')
    expect(rows).toHaveLength(1)
    expect(document.querySelectorAll('[data-testid="module-list-stand-in"] [role="progressbar"]')).toHaveLength(0)
    expect(document.querySelectorAll('[data-testid="module-list-stand-in"] [data-testid="step-progress"]')).toHaveLength(0)
    Steps.setStepsForTest({})
  })

  test('checking turns into the results in the same panel, listing only what needs attention', async () => {
    answer = (url) =>
      url.startsWith('/host/updates')
        ? new Promise((resolve) => {
            release = () =>
              resolve(check([checkout('host', 0), checkout('notes', 2), checkout('paper', 0), checkout('learning', 0)]))
          })
        : Promise.resolve({})
    const host = await mount()
    await press(host)

    expect(panels()).toHaveLength(1)
    expect(document.querySelector('[role="dialog"][data-slot="dialog-content"]')).toBeNull()
    const panel = panels()[0]
    expect(document.querySelector('[data-testid="updates-working"]')).not.toBeNull()
    expect(text()).toContain('Asking GitHub')
    expect(text()).toContain('Cancel')

    await act(async () => release?.())
    await settle()

    expect(panels()).toHaveLength(1)
    expect(panels()[0]).toBe(panel)
    expect(document.querySelector('[data-testid="updates-working"]')).toBeNull()
    const rows = document.querySelectorAll('[data-testid="updates-row"]')
    expect(rows).toHaveLength(1)
    expect(rows[0]?.textContent).toContain('notes')
    expect(rows[0]?.textContent).toContain('2 new commits')
    /* The host's own checkout is the app's: the module list counts only modules. */
    expect(document.querySelectorAll('[data-testid="updates-level"]')).toHaveLength(2)
    expect(text()).not.toContain('Everything is up to date')

    expect(document.querySelector('[data-testid="updates-level"]')?.textContent).toContain('main @ abc1234')
  })

  test('a press elsewhere whose remedy is an update opens the module list and checks at once', async () => {
    const { openUpdates } = await import('../src/host/updates.ts')
    let asked = 0
    answer = async (url) => {
      if (!url.startsWith('/host/updates')) return {}
      asked += 1
      return check([checkout('host', 0), checkout('kehikot.source', 3)])
    }
    await mount()
    expect(panels()).toHaveLength(0)
    const lists: unknown[] = []
    const heard = (event: Event) => lists.push((event as CustomEvent).detail)
    window.addEventListener('kehikot:open-module-list', heard)

    await act(async () => openUpdates())
    await settle()
    window.removeEventListener('kehikot:open-module-list', heard)

    /* The module list opens (the bar's list hears this); the check runs at once. */
    expect(lists).toEqual([{ module: null }])
    expect(asked).toBe(1)
    const rows = document.querySelectorAll('[data-testid="updates-row"]')
    expect(rows).toHaveLength(1)
    expect(rows[0]?.textContent).toContain('kehikot.source')
    expect([...rows[0]!.querySelectorAll('button')].some((b) => b.textContent === 'Update')).toBe(true)
  })

  test('"Update <Module>" opens the module list at that module’s row, listed and focused even when it is up to date', async () => {
    const { openUpdates } = await import('../src/host/updates.ts')
    answer = async (url) => (url.startsWith('/host/updates') ? check([checkout('host', 0), checkout('kehikot.source', 0)]) : {})
    await mount()

    await act(async () => openUpdates('kehikot.source'))
    await settle()
    await act(async () => new Promise((done) => setTimeout(done, 80)))

    const row = document.querySelector<HTMLElement>('[data-updates-id="kehikot.source"]')
    expect(row).not.toBeNull()
    expect(row!.getAttribute('data-testid')).toBe('updates-level')
    expect(document.activeElement).toBe(row)
    /* Marked by a ring, and by focus — not by colour alone. */
    expect(row!.className).toContain('ring-2')
  })

  test('nothing needing attention is one calm sentence and Check now', async () => {
    answer = async (url) => (url.startsWith('/host/updates') ? check([checkout('host', 0), checkout('notes', 0)]) : {})
    const host = await mount()
    await press(host)
    await settle()

    expect(document.querySelector('[data-testid="updates-calm"]')).not.toBeNull()
    expect(text()).toContain('Everything is up to date')
    expect(text()).toContain('Last checked just now')
    expect(text()).toContain("Check now")
    expect(document.querySelectorAll('[data-testid="updates-row"]')).toHaveLength(0)
    /* The menu is calm; the module list's Updates still lists, folded, the modules that are up to date. */
    expect(panels()[0]?.textContent ?? '').not.toContain('others up to date')
  })

  for (const restartable of [true, false]) {
    test(`Restart the host after a host update ${restartable ? 'is' : 'is not'} offered when the app ${restartable ? 'can' : 'cannot'} restart`, async () => {
      answer = async (url, init) => {
        if (init?.method === 'POST') {
          return { done: { checkout: checkout('host', 0), changed: ['server/x.ts'], installed: false, installFailed: null, restart: 'host', module: null } }
        }
        return url.startsWith('/host/updates') ? check([checkout('host', 1), checkout('notes', 0)], restartable) : {}
      }
      const host = await mount()
      await press(host)
      await settle()
      const update = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Update')!
      await act(async () => update.click())
      await settle()

      expect(panels()).toHaveLength(1)
      const row = document.querySelector('[data-testid="updates-row"]')
      expect(row?.textContent).toContain('Updated')
      const restart = [...panels()[0]!.querySelectorAll('button')].some((b) => b.textContent === 'Restart Kehikot')
      expect(restart).toBe(restartable)
    })
  }

  test('no engine, and an engine that is not enabled, leave no app row and a quiet icon', async () => {
    for (const engine of [null, { enabled: false, state: 'idle' }]) {
      if (engine) standIn(engine)
      answer = async (url) => (url.startsWith('/host/updates') ? check([checkout('notes', 0)]) : {})
      const host = await mount()
      await settle()
      expect(indicatorText()).toBe('')
      await press(host)
      await settle()
      expect(document.querySelector('[data-testid="updates-app"]')).toBeNull()
      expect(text()).toContain('Everything is up to date')
      act(() => unmount?.())
      unmount = null
      document.body.innerHTML = ''
    }
  })

  test('the app row comes first and follows the push through every state', async () => {
    const engine = standIn({ state: 'uptodate' })
    answer = async (url) => (url.startsWith('/host/updates') ? check([checkout('notes', 0)]) : {})
    const host = await mount()
    await settle()
    expect(engine.calls).toContain('update_status')
    expect(indicatorText()).toBe('')
    await press(host)
    await settle()
    const app = () => document.querySelector('[data-testid="updates-app"]') as HTMLElement | null
    expect(app()?.textContent).toContain('Kehikot app')
    expect(app()?.textContent).toContain('0.1.1')
    expect(app()?.dataset.state).toBe('uptodate')
    const calm = document.querySelector('[data-testid="updates-calm"]')!
    expect(app()!.compareDocumentPosition(calm) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    await engine.push({ state: 'downloading', version: '0.1.2', progress: 0.45 })
    expect(app()?.dataset.state).toBe('updating')
    expect(app()?.textContent).toContain('Downloading 0.1.2 · 45%')
    expect(indicatorText()).toBe('Downloading Kehikot 0.1.2 · 45%')
    expect(text()).toContain('Every module is up to date')

    await engine.push({ state: 'ready', progress: null })
    expect(app()?.dataset.state).toBe('ready')
    expect(indicatorText()).toBe('Restart to update')
    const restart = [...app()!.querySelectorAll('button')].find((b) => b.textContent === 'Restart to update')!
    await act(async () => restart.click())
    expect(engine.calls).toContain('apply_update')
    expect(app()?.textContent).toContain('Installing 0.1.2')

    await engine.push({ state: 'failed', error: 'the signature did not verify' })
    expect(app()?.textContent).toContain('Failed: the signature did not verify')
    expect(indicatorText()).toBe('Update failed')
  })

  test('opening the menu checks the app when its last check is stale, and not when it is fresh or busy', async () => {
    answer = async (url) => (url.startsWith('/host/updates') ? check([checkout('notes', 0)]) : {})
    for (const [more, expected] of [
      [{ checkedAt: Date.now() - 60 * 60_000 }, true],
      [{ checkedAt: Date.now() - 60_000 }, false],
      [{ checkedAt: 1, state: 'downloading' }, false],
    ] as const) {
      const engine = standIn(more)
      const host = await mount()
      await press(host)
      await settle()
      expect(engine.calls.includes('check_for_update')).toBe(expected)
      act(() => unmount?.())
      document.body.innerHTML = ''
    }
  })

  test('Check now checks the app and every module at once', async () => {
    const engine = standIn({ state: 'uptodate' })
    const asked: string[] = []
    answer = async (url) => {
      if (url.startsWith('/host/updates')) asked.push(url)
      return url.startsWith('/host/updates') ? check([checkout('notes', 0)]) : {}
    }
    const host = await mount()
    await press(host)
    await settle()
    asked.length = 0
    const now = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Check now')!
    await act(async () => now.click())
    await settle()
    expect(engine.calls).toContain('check_for_update')
    expect(asked).toEqual(['/host/updates?fetch=1&app=0.1.1'])
  })

  test('news that comes while another menu is open is said once it closes: the bar behind a menu does not move', async () => {
    const app = standIn({ state: 'uptodate' })
    answer = async () => check([])
    const host = await mount()
    await settle()
    expect(indicatorText()).toBe('')
    const { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } = await import('../src/components/ui/dropdown-menu.tsx')
    const other = document.createElement('div')
    document.body.appendChild(other)
    const root = createRoot(other)
    const draw = (open: boolean) =>
      act(async () =>
        root.render(
          <DropdownMenu open={open} modal={false}>
            <DropdownMenuTrigger>switch kehikko</DropdownMenuTrigger>
            <DropdownMenuContent>rows</DropdownMenuContent>
          </DropdownMenu>,
        ),
      )
    await draw(true)
    await app.push({ state: 'ready', version: '0.1.2' })
    expect(indicatorText()).toBe('')
    await draw(false)
    expect(indicatorText()).toBe('Restart to update')
    /* Under its own panel it goes on saying what is happening. */
    await app.push({ state: 'uptodate', version: null })
    await press(host)
    await settle()
    await app.push({ state: 'ready', version: '0.1.2' })
    expect(indicatorText()).toBe('Restart to update')
    await act(async () => root.unmount())
  })

  test('module updates are counted in the one indicator, with blocked ones left out', async () => {
    answer = async (url) =>
      url.startsWith('/host/updates')
        ? check([
            checkout('a', 1),
            checkout('b', 2),
            checkout('c', 3),
            checkout('d', 1, { blocked: 'there are uncommitted changes' }),
          ])
        : {}
    const host = await mount()
    await press(host)
    await settle()
    expect(indicatorText()).toBe('3 updates')
    const blocked = [...document.querySelectorAll('[data-testid="updates-row"]')].find((r) => r.textContent?.includes('uncommitted'))
    expect((blocked as HTMLElement | undefined)?.dataset.state).toBe('blocked')
  })

  /*
   * Updating a module restarts it as part of the update. The server says how
   * far it has got, line by line, and what it came to; no row and no header
   * ever asks for a restart of a module.
   */
  const updatedLine = (module: Json | null, more: Json = {}) => ({
    done: { checkout: checkout('a', 0), changed: ['doors.ts'], installed: false, installFailed: null, lockfileReset: false, restart: null, module, ...more },
  })

  /** The server's stream, with a gate before each line so a test can look at every step. */
  function streamed(lines: Json[]) {
    const gates: (() => void)[] = []
    const encoder = new TextEncoder()
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        for (const line of lines) {
          await new Promise<void>((open) => gates.push(open))
          controller.enqueue(encoder.encode(`${JSON.stringify(line)}\n`))
        }
        controller.close()
      },
    })
    return {
      response: new Response(body, { status: 200 }),
      async next() {
        await act(async () => {
          gates.shift()?.()
          await new Promise((resolve) => setTimeout(resolve, 10))
        })
      },
    }
  }

  async function updating(lines: Json[], more: { stale?: Json; progress?: Json } = {}) {
    const posts: { url: string; body: Json }[] = []
    const stream = streamed(lines)
    let behind = 1
    answer = async (url, init) => {
      if (init?.method === 'POST') {
        posts.push({ url, body: init.body ? (JSON.parse(String(init.body)) as Json) : {} })
        if (url === '/host/updates') {
          behind = 0
          return stream.response
        }
        return { ok: true, presence: { condition: 'ready' } }
      }
      return url.startsWith('/host/updates') ? { ...check([checkout('a', behind), checkout('b', 0)]), ...more } : {}
    }
    const host = await mount()
    await press(host)
    await settle()
    const update = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Update') as HTMLButtonElement
    await act(async () => update.click())
    await settle()
    return { host, posts, stream }
  }

  const running = () => document.querySelector('[data-testid="updates-running"]')?.textContent ?? ''
  const buttons = () => [...document.querySelectorAll('button')].map((b) => b.textContent)

  test('an update that needs a restart does it itself: the row says each step and ends on running again', async () => {
    const { posts, stream } = await updating([{ phase: 'updating' }, { phase: 'installing' }, { phase: 'restarting' }, updatedLine({ ran: 'restarted' })])
    await stream.next()
    expect(running()).toContain('Updating…')
    expect(running()).toContain('Cancel')
    await stream.next()
    expect(running()).toContain('Installing what changed…')
    /* The checkout has moved: nothing is cancelled from here on. */
    expect(running()).not.toContain('Cancel')
    await stream.next()
    expect(running()).toContain('Restarting…')
    expect(indicatorText()).toBe('Restarting a')
    await stream.next()
    await settle()
    expect(text()).toContain('Updated and restarted; anything it was running was ended.')
    /* No second press: nothing was asked of `/host/start`, and nothing offers to. */
    expect(posts.map((one) => one.url)).toEqual(['/host/updates'])
    expect(buttons().some((label) => /restart/i.test(label ?? ''))).toBe(false)
    expect(text()).not.toContain('Restart it')
    expect(indicatorText()).toBe('')
  })

  /** Close the panel the way a click outside does: Radix dismisses on Escape the same way. */
  async function closePanel() {
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    await settle()
  }

  test('closing the panel mid-update leaves it running: nothing is cancelled, and the chip shows the progress', async () => {
    const { posts, stream } = await updating([{ phase: 'updating' }, { phase: 'installing' }, updatedLine({ ran: 'restarted' })])
    await stream.next()
    expect(running()).toContain('Updating…')
    await closePanel()
    expect(panels().length).toBe(0)
    /* Nothing asked the server to stop, and the chip says what is going on. */
    expect(posts.map((one) => one.url)).toEqual(['/host/updates'])
    expect(aborted).toEqual([])
    expect(indicatorText()).toBe('Updating a')
    expect(document.querySelector('[data-testid="updates-indicator"]')?.getAttribute('data-busy')).toBe('true')
    /* The stream goes on being read with the panel shut, and its end is taken. */
    await stream.next()
    expect(indicatorText()).toBe('Updating a')
    await stream.next()
    await settle()
    expect(indicatorText()).toBe('')
    expect(posts.map((one) => one.url)).toEqual(['/host/updates'])
  })

  test('reopening the panel over a running update shows its progress, and Cancel is the only way to stop it', async () => {
    const { host, posts, stream } = await updating([{ phase: 'updating' }, { phase: 'installing' }, updatedLine({ ran: 'restarted' })])
    await stream.next()
    await closePanel()
    await press(host)
    await settle()
    expect(panels().length).toBe(1)
    expect(running()).toContain('Updating…')
    expect(text()).toContain('Updating a')
    expect(running()).toContain('Cancel')
    await act(async () => {
      ;[...document.querySelectorAll('button')].find((b) => b.textContent === 'Cancel')?.click()
    })
    await settle()
    expect(posts.map((one) => one.url)).toEqual(['/host/updates', '/host/updates/cancel'])
    expect(posts[1]?.body).toEqual({ id: 'a' })
  })

  test('an update the server is running that this page did not start shows on the chip and in the panel after a reload', async () => {
    answer = async (url) => (url.startsWith('/host/updates') ? { ...check([checkout('a', 1), checkout('b', 0)]), progress: { a: 'updating' } } : {})
    const host = await mount()
    await press(host)
    await settle()
    expect(indicatorText()).toBe('Updating a')
    expect(running()).toContain('Updating…')
  })

  test('a page-only update, and one for a module nothing has open, say so and ask for nothing', async () => {
    const first = await updating([updatedLine({ ran: 'page' }, { changed: ['src/app.tsx'] })])
    await first.stream.next()
    await settle()
    expect(text()).toContain('Updated. Only its page changed')
    expect(indicatorText()).toBe('')
    act(() => unmount?.())
    unmount = null
    document.body.innerHTML = ''

    const second = await updating([updatedLine({ ran: 'idle' })])
    await second.stream.next()
    await settle()
    expect(text()).toContain("It isn't running right now; you'll get the new version next time you open a kehikko that uses it.")
    expect(buttons().some((label) => /restart/i.test(label ?? ''))).toBe(false)
  })

  test('a module that did not come back says what it printed, and Try again starts it', async () => {
    const { posts, stream } = await updating([
      { phase: 'restarting' },
      updatedLine({ ran: 'failed', why: 'a was started and stopped again without answering.', detail: ['error: cannot find module ./gone.ts'] }),
    ])
    await stream.next()
    await stream.next()
    await settle()
    const failed = document.querySelector('[data-testid="updates-failed"]')
    expect(failed?.textContent).toContain('Updated, but it did not start again.')
    expect(failed?.textContent).toContain('error: cannot find module ./gone.ts')
    expect(indicatorText()).toBe('')
    const again = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Try again') as HTMLButtonElement
    await act(async () => again.click())
    await settle()
    expect(posts.filter((one) => one.url === '/host/start').map((one) => one.body)).toEqual([{ module: 'a' }])
    expect(text()).toContain('Updated and restarted; anything it was running was ended.')
  })

  test('what the server still knows is shown by a page that did nothing: an update running, a module left on old code', async () => {
    answer = async (url) =>
      url.startsWith('/host/updates')
        ? { ...check([checkout('a', 0), checkout('b', 0), checkout('c', 0)]), progress: { a: 'restarting' }, stale: { b: 'its registration says to keep it.' } }
        : {}
    const host = await mount()
    await press(host)
    await settle()
    const rows = [...document.querySelectorAll('[data-testid="updates-row"]')] as HTMLElement[]
    expect(rows.map((row) => row.dataset.state).sort()).toEqual(['failed', 'updating'])
    expect(text()).toContain('Restarting…')
    expect(text()).toContain("Updated, but it wasn't restarted, so it may still be the old version: its registration says to keep it.")
    expect(indicatorText()).toBe('Restarting a')
    expect(text()).not.toContain('Restart to update')
  })

  test('the row says before the press what the update will do, and "Update all" names what will be restarted', async () => {
    answer = async (url) =>
      url.startsWith('/host/updates')
        ? { ...check([checkout('terminal', 1), checkout('notes', 2), checkout('paper', 1), checkout('idle', 1)]), previews: { terminal: 'restart', notes: 'page', paper: 'self' } }
        : {}
    const host = await mount()
    await press(host)
    await settle()
    const said = Object.fromEntries(
      ([...document.querySelectorAll('[data-testid="updates-row"]')] as HTMLElement[]).map((row) => [
        row.querySelector('.font-medium')?.textContent,
        row.querySelector('[data-testid="updates-preview"]')?.textContent,
      ]),
    )
    expect(said).toEqual({
      terminal: 'It will be restarted, which ends anything it is running.',
      notes: 'Only its page changes; nothing is restarted.',
      paper: 'It restarts itself on this change, which ends anything it is running.',
      /* Not running: nothing to end, so nothing is said. */
      idle: '',
    })
    /* Still one press: the button is the same button. */
    expect(buttons().filter((label) => label === 'Update')).toHaveLength(4)
    expect(document.querySelector('[data-testid="updates-preview-all"]')?.textContent).toBe(
      'terminal and paper will be restarted, which ends anything they are running.',
    )
  })

  /* A module that is kept, behind by its own build: the owner's row. */
  const KEPT = 'kehikot.terminal is running at http://127.0.0.1:7920 and is set to stay running, so Kehikot did not stop it. That setting protects programs holding live work.'
  const WILL_END = 'Restarting kehikot.terminal ends whatever it is running. It is holding work this host cannot see — in a terminal, the open shells and everything running in them. This host started it (process 4321) and will stop that and start it again. Press again to do it.'

  async function keptRow(over: { arm?: Json; confirm?: Json; disarmMs?: number } = {}) {
    const posts: { url: string; body: Json }[] = []
    let restarted = false
    answer = async (url, init) => {
      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as Json
        posts.push({ url, body })
        if (url === '/host/start') return new Response(JSON.stringify({ ok: false, why: KEPT, detail: [], kept: true }), { status: 409 })
        if (url === '/host/restart-anyway' && body.press === 'arm') {
          return over.arm
            ? new Response(JSON.stringify(over.arm), { status: 409 })
            : { ok: true, armed: { token: 'tok-1', sentence: WILL_END, forMs: 20_000 } }
        }
        if (url === '/host/restart-anyway') {
          if (over.confirm) return new Response(JSON.stringify(over.confirm), { status: 409 })
          restarted = true
          return { ok: true, presence: { condition: 'ready' } }
        }
        return {}
      }
      return url.startsWith('/host/updates')
        ? {
            ...check([checkout('kehikot.terminal', 0), checkout('notes', 0)]),
            ...(restarted ? {} : { older: { 'kehikot.terminal': 'Terminal is running older code than its checkout. Restart it to run them.' }, kept: ['kehikot.terminal', 'notes'], holds: ['kehikot.terminal'] }),
          }
        : {}
    }
    const host = await mount({ disarmMs: over.disarmMs })
    await press(host)
    await settle()
    const button = (label: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === label) as HTMLButtonElement | undefined
    const click = async (label: string) => {
      await act(async () => button(label)!.click())
      await settle()
    }
    return { posts, button, click }
  }

  test('a kept module running the previous version is not a failure, and its one button is "Restart now"', async () => {
    const { posts, button } = await keptRow()
    /* `notes` is kept too, and nothing is said about it: no row, no button. */
    expect(document.querySelectorAll('[data-testid="updates-row"]')).toHaveLength(1)
    expect(document.querySelector('[data-testid="updates-row"]')?.getAttribute('data-state')).toBe('previous')
    expect(document.querySelector('[data-testid="updates-failed"]')).toBeNull()
    expect(document.querySelector('[data-testid="updates-previous"]')?.textContent).toContain(
      'is running the previous version. Restart it to update; restarting ends the shells running in it.',
    )
    expect(document.querySelector('[data-testid="updates-previous"] .text-destructive')).toBeNull()
    expect(buttons().filter((label) => label === 'Restart now (ends its shells)')).toHaveLength(1)
    /* The ordinary restart, which `keep` refuses every time, is not offered beside it. */
    expect(button('Restart')).toBeUndefined()
    expect(button('Try again')).toBeUndefined()
    expect(posts).toEqual([])
    expect(text()).not.toContain(KEPT)
  })

  test('two presses: the first says what will be lost and stops nothing, the second restarts and the row says so', async () => {
    const { posts, button, click } = await keptRow()
    await click('Restart now (ends its shells)')
    expect(posts.map((one) => one.body)).toEqual([{ module: 'kehikot.terminal', press: 'arm' }])
    expect(document.querySelector('[data-testid="updates-armed"]')?.textContent).toBe(WILL_END)
    expect(button('Restart now (ends its shells)')).toBeUndefined()
    expect(button('Press again to restart')?.getAttribute('aria-pressed')).toBe('true')
    /* No dialog of any kind: the one panel, as before. */
    expect(panels()).toHaveLength(1)
    expect(document.querySelector('[role="dialog"][data-slot="dialog-content"]')).toBeNull()

    await click('Press again to restart')
    expect(posts.map((one) => one.body)).toEqual([
      { module: 'kehikot.terminal', press: 'arm' },
      { module: 'kehikot.terminal', press: 'confirm', token: 'tok-1' },
    ])
    expect(text()).toContain('Updated and restarted; anything it was running was ended.')
    expect(buttons().some((label) => /anyway|press again/i.test(label ?? ''))).toBe(false)
    expect(document.querySelector('[data-testid="updates-armed"]')).toBeNull()
  })

  test('an arm left alone comes down by itself, and so does one the panel closes over; nothing was sent', async () => {
    const { posts, button, click } = await keptRow({ disarmMs: 40 })
    await click('Restart now (ends its shells)')
    expect(button('Press again to restart')).toBeDefined()
    await act(async () => await new Promise((resolve) => setTimeout(resolve, 80)))
    expect(button('Press again to restart')).toBeUndefined()
    expect(button('Restart now (ends its shells)')?.getAttribute('aria-pressed')).toBe('false')
    expect(document.querySelector('[data-testid="updates-armed"]')).toBeNull()
    expect(text()).toContain('is running the previous version. Restart it to update')
    expect(posts.filter((one) => one.body.press === 'confirm')).toEqual([])
  })

  test('a refusal on either press is the server’s sentence in the row, and the button is still there to begin again', async () => {
    const unshown = 'kehikot.terminal was not restarted: the program on port 7920 answers as kehikot.notes, not as kehikot.terminal. Kehikot only stops a program it can confirm is kehikot.terminal, so nothing was stopped.'
    const first = await keptRow({ arm: { ok: false, kept: true, why: unshown } })
    await first.click('Restart now (ends its shells)')
    expect(document.querySelector('[data-testid="updates-failed"]')?.textContent).toContain(unshown)
    expect(first.button('Press again to restart')).toBeUndefined()
    expect(first.button('Restart now (ends its shells)')).toBeDefined()
    act(() => unmount?.())
    unmount = null
    document.body.innerHTML = ''

    const late = 'kehikot.terminal was not restarted: this press has no first press behind it — one stands for 20 seconds, once. Nothing was stopped. Press Restart anyway to begin again.'
    const second = await keptRow({ confirm: { ok: false, kept: true, why: late } })
    await second.click('Restart now (ends its shells)')
    await second.click('Press again to restart')
    expect(document.querySelector('[data-testid="updates-failed"]')?.textContent).toContain(late)
    expect(second.button('Restart now (ends its shells)')).toBeDefined()
  })

  async function hostUpdated(restartable: boolean) {
    const posts: string[] = []
    let behind = 1
    answer = async (url, init) => {
      if (init?.method === 'POST') {
        posts.push(url)
        if (url === '/host/updates') {
          behind = 0
          return { done: { checkout: checkout('host', 0), changed: ['server/x.ts'], installed: false, installFailed: null, restart: 'host', module: null } }
        }
        return { ok: true }
      }
      return url.startsWith('/host/updates') ? check([checkout('host', behind), checkout('b', 0)], restartable) : {}
    }
    const host = await mount()
    await press(host)
    await settle()
    const update = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Update') as HTMLButtonElement
    await act(async () => update.click())
    await settle()
    /* The host's own checkout, in the host's own words — never the app's. */
    expect(indicatorText()).toBe('Restart Kehikot')
    return { host, posts }
  }

  test('an updated host is restarted through the app when the app can do it', async () => {
    const { host, posts } = await hostUpdated(true)
    await press(host)
    await settle()
    expect(posts).toContain('/host/restart')
    expect(text()).toContain('Restarting Kehikot')
  })

  test('with nothing the press can restart, it opens the panel on what to do instead of closing it', async () => {
    const { host, posts } = await hostUpdated(false)
    await press(host)
    await settle()
    expect(posts.includes('/host/restart')).toBe(false)
    expect(panels()).toHaveLength(1)
    expect(text()).toContain('Quit and reopen Kehikot')
  })
  test('"Update all" fetches a waiting local checkout, updates it, and lists what it could not update with why', async () => {
    const posts: string[] = []
    let fetched = false
    const wait = checkout('local', 0, { waiting: true })
    const moved = checkout('local', 1)
    answer = async (url, init) => {
      if (init?.method === 'POST') {
        posts.push(String(JSON.parse(String(init.body)).id))
        const id = JSON.parse(String(init.body)).id as string
        const after = id === 'local' ? checkout('local', 0) : checkout(id, 0)
        return new Response(`${JSON.stringify({ done: { ok: true, checkout: after, changed: [], installed: false, installFailed: null, lockfileReset: false, module: { ran: 'idle' } } })}\n`, { status: 200 })
      }
      if (url.startsWith('/host/updates')) {
        if (url.includes('fetch=1') && !url.includes('quiet=1')) fetched = true
        return check(
          fetched
            ? [moved, checkout('ready', 1), checkout('mine', 1, { dirty: true, blocked: 'there are uncommitted changes; commit or stash them first' }), checkout('stuck', 0, { waiting: true })]
            : [wait, checkout('ready', 1), checkout('mine', 1, { dirty: true, blocked: 'there are uncommitted changes; commit or stash them first' }), checkout('stuck', 0, { waiting: true })],
        )
      }
      return {}
    }
    const host = await mount()
    await press(host)
    await settle()
    fetched = false
    /* Before the press the summary does not say "up to date". */
    const all = [...document.querySelectorAll('button')].find((b) => b.textContent?.startsWith('Update all')) as HTMLButtonElement
    expect(all.textContent).toBe('Update all (3)')
    await act(async () => all.click())
    await settle()
    await settle()
    expect(fetched).toBe(true)
    expect(posts.sort()).toEqual(['local', 'ready'])
    const skipped = [...document.querySelectorAll('[data-testid="updates-skipped-item"]')].map((li) => li.textContent)
    expect(skipped).toEqual([
      'mine — there are uncommitted changes; commit or stash them first',
      'stuck — local checkout not fetched — press Check now',
    ])
  })
})

/**
 * What the module list draws of the one engine, drawn beside the menu: the bar at its top and, for each
 * module, the whole update row (the list draws the quiet Update for a plain one: `one-module-list.test.tsx`)
 * and the version line of one that is up to date.
 */
function ModuleUpdatesHere() {
  const engine = useUpdates()
  if (!engine) return null
  const modules = engine.attention.filter((one) => one.id !== 'host')
  return (
    <div data-testid="module-list-stand-in">
      <ModuleUpdatesBar engine={engine} />
      {modules.map((one) => (
        <ModuleUpdateDetail key={one.id} engine={engine} id={one.id} />
      ))}
      {engine.level
        .filter((one) => one.id !== 'host')
        .map((one) => (
          <ModuleVersionLine key={one.id} engine={engine} id={one.id} />
        ))}
    </div>
  )
}
