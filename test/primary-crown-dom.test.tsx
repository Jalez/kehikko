import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'

/*
 * The crown on a kehikko's primary agent, in a container's header as it is drawn (`src/canvas/PrimaryCrown.tsx`):
 * a gold crown button beside the name with words, a crown on the icon where the header is compact, a crown on a tile's
 * icon, and none on any other container. In a process of its own, as `header-offer-dom.test.tsx` is, for the DOM.
 */

const inChild = process.env.PRIMARY_CROWN_DOM === '1'
const TESTS = 6

if (!inChild) {
  test('what the header offers, rendered in a process of its own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], {
      env: { ...process.env, PRIMARY_CROWN_DOM: '1' },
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
let Box: typeof import('../src/canvas/Container.tsx')
let Protocol: typeof import('kehikot-module-protocol')
let TooltipProvider: typeof import('../src/components/ui/tooltip.tsx').TooltipProvider
let Scope: typeof import('../src/shared/scope.ts')
let WIDTH: PropertyDescriptor | undefined

beforeAll(async () => {
  if (!inChild) return
  GlobalRegistrator.register()
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  React = await import('react')
  act = React.act
  ;({ createRoot } = await import('react-dom/client'))
  WIDTH = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth')
  Box = await import('../src/canvas/Container.tsx')
  Protocol = await import('kehikot-module-protocol')
  Scope = await import('../src/shared/scope.ts')
  ;({ TooltipProvider } = await import('../src/components/ui/tooltip.tsx'))
})

afterAll(async () => {
  if (!inChild) return
  if (WIDTH) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', WIDTH)
  await GlobalRegistrator.unregister()
})

let unmount: (() => void) | null = null
afterEach(() => {
  if (!inChild) return
  act(() => unmount?.())
  unmount = null
  document.body.innerHTML = ''
})

const nothing = () => {}

const presence = {
  id: 'kehikot.paper',
  at: 'http://127.0.0.1:7870',
  condition: 'ready',
  reached: true,
  name: 'Paper',
  line: '',
  agent: { kind: 'untold' },
  module: {
    name: 'Paper',
    help: { summary: 'How it works.', sections: [{ title: 'Use', points: ['Press things.'] }] },
    declares: { protocol: '>=2', uses: [], storage: false, skills: [{ name: 'paper-cite', summary: 'Cite.', version: '1' }] },
  },
} as unknown as import('../src/host/registry.ts').Presence

const items = () =>
  Protocol.headerItemsSchema.parse([
    { kind: 'switch', id: 'pane', label: 'Pane', options: [{ id: 'source', label: 'Source' }, { id: 'pdf', label: 'PDF' }], value: 'source' },
    { kind: 'toggle', id: 'wrap', label: 'Wrap', checked: false },
    { kind: 'go', id: 'section', label: 'Section', options: [{ id: 'intro', label: 'Intro' }, { id: 'end', label: 'End' }] },
    { kind: 'run', id: 'compile', label: 'Compile', pinned: true, icon: 'play' },
    { kind: 'run', id: 'clean', label: 'Clean', disabled: 'Nothing to clean.' },
  ])

const scope = () => Scope.scopeOfContainer({ modes: [{ id: 'paper', scope: 'epic', scopeSays: 'the open epic’s paper' }, { id: 'all', scope: 'project', scopeSays: 'every paper' }] }, null)

const footer = () =>
  Protocol.footerItemsSchema.parse([
    { kind: 'text', id: 'status', text: 'Synced' },
    { kind: 'run', id: 'retry', label: 'Retry', align: 'end', actsOn: 'status' },
  ])

type Fold = 'open' | 'one row' | 'two rows'

/** The module's own row controls, when a test offers them. */
interface Controls {
  filters?: import('kehikot-module-protocol').FilterGroup[]
  clear?: string | null
  refresh?: { can: boolean; at: string | null; busy: boolean }
  onClear?(): void
  onRemove?(): void
}


async function header(width: number, fold: Fold, primary?: import('../src/canvas/frameParts.ts').PrimaryParts, tiled = false, declared: () => ReturnType<typeof items> = items, controls: Controls = {}) {
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList?.contains('container-grip') ? width : 0
    },
  })
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => {
    root.render(
      <TooltipProvider>
        <Box.Container
          presence={presence}
          showing={{ kind: 'page' }}
          fault={null}
          body={nothing}
          grow={false}
          onGrow={nothing}
          pinned={false}
          onPin={nothing}
          collapsed={fold !== 'open'}
          foldRows={fold === 'two rows' ? 2 : 1}
          footer={footer()}
          onCollapse={nothing}
          header={declared()}
          filters={controls.filters ?? []}
          chosen={{}}
          onChoose={nothing}
          onEverything={nothing}
          clear={controls.clear ?? null}
          onClear={controls.onClear ?? nothing}
          refresh={controls.refresh}
          refreshEvery={null}
          onRefresh={nothing}
          onRefreshEvery={nothing}
          selected={false}
          onSelect={nothing}
          onPrompts={nothing}
          onTools={nothing}
          onSkills={nothing}
          onHelp={nothing}
          onNotes={nothing}
          onSettings={nothing}
          onStarted={nothing}
          onRemove={controls.onRemove ?? nothing}
          kehikko="thesis"
          space={null}
          scope={scope()}
          primary={primary}
          tiled={tiled}
          onTile={nothing}
        />
      </TooltipProvider>,
    )
  })
  unmount = () => root.unmount()
}


const crownedParts = (made: string[] = []) => ({ crowned: true, others: [{ id: 'kehikot.beta', name: 'Beta' }], onMake: (id?: string) => void made.push(id ?? 'self') })
const otherParts = (made: string[] = []) => ({ crowned: false, others: [{ id: 'kehikot.alpha', name: 'Alpha' }], onMake: (id?: string) => void made.push(id ?? 'self') })
const WORDS = 'Primary agent of this kehikko'

test('with words, the primary wears a crown button beside its name that says what it is', async () => {
  if (!inChild) return
  await header(380, 'open', crownedParts())
  const crown = document.querySelector('header [data-primary-crown]')!
  expect(crown).not.toBeNull()
  expect(crown.getAttribute('aria-label')).toBe(WORDS)
  /* In the box the name gives way in, so it pushes nothing on the right out of the row. */
  expect(crown.closest('[data-header-left]')).not.toBeNull()
  expect(document.querySelector('header [data-primary-badge]')).toBeNull()
})

for (const [width, fold] of [[280, 'open'], [200, 'open'], [380, 'one row'], [200, 'two rows']] as const) {
  test(`compact (${width} px, ${fold}), the icon wears the crown instead, with the same words`, async () => {
    if (!inChild) return
    await header(width, fold, crownedParts())
    const badge = document.querySelector('header [data-primary-badge]')!
    expect(badge).not.toBeNull()
    expect(badge.getAttribute('aria-label')).toBe(WORDS)
    expect(badge.querySelector('svg')).not.toBeNull()
    expect(document.querySelector('header [data-primary-crown]')).toBeNull()
  })
}

test('another agent wears no crown at any width, and its Container menu makes it primary', async () => {
  if (!inChild) return
  const made: string[] = []
  for (const [width, fold] of [[380, 'open'], [280, 'open'], [200, 'open'], [380, 'one row']] as const) {
    await header(width, fold, otherParts(made))
    expect(document.querySelector('[data-primary-crown], [data-primary-badge]')).toBeNull()
    act(() => unmount?.())
    unmount = null
    document.body.innerHTML = ''
  }
  await header(380, 'open', otherParts(made))
  const trigger = document.querySelector<HTMLElement>('header [data-menu="frame"]')!
  await act(async () => {
    trigger.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
    document.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, button: 0 }))
  })
  const row = document.querySelector<HTMLElement>('[data-frame="primary"][data-primary="make"]')!
  expect(row.textContent).toContain('Make primary agent')
  await act(async () => row.click())
  expect(made).toEqual(['self'])
})
