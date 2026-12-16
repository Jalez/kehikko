import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterAll, beforeAll, expect, test } from 'bun:test'

/*
 * The UI state matrix (`dev/visual/uiStatesStandIn.tsx`), drawn in happy-dom and held to every rule of
 * `docs/ui-rules.md` that the DOM alone can say (`checkUi` in `test/ui/invariants.js`): a module row in each
 * of its lifecycle states, update rows offered, updating and failed, header menus in words, icons and folded.
 * The layout rules (overflow, clipping, overlap, shift) are measured on the same matrix in real browsers at
 * 380, 280 and 200 pixels by `dev/visual/ui-states.shots.mjs`.
 *
 * A violation fails unless `test/ui/allowlist.json` lists it. `UI_MATRIX_REPORT=1` prints every violation,
 * allowed or not.
 *
 * In a process of its own, for the reason `updates-panel.test.tsx` gives: Radix decides at load whether it
 * has a DOM.
 */

const inChild = process.env.UI_STATE_MATRIX === '1'
const TESTS = 2

if (!inChild) {
  test('every component with a lifecycle keeps the UI rules in every state, rendered in a process of its own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], { env: { ...process.env, UI_STATE_MATRIX: '1' }, stdout: 'pipe', stderr: 'pipe' })
    const out = `${run.stdout.toString()}${run.stderr.toString()}`
    if (run.exitCode !== 0 || process.env.UI_MATRIX_REPORT === '1') console.error(out)
    expect(run.exitCode).toBe(0)
    expect(out).toMatch(new RegExp(`\\b${TESTS} pass`))
  }, 90_000)
}

let React: typeof import('react')
let act: typeof import('react').act
let createRoot: typeof import('react-dom/client').createRoot
let Matrix: typeof import('../../dev/visual/uiStatesStandIn.tsx')
let checkUi: typeof import('./invariants.js').checkUi
let allowed: typeof import('./allow.mjs').allowed

beforeAll(async () => {
  if (!inChild) return
  GlobalRegistrator.register()
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  globalThis.fetch = (async () => new Response('{}', { headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch
  React = await import('react')
  act = React.act
  ;({ createRoot } = await import('react-dom/client'))
  Matrix = await import('../../dev/visual/uiStatesStandIn.tsx')
  ;({ checkUi } = await import('./invariants.js'))
  ;({ allowed } = await import('./allow.mjs'))
})

afterAll(async () => {
  if (inChild) await GlobalRegistrator.unregister()
})

async function draw() {
  document.body.innerHTML = ''
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  Matrix.standInJobs()
  await act(async () => root.render(React.createElement(Matrix.StateMatrix)))
  await act(async () => new Promise((resolve) => setTimeout(resolve, 30)))
  return () => act(() => root.unmount())
}

if (inChild) {
  test('the matrix draws every state it claims to', async () => {
    const done = await draw()
    for (const id of Object.values(Matrix.ROWS)) expect(document.querySelector(`[data-module-row="${id}"]`), id).not.toBeNull()
    /* The states that run a job show its progress; the failed one says why. */
    expect(document.querySelector(`[data-module-row="${Matrix.ROWS.updating}"] [data-testid="step-progress"]`)).not.toBeNull()
    expect(document.querySelector(`[data-module-row="${Matrix.ROWS.installing}"] [data-testid="step-progress"]`)).not.toBeNull()
    expect(document.querySelector(`[data-module-row="${Matrix.ROWS.failed}"] [data-testid="step-failed"]`)).not.toBeNull()
    for (const mode of Matrix.MODES) expect(document.querySelector(`[data-matrix-header="${mode}"] [data-menu]`), mode).not.toBeNull()
    /* The bar folded, as under 480 pixels: one named "⋯" (gh#847). */
    expect(document.querySelector('[data-matrix-bar="folded"] [data-bar-more]')?.getAttribute('aria-label')).toBeTruthy()
    done()
  })

  test('no violation of the UI rules that the allow list does not hold', async () => {
    const done = await draw()
    const found = checkUi(document, { layout: false })
    const fresh = found.filter((one) => !allowed(one))
    for (const one of found) console.log(`ui-invariants: ${allowed(one) ? "allowed" : "NEW"} ${one.rule} — who ${one.who} — at ${one.where} — ${one.detail}`)
    done()
    expect(fresh.map((one) => `${one.rule} — ${one.where} — ${one.detail}`)).toEqual([])
  })
}
