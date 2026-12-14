import { afterEach, describe, expect, test } from 'bun:test'

import { appEngine, connect, readStatus, type AppUpdateStatus } from '../src/host/appUpdate.ts'
import { appRow, indicator, ON_FOCUS_AFTER_MS, shouldCheckOnOpen, moduleNote, moduleRow, restartNowWord, previewAll, previewText, stateText, updateRows, type UpdateRow } from '../src/host/updateModel.ts'
import { STARTED_OUTSIDE } from '../src/host/restartModule.ts'
import type { Reading } from '../src/host/updates.ts'

/* One update model: the desktop app's updater and the module checkouts, read
   into the same rows and summed up into one header line. */

const status = (more: Partial<AppUpdateStatus> = {}): AppUpdateStatus => ({
  enabled: true,
  current: '0.1.1',
  state: 'uptodate',
  version: null,
  progress: null,
  error: null,
  checkedAt: 1,
  ...more,
})

const checkout = (id: string, behind: number, more: Partial<Reading> = {}): Reading => ({
  id,
  name: id,
  dir: `/${id}`,
  branch: 'main',
  commit: 'abc1234',
  dirty: false,
  upstream: 'origin/main',
  behind,
  ahead: 0,
  incoming: [],
  fetchFailed: null,
  blocked: behind ? null : 'already up to date',
  ...more,
})

describe('the app row', () => {
  test('is absent without an engine, and when the engine never checks', () => {
    expect(appRow(null)).toBeNull()
    expect(appRow(status({ enabled: false }))).toBeNull()
  })

  test('maps every engine state onto the shared vocabulary', () => {
    const at = (more: Partial<AppUpdateStatus>) => appRow(status(more))!
    expect(at({ state: 'idle' }).state).toBe('unknown')
    expect(at({ state: 'checking' }).state).toBe('checking')
    expect(at({ state: 'uptodate' }).state).toBe('uptodate')
    const downloading = at({ state: 'downloading', version: '0.1.2', progress: 0.45 })
    expect(downloading).toMatchObject({ state: 'updating', activity: 'downloading', progress: 0.45, version: '0.1.2' })
    expect(at({ state: 'downloading', progress: 7 }).progress).toBe(1)
    expect(at({ state: 'installing', version: '0.1.2' })).toMatchObject({ state: 'updating', activity: 'installing' })
    expect(at({ state: 'ready', version: '0.1.2' })).toMatchObject({ state: 'ready', version: '0.1.2' })
    expect(at({ state: 'failed', error: 'signature mismatch' })).toMatchObject({ state: 'failed', reason: 'signature mismatch' })
    expect(at({ state: 'failed' }).reason).toContain('did not say why')
  })
})

describe('a module row', () => {
  test('maps checkouts and what was just done onto the same vocabulary', () => {
    expect(moduleRow(checkout('a', 0), null, null).state).toBe('uptodate')
    expect(moduleRow(checkout('a', 2), null, null)).toMatchObject({ state: 'available', behind: 2 })
    expect(moduleRow(checkout('a', 2, { blocked: 'there are uncommitted changes' }), null, null)).toMatchObject({
      state: 'blocked',
      reason: 'there are uncommitted changes',
    })
    expect(moduleRow(checkout('a', 0, { fetchFailed: 'offline' }), null, null).state).toBe('failed')
    expect(moduleRow({ id: 'u', name: 'u', dir: '/u', error: 'not a git checkout' }, null, null)).toMatchObject({
      state: 'failed',
      reason: 'not a git checkout',
    })
    expect(moduleRow(checkout('a', 2), null, 'updating')).toMatchObject({ state: 'updating', activity: 'updating' })
    expect(moduleRow(checkout('a', 2), { kind: 'failed', why: 'no' }, null)).toMatchObject({ state: 'failed', reason: 'no' })
    const updated = { kind: 'updated', note: 'Updated', installFailed: null } as const
    expect(moduleRow(checkout('a', 0), { ...updated, restart: null }, null).state).toBe('uptodate')
    /* Only the host's own checkout is ever left waiting on a restart, and it is not the app's `ready`. */
    expect(moduleRow(checkout('host', 0), { ...updated, restart: 'host' }, null).state).toBe('reopen')
  })

  test('every step of an update is the one `updating` state, with its own words', () => {
    expect(stateText(moduleRow(checkout('a', 2), null, 'updating'))).toBe('Updating…')
    expect(stateText(moduleRow(checkout('a', 0), null, 'installing'))).toBe('Installing what changed…')
    expect(stateText(moduleRow(checkout('a', 0), null, 'restarting'))).toBe('Restarting…')
  })

  test('a running module that is kept is offered "Restart anyway" wherever its restart is refused, and nowhere else', () => {
    /* The refusal came back from a press, flagged by the server. */
    const refused = moduleRow(checkout('a', 0), { kind: 'failed', why: 'a is running, and its registration says to keep it.', retry: true, kept: true }, null, undefined, { kept: true })
    expect(refused).toMatchObject({ state: 'failed', retry: true, anyway: true })
    /* Only while the server says it is kept AND running now: one that has stopped since is started by Try again. */
    expect(moduleRow(checkout('a', 0), { kind: 'failed', why: 'a is running, and its registration says to keep it.', retry: true, kept: true }, null).anyway).toBeUndefined()
    /* And somebody's own copy answering for it: no restart at all, the sentence names their act. */
    expect(moduleRow(checkout('a', 0), null, null, undefined, { kept: true, outside: true })).toMatchObject({ state: 'failed', reason: STARTED_OUTSIDE })
    expect(moduleRow(checkout('a', 0), null, null, undefined, { outside: true }).retry).toBeUndefined()
    /* Or the server said so on a check: left on old code, or behind by its own build. */
    expect(moduleRow(checkout('a', 0), null, null, undefined, { stale: 'kept', kept: true })).toMatchObject({ state: 'previous', anyway: true })
    expect(moduleRow(checkout('a', 0), null, null, undefined, { older: 'older code', kept: true })).toMatchObject({ state: 'previous', anyway: true })
    /* A module that is not kept, a failure that is not a refusal, and a level row never get it. */
    expect(moduleRow(checkout('a', 0), { kind: 'failed', why: 'it stopped again', retry: true }, null).anyway).toBeUndefined()
    expect(moduleRow(checkout('a', 0), { kind: 'failed', why: 'cancelled', kept: true }, null).anyway).toBeUndefined()
    expect(moduleRow(checkout('a', 0), null, null, undefined, { stale: 'somebody else’s process' }).anyway).toBeUndefined()
    expect(moduleRow(checkout('a', 0), null, null, undefined, { kept: true })).toMatchObject({ state: 'uptodate' })
    expect(moduleRow(checkout('a', 0), null, null, undefined, { kept: true }).anyway).toBeUndefined()
    /* While it is being restarted there is no button at all. */
    expect(moduleRow(checkout('a', 0), null, 'restarting', undefined, { stale: 'kept', kept: true }).anyway).toBeUndefined()
  })

  test('a kept module is told plainly, and its button says what restarting costs', () => {
    const kept = moduleRow({ ...checkout('terminal', 0), name: 'Terminal' }, null, null, undefined, { stale: 'its registration says to keep it, and so on.', kept: true })
    expect(kept.reason).toBe('Terminal is running the previous version. Restart it to update.')
    expect(kept.holds).toBeUndefined()
    const holding = moduleRow({ ...checkout('terminal', 0), name: 'Terminal' }, null, null, undefined, { kept: true, holds: true })
    expect(holding.holds).toBe(true)
    expect(restartNowWord(holding)).toBe('Restart now (ends its shells)')
    expect(restartNowWord(kept)).toBe('Restart now')
  })

  test('a kept module updated while it ran is running the previous version: not a failure, and its one button is Restart now', () => {
    const terminal = { ...checkout('kehikot.terminal', 0), name: 'Terminal' }
    /* What a check says of it: the server's own build identity, or left on old code. */
    for (const told of [{ older: 'Terminal is running older code than its checkout.' }, { stale: 'its registration says to keep it.' }]) {
      const row = moduleRow(terminal, null, null, undefined, { ...told, kept: true, holds: true })
      expect(row).toMatchObject({ state: 'previous', anyway: true, holds: true })
      expect(row.retry).toBeUndefined()
      expect(stateText(row)).toBe('Terminal is running the previous version. Restart it to update; restarting ends the shells running in it.')
      expect(restartNowWord(row)).toBe('Restart now (ends its shells)')
    }
    /* What this page's own update came to. */
    const updated = moduleRow(terminal, { kind: 'failed', why: 'kept', retry: true, kept: true, previous: true }, null, undefined, { holds: true, kept: true })
    expect(updated).toMatchObject({ state: 'previous', anyway: true, reason: 'Terminal is running the previous version. Restart it to update; restarting ends the shells running in it.' })
    /* A refused "Restart now" is a failure, said in the server's words, with the same one button. */
    const refused = moduleRow(terminal, { kind: 'failed', why: 'not restarted', retry: true, kept: true }, null, undefined, { kept: true })
    expect(refused).toMatchObject({ state: 'failed', reason: 'not restarted', anyway: true })
  })

  test('what the server says is read when this page did nothing: an update still running, a module left on old code', () => {
    /* A page that reloaded mid-update has no outcome and no press of its own. */
    expect(moduleRow(checkout('a', 0), null, null, undefined, { phase: 'restarting' })).toMatchObject({
      state: 'updating',
      activity: 'restarting',
    })
    const stale = moduleRow(checkout('a', 0), null, null, undefined, { stale: 'its registration says to keep it.' })
    expect(stale).toMatchObject({ state: 'failed', retry: true })
    expect(stale.reason).toBe("Updated, but it wasn't restarted, so it may still be the old version: its registration says to keep it.")
    /* New commits since: the update is what is offered, not a retry that would hide it. */
    expect(moduleRow(checkout('a', 2), null, null, undefined, { stale: 'kept' })).toMatchObject({ state: 'available', behind: 2 })
    /* Its own build identity says it is behind its checkout: the server's sentence as it is, and the button restarts. */
    const older = moduleRow(checkout('a', 0), null, null, undefined, { older: 'Notes is running older code than its checkout.', stale: 'kept' })
    expect(older).toMatchObject({ state: 'failed', retry: true, retryWord: 'Restart', reason: 'Notes is running older code than its checkout.' })
    expect(stale.retryWord).toBeUndefined()
    expect(moduleRow(checkout('a', 2), null, null, undefined, { older: 'x' })).toMatchObject({ state: 'available', behind: 2 })
    /* This page's own outcome is newer than the last check. */
    expect(moduleRow(checkout('a', 0), { kind: 'updated', note: 'n', restart: null, installFailed: null }, null, undefined, { stale: 'x' }).state).toBe('uptodate')
  })

  test('a module that did not come back can be retried; a refusal to update cannot', () => {
    expect(moduleRow(checkout('a', 0), { kind: 'failed', why: 'no', retry: true }, null).retry).toBe(true)
    expect(moduleRow(checkout('a', 2), { kind: 'failed', why: 'no' }, null).retry).toBe(false)
  })

  test('the sentence a module ends on never asks for a restart', () => {
    for (const ran of ['page', 'restarted', 'started', 'idle'] as const) {
      expect(moduleNote({ ran }).toLowerCase()).not.toContain('restart it')
      expect(moduleNote({ ran }).toLowerCase()).not.toContain('restart to')
    }
    expect(moduleNote({ ran: 'restarted' })).toBe('Updated and restarted; anything it was running was ended.')
    expect(moduleNote({ ran: 'page' })).toBe('Updated. Only its page changed, so it reloads by itself.')
    /* Not running and on no open kehikko: said as it is, not as "running". */
    expect(moduleNote({ ran: 'idle' })).toBe("Updated. It isn't running right now; you'll get the new version next time you open a kehikko that uses it.")
  })
})

describe('the rows together', () => {
  test('put the app first, then the modules in order; no app row without an engine', () => {
    const modules = [checkout('notes', 1), checkout('paper', 0)]
    expect(updateRows(status(), modules, {}, null).map((r) => r.id)).toEqual(['app', 'notes', 'paper'])
    expect(updateRows(null, modules, {}, null).map((r) => r.id)).toEqual(['notes', 'paper'])
    expect(updateRows(status({ enabled: false }), modules, {}, null).map((r) => r.id)).toEqual(['notes', 'paper'])
    expect(updateRows(null, modules, {}, { id: 'notes', phase: 'updating' })[0]?.state).toBe('updating')
  })
})

describe('the header indicator', () => {
  const rows = (app: Partial<AppUpdateStatus> | null, modules: Reading[] = []) =>
    updateRows(app ? status(app) : null, modules, {}, null)

  test('says nothing when everything is up to date, checking, or not checked', () => {
    expect(indicator(rows({ state: 'uptodate' }, [checkout('a', 0)]))).toBeNull()
    expect(indicator(rows({ state: 'checking' }))).toBeNull()
    expect(indicator(rows({ state: 'idle' }))).toBeNull()
    expect(indicator(rows(null, [checkout('a', 0)]))).toBeNull()
    expect(indicator([])).toBeNull()
  })

  test('a download shows its version and percent, and wins over everything else', () => {
    const shown = indicator(rows({ state: 'downloading', version: '0.1.2', progress: 0.45 }, [checkout('a', 3)]))
    expect(shown).toEqual({ label: 'Downloading Kehikot 0.1.2 · 45%', tone: 'busy' })
    expect(indicator(rows({ state: 'downloading', version: '0.1.2' }))?.label).toBe('Downloading Kehikot 0.1.2')
    expect(indicator(rows({ state: 'installing', version: '0.1.2' }))?.label).toBe('Installing Kehikot 0.1.2')
  })

  test('a ready update asks for a restart, before counting updates', () => {
    expect(indicator(rows({ state: 'ready', version: '0.1.2' }, [checkout('a', 1)]))).toEqual({
      label: 'Restart to update',
      tone: 'action',
    })
  })

  test('"Restart to update" is the desktop app and nothing else', () => {
    /* A module just updated, one left on old code, one that failed to come
       back, one mid-restart: none of them puts those words in the header. */
    const outcomes = {
      a: { kind: 'updated', note: 'Updated — running the new code.', restart: null, installFailed: null },
      b: { kind: 'failed', why: 'it did not start', retry: true },
    } as const
    const told = { c: { stale: 'kept' }, d: { phase: 'restarting' } } as const
    const modules = updateRows(null, ['a', 'b', 'c', 'd'].map((id) => checkout(id, 0)), outcomes, null, {}, told)
    expect(modules.some((row) => row.state === 'ready')).toBe(false)
    expect(indicator(modules)).toEqual({ label: 'Restarting d', tone: 'busy' })
    expect(indicator(modules.filter((row) => row.id !== 'd'))).toBeNull()
    /* The host's own checkout says it is the host. */
    const host = updateRows(null, [checkout('host', 0)], { host: { kind: 'updated', note: '', restart: 'host', installFailed: null } }, null)
    expect(indicator(host)).toEqual({ label: 'Restart Kehikot', tone: 'action' })
    /* And the app's own update still wins the words. */
    const both = updateRows(status({ state: 'ready', version: '0.1.2' }), [checkout('host', 0)], { host: { kind: 'updated', note: '', restart: 'host', installFailed: null } }, null)
    expect(indicator(both)?.label).toBe('Restart to update')
  })

  test('counts the updates that can be taken, not the blocked or unreachable ones', () => {
    const modules = [
      checkout('a', 1),
      checkout('b', 4),
      checkout('c', 2),
      checkout('d', 1, { blocked: 'there are uncommitted changes' }),
      checkout('e', 0, { fetchFailed: 'offline' }),
    ]
    expect(indicator(rows(null, modules))).toEqual({ label: '3 updates', tone: 'info' })
    expect(indicator(rows(null, [checkout('a', 1)]))?.label).toBe('1 update')
    expect(indicator(rows(null, [modules[3]!, modules[4]!]))).toBeNull()
  })

  test('a module being updated, and an app update that failed', () => {
    expect(indicator(updateRows(null, [checkout('notes', 1)], {}, { id: 'notes', phase: 'updating' }))?.label).toBe('Updating notes')
    expect(indicator(rows({ state: 'failed', error: 'x' }))).toEqual({ label: 'Update failed', tone: 'error' })
  })
})

describe('the words for a row', () => {
  const app = (more: Partial<AppUpdateStatus>) => appRow(status(more)) as UpdateRow
  test('read the same for the app and a module', () => {
    expect(stateText(app({ state: 'uptodate' }))).toBe('Up to date')
    expect(stateText(moduleRow(checkout('a', 0), null, null))).toBe('Up to date')
    expect(stateText(app({ state: 'downloading', version: '0.1.2', progress: 0.3 }))).toBe('Downloading 0.1.2 · 30%')
    expect(stateText(app({ state: 'ready', version: '0.1.2' }))).toBe('Kehikot 0.1.2 is ready — restart to update')
    expect(stateText(app({ state: 'failed', error: 'offline' }))).toBe('Failed: offline')
    expect(stateText(moduleRow(checkout('a', 2), null, null))).toBe('2 new commits')
    expect(stateText(moduleRow(checkout('a', 2, { blocked: 'uncommitted changes' }), null, null))).toBe(
      'Not updated automatically: uncommitted changes',
    )
    expect(stateText({ ...moduleRow(checkout('a', 0), null, null), state: 'pinned', version: 'v1.2' })).toBe('Pinned to v1.2')
  })
})

describe('the engine', () => {
  const g = globalThis as { __TAURI_INTERNALS__?: unknown; kehikotAppUpdate?: (s: unknown) => void }
  afterEach(() => {
    delete g.__TAURI_INTERNALS__
    delete g.kehikotAppUpdate
  })

  test('is absent outside the desktop app, and a refused command reads as no status', async () => {
    expect(appEngine()).toBeNull()
    expect(connect(() => {}).engine).toBeNull()
    expect(g.kehikotAppUpdate).toBeUndefined()
    g.__TAURI_INTERNALS__ = { invoke: async () => Promise.reject(new Error('not allowed')) }
    expect(await appEngine()!.status()).toBeNull()
    expect(readStatus({ nonsense: true })).toBeNull()
  })

  test('connect asks for the status once, then follows the push, and stops cleanly', async () => {
    const calls: string[] = []
    g.__TAURI_INTERNALS__ = {
      invoke: async (cmd: string) => {
        calls.push(cmd)
        return status({ state: 'checking' })
      },
    }
    const seen: string[] = []
    const link = connect((s) => seen.push(s.state))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(calls).toEqual(['update_status'])
    g.kehikotAppUpdate?.(status({ state: 'downloading', progress: 0.1 }))
    g.kehikotAppUpdate?.('garbage')
    expect(seen).toEqual(['checking', 'downloading'])
    link.stop()
    expect(g.kehikotAppUpdate).toBeUndefined()
  })
})

describe('what an update will do, said before the press', () => {
  test('one short line per kind, in the host’s voice', () => {
    expect(previewText('restart')).toBe('It will be restarted, which ends anything it is running.')
    expect(previewText('page')).toBe('Only its page changes; nothing is restarted.')
    expect(previewText('self')).toBe('It restarts itself on this change, which ends anything it is running.')
    expect(previewText('kept')).toBe("It's set to stay running, so Kehikot won't restart it. Its page may still reload.")
  })

  test('"Update all" names the ones that end what they are running, and says nothing when none do', () => {
    expect(previewAll([{ name: 'terminal', preview: 'restart' }, { name: 'notes', preview: 'page' }, { name: 'paper', preview: undefined }])).toBe(
      'terminal will be restarted, which ends anything it is running.',
    )
    expect(previewAll([{ name: 'terminal', preview: 'self' }, { name: 'paper', preview: 'restart' }, { name: 'tests', preview: 'restart' }])).toBe(
      'terminal, paper and tests will be restarted, which ends anything they are running.',
    )
    expect(previewAll([{ name: 'notes', preview: 'page' }, { name: 'slides', preview: 'kept' }, { name: 'paper', preview: undefined }])).toBeNull()
  })
})

describe('what opening the menu checks', () => {
  const now = 10_000_000
  const stale = now - ON_FOCUS_AFTER_MS - 1
  test('a stale app is checked, a fresh one is not', () => {
    expect(shouldCheckOnOpen(now, now, status({ checkedAt: stale })).app).toBe(true)
    expect(shouldCheckOnOpen(now, now, status({ checkedAt: null })).app).toBe(true)
    expect(shouldCheckOnOpen(now, now, status({ checkedAt: now - 1000 })).app).toBe(false)
  })
  test('a busy app is left alone', () => {
    for (const state of ['checking', 'downloading', 'ready', 'installing'] as const) {
      expect(shouldCheckOnOpen(now, now, status({ state, checkedAt: stale })).app).toBe(false)
    }
    expect(shouldCheckOnOpen(now, now, status({ state: 'failed', checkedAt: stale })).app).toBe(true)
  })
  test('no engine or a disabled one is not checked', () => {
    expect(shouldCheckOnOpen(now, now, null).app).toBe(false)
    expect(shouldCheckOnOpen(now, now, status({ enabled: false, checkedAt: stale })).app).toBe(false)
  })
  test('the modules keep the same threshold', () => {
    expect(shouldCheckOnOpen(now, stale, null).modules).toBe(true)
    expect(shouldCheckOnOpen(now, now - 1000, null).modules).toBe(false)
  })
})
