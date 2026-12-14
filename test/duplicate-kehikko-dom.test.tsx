import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'

/*
 * "Duplicate this kehikko…" in the kehikko menu, rendered: the item, the copy asked of the host, the
 * person taken to it, the window that says the original is still in the menu and offers the copy's name
 * at once, and a refusal said in words. In a process of its own for the reason `onboarding-dom.test.tsx`
 * gives: Radix decides at load whether it has a DOM. What the copy holds and that the original is never
 * written are the server's (`from-project.test.ts`).
 */

const inChild = process.env.DUPLICATE_KEHIKKO_DOM === '1'
const TESTS = 4

if (!inChild) {
  test('Duplicate this kehikko, rendered in a process of its own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], {
      env: { ...process.env, DUPLICATE_KEHIKKO_DOM: '1' },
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
let Duplicate: typeof import('../src/canvas/DuplicateKehikko.tsx')
let Canvases: typeof import('../src/canvas/Canvases.tsx').Canvases
let client: typeof import('../src/host/onboardingClient.ts')
let TooltipProvider: typeof import('../src/components/ui/tooltip.tsx').TooltipProvider
let TAKE_DEFAULT: typeof import('../src/shared/fromProject.ts').TAKE_DEFAULT

type Canvas = import('../src/shared/canvases.ts').Canvas

beforeAll(async () => {
  if (!inChild) return
  GlobalRegistrator.register()
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  globalThis.fetch = (async () => new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch
  React = await import('react')
  act = React.act
  ;({ createRoot } = await import('react-dom/client'))
  Duplicate = await import('../src/canvas/DuplicateKehikko.tsx')
  ;({ Canvases } = await import('../src/canvas/Canvases.tsx'))
  client = await import('../src/host/onboardingClient.ts')
  ;({ TooltipProvider } = await import('../src/components/ui/tooltip.tsx'))
  ;({ TAKE_DEFAULT } = await import('../src/shared/fromProject.ts'))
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
})

async function render(node: React.ReactNode) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => root.render(<TooltipProvider>{node}</TooltipProvider>))
  unmount = () => root.unmount()
}

const settle = (ms = 30) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)))
const canvas = (id: number, name: string, placements = 2) => ({ id, key: `k${id}`, name, project: 7, placements: Array.from({ length: placements }, (_, i) => ({ i: `m${i}` })), connections: undefined }) as unknown as Canvas
const WIDE = canvas(1, 'Wide')
const COPY = canvas(2, 'Wide (copy)')
const dialog = () => document.querySelector<HTMLElement>('[data-duplicate-kehikko]')
const field = () => document.querySelector<HTMLInputElement>('#duplicate-name')!
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find((one) => one.textContent?.trim() === text)!
const typeIn = (el: HTMLInputElement, text: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, text)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })

describe('duplicate this kehikko', () => {
  if (!inChild) return

  test('the kehikko menu offers it for the open kehikko, and not with none open', async () => {
    let asked = 0
    const off = client.onDuplicateKehikko(() => void (asked += 1))
    const draw = (open: Canvas | null) =>
      render(<Canvases canvases={[WIDE, canvas(3, 'Narrow')]} open={open} onOpen={() => {}} onCreate={() => {}} onDelete={() => {}} />)
    const openMenu = () => act(async () => void document.querySelector<HTMLElement>('[aria-label="switch kehikko"]')!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 })))
    const item = () => document.querySelector<HTMLElement>('[data-duplicate-kehikko-item]')!
    await draw(WIDE)
    await openMenu()
    expect(item().textContent).toContain('duplicate this kehikko…')
    expect(item().hasAttribute('data-disabled')).toBe(false)
    await act(async () => item().click())
    expect(asked).toBe(1)
    act(() => unmount?.())
    document.body.innerHTML = ''
    await draw(null)
    await openMenu()
    expect(item().hasAttribute('data-disabled')).toBe(true)
    off()
  })

  test('asks the host for a copy beside it, takes the person to it, says the original is still in the menu and offers the name at once', async () => {
    const asked: unknown[] = []
    const made: Canvas[] = []
    const renamed: unknown[] = []
    await render(
      <Duplicate.DuplicateKehikko
        project={7}
        open={WIDE}
        onMade={(one) => void made.push(one)}
        copy={async (body) => (asked.push(body), { canvas: COPY, said: '' })}
        rename={async (...args) => (renamed.push(args), COPY)}
      />,
    )
    await act(async () => client.duplicateKehikko())
    await settle()
    expect(asked).toEqual([{ from: 1, into: 7, name: '', take: TAKE_DEFAULT }])
    expect(made.map((one) => one.id)).toEqual([2])
    expect(dialog()!.textContent).toContain(Duplicate.DUPLICATE_SAYS.copied('Wide'))
    expect(dialog()!.textContent).toContain('Copied. “Wide” is still in the kehikko menu.')
    expect(dialog()!.textContent).toContain(Duplicate.DUPLICATE_SAYS.shared('Wide'))
    expect(field().value).toBe('Wide (copy)')
    expect(document.activeElement).toBe(field())
    /* Keeping the name sends nothing. */
    await act(async () => button('Done').click())
    await settle()
    expect(dialog()).toBeNull()
    expect(renamed).toEqual([])
    expect(made.length).toBe(1)
  })

  test('a name typed is the copy’s: renamed by the host, and the list hears the new name', async () => {
    const made: Canvas[] = []
    const renamed: unknown[] = []
    await render(
      <Duplicate.DuplicateKehikko
        project={7}
        open={WIDE}
        onMade={(one) => void made.push(one)}
        copy={async () => ({ canvas: COPY, said: '' })}
        rename={async (id, edit) => (renamed.push([id, edit]), { ...COPY, name: edit.name! } as Canvas)}
      />,
    )
    await act(async () => client.duplicateKehikko())
    await settle()
    await typeIn(field(), 'Wide, trying tabs')
    await act(async () => button('Rename').click())
    await settle()
    expect(renamed).toEqual([[2, { name: 'Wide, trying tabs' }]])
    expect(made.map((one) => [one.id, one.name])).toEqual([
      [2, 'Wide (copy)'],
      [2, 'Wide, trying tabs'],
    ])
    expect(dialog()).toBeNull()
  })

  test('a refusal is said in words, and nobody is taken anywhere', async () => {
    const made: Canvas[] = []
    await render(
      <Duplicate.DuplicateKehikko
        project={7}
        open={WIDE}
        onMade={(one) => void made.push(one)}
        copy={async () => {
          throw new Error('Thesis’s folder is not there, so no kehikko was made in it.')
        }}
      />,
    )
    await act(async () => client.duplicateKehikko())
    await settle()
    expect(made).toEqual([])
    expect(document.querySelector('[data-duplicate-trouble]')!.textContent).toBe('Nothing was copied: Thesis’s folder is not there, so no kehikko was made in it.')
  })
})
