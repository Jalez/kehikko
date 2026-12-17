import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterAll, beforeAll, expect, test } from 'bun:test'

/*
 * A page loaded on demand, rendered: when its file cannot be loaded (the app was updated and the old chunk is gone),
 * the page says so with a Reload press, never a blank. In a process of its own, like every DOM test here.
 */

const inChild = process.env.LAZY_PAGE_DOM === '1'
const TESTS = 4

if (!inChild) {
  test('a page loaded on demand, rendered in a process of its own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], {
      env: { ...process.env, LAZY_PAGE_DOM: '1' },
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
let createRoot: typeof import('react-dom/client').createRoot
let lazyPage: typeof import('../src/canvas/lazyPage.tsx').lazyPage
let lazyWindow: typeof import('../src/canvas/lazyPage.tsx').lazyWindow

beforeAll(async () => {
  if (!inChild) return
  GlobalRegistrator.register()
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  React = await import('react')
  ;({ createRoot } = await import('react-dom/client'))
  ;({ lazyPage, lazyWindow } = await import('../src/canvas/lazyPage.tsx'))
})

afterAll(async () => {
  if (!inChild) return
  await new Promise((resolve) => setTimeout(resolve, 50))
  await GlobalRegistrator.unregister()
})

const SAID = { failed: 'Connected apps could not be loaded.', reload: 'Reload' }

async function shown(Page: import('react').ComponentType): Promise<{ host: HTMLElement; unmount: () => void }> {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  /* A rejected import reaches the boundary after the promise settles: let it, inside act. */
  await React.act(async () => {
    root.render(React.createElement(Page))
    await new Promise((resolve) => setTimeout(resolve, 20))
  })
  return { host, unmount: () => React.act(() => root.unmount()) }
}

if (inChild) {
  test('an import that rejects is said, with a Reload press that reloads', async () => {
    const original = console.error
    console.error = () => {}
    let reloads = 0
    try {
      const Page = lazyPage(
        () => Promise.reject(new TypeError('Failed to fetch dynamically imported module: /assets/ConnectedApps-old.js')),
        SAID,
        () => {
          reloads += 1
        },
      )
      const { host, unmount } = await shown(Page)
      const alert = host.querySelector('[role="alert"]')
      expect(alert?.textContent).toContain(SAID.failed)
      const press = [...host.querySelectorAll('button')].find((one) => one.textContent === SAID.reload)
      expect(press).toBeDefined()
      React.act(() => press!.click())
      expect(reloads).toBe(1)
      unmount()
    } finally {
      console.error = original
    }
  })

  test('an import that loads shows its page, and nothing about failing', async () => {
    const Page = lazyPage(async () => () => React.createElement('p', { 'data-loaded': '' }, 'the page'), SAID)
    const { host, unmount } = await shown(Page)
    expect(host.querySelector('[data-loaded]')?.textContent).toBe('the page')
    expect(host.querySelector('[role="alert"]')).toBeNull()
    unmount()
  })

  /** A window's props as the page holds them: asked to open, and told when it closed. */
  async function opened(Window: ReturnType<typeof lazyWindow>, open: boolean) {
    const closed: boolean[] = []
    const { host, unmount } = await shown(() => {
      const [is, set] = React.useState(open)
      return React.createElement(
        React.Fragment,
        null,
        React.createElement('button', { id: 'ask', onClick: () => set(true) }, 'Open'),
        React.createElement(Window, { open: is, onOpenChange: (next: boolean) => (closed.push(next), set(next)) }),
      )
    })
    const ask = () =>
      React.act(async () => {
        host.querySelector<HTMLButtonElement>('#ask')!.click()
        await new Promise((resolve) => setTimeout(resolve, 20))
      })
    return { host, unmount, closed, ask }
  }

  test('a window is fetched when it is first opened, once, and stays to open again', async () => {
    let fetched = 0
    const Window = lazyWindow(
      async () => {
        fetched += 1
        return ({ open, onOpenChange }) => React.createElement('section', { 'data-open': String(open) }, React.createElement('button', { id: 'close', onClick: () => onOpenChange(false) }, 'Close'))
      },
      { title: 'Settings', ...SAID },
    )
    const { host, unmount, closed, ask } = await opened(Window, false)
    expect(fetched).toBe(0)
    expect(host.querySelector('section')).toBeNull()
    await ask()
    expect(host.querySelector('section')?.dataset.open).toBe('true')
    React.act(() => host.querySelector<HTMLButtonElement>('#close')!.click())
    expect(closed).toEqual([false])
    expect(host.querySelector('section')?.dataset.open).toBe('false')
    await ask()
    expect(host.querySelector('section')?.dataset.open).toBe('true')
    expect(fetched).toBe(1)
    unmount()
  })

  test('a window whose file is gone is a dialog that says so, with a Reload press, and closes', async () => {
    const original = console.error
    console.error = () => {}
    let reloads = 0
    try {
      const Window = lazyWindow(() => Promise.reject(new TypeError('Failed to fetch dynamically imported module')), { title: 'Settings', ...SAID }, () => (reloads += 1))
      const { unmount, closed, ask } = await opened(Window, false)
      await ask()
      const dialog = document.querySelector('[role="dialog"]')
      expect(dialog?.textContent).toContain('Settings')
      expect(dialog?.textContent).toContain(SAID.failed)
      const press = [...dialog!.querySelectorAll('button')].find((one) => one.textContent === SAID.reload)
      React.act(() => press!.click())
      expect(reloads).toBe(1)
      React.act(() => dialog!.querySelector<HTMLButtonElement>('[data-modal-close]')!.click())
      expect(closed).toEqual([false])
      unmount()
    } finally {
      console.error = original
    }
  })
}
