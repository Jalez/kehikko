import { afterEach, expect, test } from 'bun:test'

import { LID_WORDS, lidDoor, lidSays, readAgainIn, readLidStatus, type LidStatus } from '../src/host/lidClosed.ts'

/*
 * "Keep working with the lid closed", the page's half: the shell's answer read strictly, what each
 * state says, and the door through `__TAURI_INTERNALS__`. The machine half (pmset, the admin prompt,
 * undo on quit, crash and battery) is tested in kehikko-desktop `src-tauri/src/lid.rs` with a fake.
 */

const base: LidStatus = {
  version: 1,
  state: 'off',
  wanted: false,
  onlyOnPower: true,
  sleepDisabled: false,
  setByKehikot: false,
  onPower: true,
  busy: false,
  error: null,
}
const at = (patch: Partial<LidStatus>): LidStatus => ({ ...base, ...patch })

const g = globalThis as { __TAURI_INTERNALS__?: unknown }
afterEach(() => {
  delete g.__TAURI_INTERNALS__
})

test('only a whole status is read; anything else is nothing', () => {
  expect(readLidStatus(base)).toEqual(base)
  expect(readLidStatus({ ...base, state: 'sideways' })).toBeNull()
  expect(readLidStatus({ ...base, sleepDisabled: 'yes' })).toBeNull()
  expect(readLidStatus(null)).toBeNull()
})

test('every state says itself in words, and only the two the person can fix offer Try again', () => {
  const states = ['unavailable', 'asking', 'off', 'on', 'battery', 'needs-you', 'stuck', 'elsewhere'] as const
  for (const state of states) {
    const said = lidSays(at({ state }))
    expect(said.says.length).toBeGreaterThan(10)
    expect(said.retry).toBe(state === 'needs-you' || state === 'stuck')
  }
  expect(lidSays(at({ state: 'stuck', setByKehikot: true, sleepDisabled: true })).says).toContain('still set never to sleep')
  expect(lidSays(at({ state: 'stuck' })).tone).toBe('bad')
  expect(lidSays(at({ state: 'battery', wanted: true })).says).toContain('when power returns')
  expect(lidSays(at({ state: 'elsewhere', sleepDisabled: true })).says).toContain('something other than Kehikot')
  expect(lidSays(at({ state: 'on', sleepDisabled: true, setByKehikot: false })).says).toContain('something other than Kehikot')
  expect(lidSays(at({ state: 'needs-you', error: 'pmset: boom' })).says).toContain('pmset: boom')
})

test('it reads again quickly while macOS asks, slowly otherwise, and not at all without a shell', () => {
  expect(readAgainIn(at({ state: 'asking', busy: true }))).toBe(1000)
  expect(readAgainIn(base)).toBe(5000)
  expect(readAgainIn(null)).toBeNull()
})

test('no shell is no door; a shell without the commands answers nothing', async () => {
  expect(lidDoor()).toBeNull()
  g.__TAURI_INTERNALS__ = { invoke: async () => Promise.reject(new Error('Command lid_status not found')) }
  expect(await lidDoor()!.status()).toBeNull()
  expect(LID_WORDS.noShell).toContain('Kehikot app')
})

test('the door asks the shell by name, and a press carries only the two switches', async () => {
  const calls: [string, unknown][] = []
  g.__TAURI_INTERNALS__ = {
    invoke: async (cmd: string, payload?: unknown) => {
      calls.push([cmd, payload])
      return cmd === 'set_lid' ? at({ state: 'asking', wanted: true, busy: true }) : base
    },
  }
  const door = lidDoor()!
  expect(await door.status()).toEqual(base)
  expect((await door.set({ wanted: true }))!.state).toBe('asking')
  await door.set({})
  expect(calls).toEqual([
    ['lid_status', undefined],
    ['set_lid', { wanted: true }],
    ['set_lid', {}],
  ])
})
