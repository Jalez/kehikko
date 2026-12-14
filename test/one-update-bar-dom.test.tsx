import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'

/*
 * A module updating, as its row in the module list draws it: ONE bar for its one running job. The row draws
 * the job's step, time and bar (`ModuleRow`'s progress); the whole update row under its name
 * (`ModuleUpdateDetail`) leaves that to the row instead of drawing a second bar and a second turning mark.
 * The Updates menu's own row, which no module row holds, still draws its job itself.
 *
 * Drawn from the screenshot page's stand-in (`dev/visual/moduleUpdatingStandIn.tsx`); the same page in a
 * real browser is `dev/visual/module-updating.shots.mjs`.
 *
 * In a process of its own, for the reason `updates-panel.test.tsx` gives.
 */

const inChild = process.env.ONE_UPDATE_BAR_DOM === '1'
const TESTS = 5

if (!inChild) {
  test('one bar per running update, rendered in a process of its own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], {
      env: { ...process.env, ONE_UPDATE_BAR_DOM: '1' },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const out = `${run.stdout.toString()}${run.stderr.toString()}`
    if (run.exitCode !== 0) console.error(out)
    expect(run.exitCode).toBe(0)
    expect(out).toMatch(new RegExp(`\\b${TESTS} pass`))
  }, 60_000)
}

type UpdatesEngine = import('../src/canvas/useUpdatesEngine.tsx').UpdatesEngine

let React: typeof import('react')
let act: typeof import('react').act
let createRoot: typeof import('react-dom/client').createRoot
let StandIn: typeof import('../dev/visual/moduleUpdatingStandIn.tsx')
let UpdateRow: typeof import('../src/canvas/UpdateRow.tsx')
let Tooltip: typeof import('../src/components/ui/tooltip.tsx')
let Steps: typeof import('../src/host/jobSteps.ts')

beforeAll(async () => {
  if (!inChild) return
  GlobalRegistrator.register()
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  React = await import('react')
  act = React.act
  ;({ createRoot } = await import('react-dom/client'))
  StandIn = await import('../dev/visual/moduleUpdatingStandIn.tsx')
  UpdateRow = await import('../src/canvas/UpdateRow.tsx')
  Tooltip = await import('../src/components/ui/tooltip.tsx')
  Steps = await import('../src/host/jobSteps.ts')
  globalThis.fetch = (async (url: string) => {
    if (String(url).startsWith('/host/steps')) return StandIn.stepsAnswer()
    return new Response('{}', { headers: { 'content-type': 'application/json' } })
  }) as unknown as typeof fetch
})

afterAll(async () => {
  if (inChild) await GlobalRegistrator.unregister()
})

let unmount: (() => void) | null = null
afterEach(() => {
  if (!inChild) return
  act(() => unmount?.())
  unmount = null
  document.body.innerHTML = ''
})

async function render(node: import('react').ReactNode): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => root.render(node))
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)))
  unmount = () => root.unmount()
  return host
}

const rowOf = (host: HTMLElement) => host.querySelector(`[data-module-row="${StandIn.UPDATING}"]`) as HTMLElement
const bars = (where: Element) => where.querySelectorAll('[role="progressbar"]')

describe('a module updating, in the module list', () => {
  test.if(inChild)('its row draws exactly one bar while the host says it is updating', async () => {
    Steps.setStepsForTest({ [StandIn.UPDATING]: StandIn.RUNNING })
    const row = rowOf(await render(React.createElement(StandIn.StandInUpdating, { lifecycle: 'updating' })))
    /* The update row is there under its name, mid-update. */
    expect(row.querySelector('[data-testid="updates-row"]')).not.toBeNull()
    expect(bars(row).length).toBe(1)
    expect(row.querySelectorAll('[data-testid="step-progress"]').length).toBe(1)
    expect(row.querySelector('[data-module-progress] [role="progressbar"]')).not.toBeNull()
  })

  test.if(inChild)('one bar, the row’s, also before the host has a lifecycle word for it', async () => {
    Steps.setStepsForTest({ [StandIn.UPDATING]: StandIn.RUNNING })
    const row = rowOf(await render(React.createElement(StandIn.StandInUpdating, { lifecycle: null })))
    expect(bars(row).length).toBe(1)
    expect(row.querySelector('[data-module-progress] [role="progressbar"]')).not.toBeNull()
    expect(row.querySelector('[data-testid="updates-row"] [data-testid="step-progress"]')).toBeNull()
  })

  test.if(inChild)('the update row keeps Cancel and leaves the turning mark and its "Updating…" line to the step line', async () => {
    Steps.setStepsForTest({ [StandIn.UPDATING]: StandIn.RUNNING })
    const row = rowOf(await render(React.createElement(StandIn.StandInUpdating, { lifecycle: 'updating' })))
    const running = row.querySelector('[data-testid="updates-running"]')!
    expect([...running.querySelectorAll('button')].map((one) => one.textContent)).toEqual(['Cancel'])
    expect(running.textContent).toBe('Cancel')
  })
})

describe('its first line, mid-update', () => {
  test.if(inChild)('says "Updating…" once: the host\'s own "updating" is not said again beside it', async () => {
    Steps.setStepsForTest({ [StandIn.UPDATING]: StandIn.RUNNING })
    const row = rowOf(await render(React.createElement(StandIn.StandInUpdating, { lifecycle: 'updating' })))
    expect(row.querySelector('[data-module-trail]')!.textContent).toBe('Updating…')
  })
})

describe('the Updates menu row, which no module row holds', () => {
  test.if(inChild)('draws its own job: one bar', async () => {
    const job = { ...StandIn.RUNNING, id: 'host', name: 'Kehikot host' }
    const reading = { id: 'host', name: 'Kehikot host', dir: '/host', branch: 'main', commit: 'abc1234', dirty: false, upstream: 'origin/main', behind: 1, ahead: 0, incoming: [], fetchFailed: null, blocked: null }
    const engine = {
      attention: [reading],
      outcomes: {},
      asked: null,
      updating: { kind: 'updating', ids: ['host'], running: { host: 'installing' }, finished: 0 },
      mine: () => true,
      pins: {},
      told: {},
      steps: { host: job },
      check: null,
      retryingIds: [],
      updateAll: async () => {},
      cancel: () => {},
      retry: async () => {},
      armed: null,
      restartAnyway: async () => {},
      restartApp: async () => {},
      showModuleNotes: () => {},
      app: null,
    } as unknown as UpdatesEngine
    const host = await render(
      React.createElement(Tooltip.TooltipProvider, null, React.createElement(UpdateRow.UpdateRows, { engine, only: (id: string) => id === 'host' })),
    )
    expect(bars(host).length).toBe(1)
  })
})
