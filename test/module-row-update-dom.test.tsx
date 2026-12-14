import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'

/*
 * Two rules of a module's row in the module list ("Kehikko modules"), rendered from the screenshot page's
 * stand-in (`dev/visual/moduleRowsStandIn.tsx`):
 *
 *  - Its badges are items of the name's line one by one, "What's new" (just updated) first, so it stays beside
 *    the name whenever it alone fits — never dragged under it by the badges after it. The name is never truncated.
 *  - A row with an update waiting (its Update button) has a blue border, a row just updated (its "What's new"
 *    badge) a green one; every other row has the same border, transparent, so the row is the same size every
 *    way. The button and the badge say it in words.
 *
 * Where the badges land at 380, 280 and 200 pixels is measured in a real browser by
 * `dev/visual/module-rows.shots.mjs`; this holds the structure that makes it so.
 *
 * In a process of its own, for the reason `updates-panel.test.tsx` gives: Radix decides at load whether it
 * has a DOM.
 */

const inChild = process.env.MODULE_ROW_UPDATE_DOM === '1'
const TESTS = 3

if (!inChild) {
  test('a module row’s badges and its update border, rendered in a process of its own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], { env: { ...process.env, MODULE_ROW_UPDATE_DOM: '1' }, stdout: 'pipe', stderr: 'pipe' })
    const out = `${run.stdout.toString()}${run.stderr.toString()}`
    if (run.exitCode !== 0) console.error(out)
    expect(run.exitCode).toBe(0)
    expect(out).toMatch(new RegExp(`\\b${TESTS} pass`))
  }, 60_000)
}

let React: typeof import('react')
let act: typeof import('react').act
let createRoot: typeof import('react-dom/client').createRoot
let Rows: typeof import('../dev/visual/moduleRowsStandIn.tsx')
let Notes: typeof import('../dev/visual/moduleUpdatesStandIn.tsx')

beforeAll(async () => {
  if (!inChild) return
  GlobalRegistrator.register()
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  globalThis.fetch = (async (url: string) => {
    const at = String(url)
    if (at.startsWith('/host/release-notes')) return Notes.notesAnswer(at)
    return new Response('{}', { headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  React = await import('react')
  act = React.act
  ;({ createRoot } = await import('react-dom/client'))
  Rows = await import('../dev/visual/moduleRowsStandIn.tsx')
  Notes = await import('../dev/visual/moduleUpdatesStandIn.tsx')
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

async function draw() {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => root.render(React.createElement(Rows.StandInRows)))
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)))
  unmount = () => root.unmount()
}

const rowOf = (id: string) => document.querySelector(`[data-module-row="${id}"]`) as HTMLElement
const boxOf = (id: string) => rowOf(id).querySelector('[data-module-row-box]') as HTMLElement

if (inChild) {
  test('“What’s new” is the first badge, and every badge is an item of the name’s line on its own', async () => {
    await draw()
    const row = rowOf(Rows.UPDATED)
    const line = row.querySelector('[data-module-line]') as HTMLElement
    const toggle = line.querySelector('[data-module-row-toggle]') as HTMLElement
    const group = line.querySelector('[data-module-badges]') as HTMLElement
    /* The group draws no box: each badge wraps by itself, so the ones after "Updated" cannot pull it under the name. */
    expect(line.className).toContain('flex-wrap')
    expect(group.className).toBe('contents')
    expect(group.parentElement).toBe(line)
    expect(toggle.parentElement).toBe(line)
    const each = [...group.children] as HTMLElement[]
    expect(each.length).toBe(2)
    expect(each.every((one) => one.hasAttribute('data-module-badge') && one.className.includes('shrink-0'))).toBe(true)
    /* "What's new" first, right after the name; then Deprecated. No scope chip: the scope is said where it is changed. */
    expect(each[0]!.querySelector('[data-module-updated]')?.textContent).toBe("What's new")
    expect(each[1]!.textContent).toContain('Deprecated')
    expect(row.querySelector('[data-testid="module-scope"]')).toBeNull()
    /* The name wraps its own words and is never cut for them. */
    const name = toggle.querySelector('[data-module-name]') as HTMLElement
    expect(name.textContent).toBe('Release notes')
    expect(name.className).toContain('[overflow-wrap:anywhere]')
    expect(name.className).not.toContain('truncate')
    expect(toggle.className).toContain('max-w-full')
  })

  test('the row with an update has a blue border and its Update button, the row just updated a green one; a plain row neither', async () => {
    await draw()
    const offered = boxOf(Rows.OFFERED)
    expect(rowOf(Rows.OFFERED).hasAttribute('data-offered')).toBe(true)
    expect(offered.className).toContain('border-info')
    expect(offered.className).not.toContain('border-transparent')
    /* Not colour alone: the button says it in words. */
    const button = rowOf(Rows.OFFERED).querySelector('[data-inline-update="ready"]') as HTMLElement
    expect(button.textContent).toBe('Update')
    /* It goes with the status and the "?", which wrap under the name together rather than squeeze it. */
    const trail = rowOf(Rows.OFFERED).querySelector('[data-module-trail]') as HTMLElement
    expect(trail.contains(button)).toBe(true)
    expect(trail.querySelector('[data-module-help-button]')).not.toBeNull()
    expect(trail.className).toContain('ml-auto')
    expect((rowOf(Rows.OFFERED).querySelector('[data-module-line]') as HTMLElement).className).toContain('min-w-36')
    expect(trail.parentElement).toBe(rowOf(Rows.OFFERED).querySelector('[data-module-line]')!.parentElement)
    expect(trail.parentElement!.className).toContain('flex-wrap')
    /* Just updated: the green border, with its "What's new" badge. Neither: nothing. */
    expect(rowOf(Rows.UPDATED).hasAttribute('data-updated')).toBe(true)
    expect(boxOf(Rows.UPDATED).className).toContain('border-success')
    expect(boxOf(Rows.UPDATED).className).not.toContain('border-transparent')
    expect(rowOf(Rows.UPDATED).querySelector('[data-module-whats-new]')?.textContent).toBe("What's new")
    expect(rowOf(Rows.OFFERED).hasAttribute('data-updated')).toBe(false)
    expect(boxOf(Rows.OFFERED).className).not.toContain('border-success')
    expect(boxOf(Rows.PLAIN).className).toContain('border-transparent')
    expect(rowOf(Rows.PLAIN).hasAttribute('data-updated')).toBe(false)
    for (const id of [Rows.UPDATED, Rows.PLAIN]) {
      expect(rowOf(id).hasAttribute('data-offered')).toBe(false)
      expect(boxOf(id).className).not.toContain('border-info')
      expect(rowOf(id).querySelector('[data-inline-update]')).toBeNull()
    }
  })

  test('every row reserves the same border and corners, so the blue or green one moves nothing', async () => {
    await draw()
    const rest = (id: string) =>
      boxOf(id)
        .className.split(/\s+/)
        .filter((one) => one !== 'border-info' && one !== 'border-success' && one !== 'border-transparent')
        .sort()
        .join(' ')
    expect(rest(Rows.OFFERED)).toBe(rest(Rows.UPDATED))
    expect(rest(Rows.OFFERED)).toBe(rest(Rows.PLAIN))
    expect(rest(Rows.OFFERED).split(' ')).toEqual(expect.arrayContaining(['border', 'rounded-md']))
  })
}
