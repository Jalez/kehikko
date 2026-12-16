import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { beforeAll, expect, mock, test } from 'bun:test'
import { join } from 'node:path'

/*
 * A switch between two kehikot that share modules is a diff (`app/CanvasGrid.tsx`): the real grid,
 * handed one kehikko's containers and then another's, keeps the container of every module on both —
 * the same element, never unmounted — mounts only what came and unmounts only what went. What a
 * container draws is stood in for by a probe that counts its mounts (`Absent`, which the grid draws
 * for a module this computer does not have: the grid's keys are all this is about).
 *
 * In a process of its own, for the reason `header-menus.test.tsx` gives: the module mock and the DOM.
 */

const inChild = process.env.CANVAS_GRID_KEYS === '1'
const TESTS = 2

if (!inChild) {
  test('a switch between two kehikot sharing modules remounts none of them, in a process of its own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], {
      env: { ...process.env, CANVAS_GRID_KEYS: '1' },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const out = `${run.stdout.toString()}${run.stderr.toString()}`
    if (run.exitCode !== 0) console.error(out)
    expect(run.exitCode).toBe(0)
    expect(out).toMatch(new RegExp(`\\b${TESTS} pass`))
  }, 60_000)
}

type Placement = import('../src/shared/canvases.ts').Placement
type Wiring = import('../src/app/CanvasGrid.tsx').CanvasWiring

let React: typeof import('react')
let createRoot: typeof import('react-dom/client').createRoot
let flushSync: typeof import('react-dom').flushSync
let Grid: typeof import('../src/app/CanvasGrid.tsx')

/** Each mount and unmount of a container, by module. */
const events: string[] = []

beforeAll(async () => {
  if (!inChild) return
  GlobalRegistrator.register()
  React = await import('react')
  mock.module(join(import.meta.dir, '../src/canvas/Arriving.tsx'), () => ({
    Absent: function Probe({ id }: { id: string }) {
      React.useLayoutEffect(() => {
        events.push(`mount ${id}`)
        return () => {
          events.push(`unmount ${id}`)
        }
      }, [id])
      return React.createElement('div', { 'data-module': id })
    },
  }))
  createRoot = (await import('react-dom/client')).createRoot
  flushSync = (await import('react-dom')).flushSync
  Grid = await import('../src/app/CanvasGrid.tsx')
})

const at = (i: string, x: number, y: number, w: number, h: number): Placement => ({ i, x, y, w, h }) as Placement

/* Wide: three side by side. Tall: the same three, every one moved and resized, and Delta new; Gamma gone. */
const WIDE = [at('alpha', 0, 0, 8, 28), at('beta', 8, 0, 8, 28), at('gamma', 16, 0, 8, 28)]
const TALL = [at('beta', 0, 0, 12, 56), at('alpha', 12, 0, 12, 28), at('delta', 12, 28, 12, 28)]

/** Only what the grid reads before a container it cannot find a module for: the rest is never reached. */
function wiringFor(open: number): Wiring {
  return {
    byId: new Map(),
    registry: null,
    lastModules: new Map(),
    pinViews: new Map(),
    open: { id: open, name: `kehikko ${open}` },
    openId: open,
    onUnplace: () => {},
    dialogs: {},
  } as unknown as Wiring
}

function draw(root: ReturnType<typeof createRoot>, open: number, containers: Placement[]) {
  flushSync(() =>
    root.render(
      React.createElement(Grid.CanvasGrid, {
        width: 1200,
        moving: null,
        gliding: 0,
        laid: containers.map(({ i, x, y, w, h }) => ({ i, x, y, w, h })),
        rowHeight: 10,
        rowGap: 8,
        onLayoutChange: () => {},
        gestures: {} as never,
        containers,
        wiring: wiringFor(open),
      }),
    ),
  )
}

const containerOf = (id: string) => document.querySelector(`[data-module="${id}"]`)

if (inChild) {
  test('Wide to Tall: alpha and beta keep their containers, gamma unmounts, delta mounts', () => {
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    draw(root, 1, WIDE)
    expect(events).toEqual(['mount alpha', 'mount beta', 'mount gamma'])
    const alpha = containerOf('alpha')
    const beta = containerOf('beta')
    const alphaItem = alpha!.closest('.react-grid-item')
    events.length = 0

    draw(root, 2, TALL)
    expect(events.sort()).toEqual(['mount delta', 'unmount gamma'])
    expect(containerOf('alpha')).toBe(alpha)
    expect(containerOf('beta')).toBe(beta)
    expect(containerOf('gamma')).toBeNull()
    /* Moved to its place on Tall: the same grid item, placed anew. */
    expect(containerOf('alpha')!.closest('.react-grid-item')).toBe(alphaItem)
    root.unmount()
    host.remove()
  })

  test('there and back, N shared modules: 0 remounted each way', () => {
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    const shared = ['alpha', 'beta', 'gamma', 'delta', 'epsilon']
    const one = shared.map((id, n) => at(id, n * 4, 0, 4, 28))
    const two = [...shared].reverse().map((id, n) => at(id, 0, n * 8, 24, 8))
    draw(root, 1, one)
    const elements = new Map(shared.map((id) => [id, containerOf(id)]))
    events.length = 0
    for (const [open, containers] of [[2, two], [1, one], [2, two]] as const) {
      draw(root, open, containers)
      expect(events).toEqual([])
      for (const id of shared) expect(containerOf(id)).toBe(elements.get(id)!)
    }
    root.unmount()
    host.remove()
  })
}
