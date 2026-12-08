import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterAll, beforeAll, expect, test } from 'bun:test'

import type { LidDoor, LidStatus } from '../src/host/lidClosed.ts'

/*
 * Settings › This computer › Keep working with the lid closed, rendered with a fake shell. In a
 * process of its own for the reason `header-menus.test.tsx` gives (Radix decides at load whether
 * it has a DOM).
 */

const inChild = process.env.LID_CLOSED_DOM === '1'
const TESTS = 4

if (!inChild) {
  test('the lid-closed setting, rendered in a process of its own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], { env: { ...process.env, LID_CLOSED_DOM: '1' }, stdout: 'pipe', stderr: 'pipe' })
    const out = `${run.stdout.toString()}${run.stderr.toString()}`
    if (run.exitCode !== 0) console.error(out)
    expect(run.exitCode).toBe(0)
    expect(out).toMatch(new RegExp(`\\b${TESTS} pass`))
  }, 60_000)
}

let React: typeof import('react')
let act: typeof import('react').act
let createRoot: typeof import('react-dom/client').createRoot
let UI: typeof import('../src/canvas/LidClosedSettings.tsx')

beforeAll(async () => {
  if (!inChild) return
  GlobalRegistrator.register()
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  React = await import('react')
  act = React.act
  ;({ createRoot } = await import('react-dom/client'))
  UI = await import('../src/canvas/LidClosedSettings.tsx')
})

afterAll(async () => {
  if (!inChild) return
  await GlobalRegistrator.unregister()
})

const OFF: LidStatus = { version: 1, state: 'off', wanted: false, onlyOnPower: true, sleepDisabled: false, setByKehikot: false, onPower: true, busy: false, error: null }

/** A shell in memory: answers `now`, and records each press, answering what `after` makes of it. */
function fake(start: LidStatus | null, after: (change: { wanted?: boolean; onlyOnPower?: boolean }) => LidStatus | null = () => start) {
  let now = start
  const presses: unknown[] = []
  const door: LidDoor = {
    status: async () => now,
    set: async (change) => {
      presses.push(change)
      now = after(change)
      return now
    },
  }
  return { door, presses }
}

async function draw(door: LidDoor | null) {
  document.body.innerHTML = ''
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => root.render(<UI.LidClosedSettings door={door} />))
  await act(async () => {})
  return () => act(() => root.unmount())
}

const q = (selector: string) => document.querySelector<HTMLElement>(selector)
const click = (el: HTMLElement | null) => act(async () => el!.click())
const shown = () => q('[data-lid-closed]')!.getAttribute('data-lid-closed')

test('turning it on explains first, then asks; turning it off asks at once', async () => {
  if (!inChild) return
  const shell = fake(OFF, (change) => (change.wanted ? { ...OFF, state: 'on', wanted: true, sleepDisabled: true, setByKehikot: true } : OFF))
  const done = await draw(shell.door)
  expect(shown()).toBe('off')
  expect(q('[data-lid-says]')!.textContent).toContain('Off')
  await click(q('button[role="switch"]'))
  expect(shell.presses).toEqual([])
  expect(q('[data-lid-explain]')!.textContent).toContain('runs warm')
  expect(q('[data-lid-explain]')!.textContent).toContain('never sees the password')
  await click(q('[data-lid-ask]'))
  expect(shell.presses).toEqual([{ wanted: true }])
  expect(shown()).toBe('on')
  await click(q('button[role="switch"]'))
  expect(shell.presses).toEqual([{ wanted: true }, { wanted: false }])
  expect(shown()).toBe('off')
  await done()
})

test('a declined undo says the Mac still never sleeps, and Try again asks again', async () => {
  if (!inChild) return
  const stuck: LidStatus = { ...OFF, state: 'stuck', sleepDisabled: true, setByKehikot: true }
  const shell = fake(stuck, () => OFF)
  const done = await draw(shell.door)
  expect(q('[data-lid-says]')!.textContent).toContain('still set never to sleep')
  await click(q('[data-lid-retry]'))
  expect(shell.presses).toEqual([{}])
  expect(q('[data-lid-retry]')).toBeNull()
  await done()
})

test('the machine’s own state is shown even when something else set it', async () => {
  if (!inChild) return
  const done = await draw(fake({ ...OFF, state: 'elsewhere', sleepDisabled: true }).door)
  expect(q('[data-lid-says]')!.textContent).toContain('something other than Kehikot')
  expect(q('[data-lid-retry]')).toBeNull()
  await done()
})

test('in a browser, or an app without it, it says so', async () => {
  if (!inChild) return
  let done = await draw(null)
  expect(q('[data-lid-closed="none"]')!.textContent).toContain('Kehikot app for macOS')
  await done()
  done = await draw(fake(null).door)
  expect(q('[data-lid-closed="none"]')!.textContent).toContain('Update the app')
  await done()
})
