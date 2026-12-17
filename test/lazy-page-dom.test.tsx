import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterAll, beforeAll, expect, test } from 'bun:test'

/*
 * A page loaded on demand, rendered: when its file cannot be loaded (the app was updated and the old chunk is gone),
 * the page says so with a Reload press, never a blank. In a process of its own, like every DOM test here.
 */

const inChild = process.env.LAZY_PAGE_DOM === '1'
const TESTS = 2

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

beforeAll(async () => {
  if (!inChild) return
  GlobalRegistrator.register()
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  React = await import('react')
  ;({ createRoot } = await import('react-dom/client'))
  ;({ lazyPage } = await import('../src/canvas/lazyPage.tsx'))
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
}
