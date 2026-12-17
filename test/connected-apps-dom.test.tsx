import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { expect, test } from 'bun:test'

import { PAGE_ONLY } from '../server/guard.ts'
import type { ConnectedAppShown } from '../src/shared/connectWords.ts'

/* Settings › Connected apps: where each kind of an app goes, and the one edit each control posts. In a process of its
   own, as every DOM test here is (`tracker-settings-dom.test.tsx`). */

const APP: ConnectedAppShown = {
  id: 'storefront',
  name: 'Storefront',
  said: null,
  version: null,
  projects: [1],
  kinds: [],
  created: 1,
  lastAt: null,
  events: 3,
  rows: [
    { kind: 'agent.request', said: 'none sent yet', route: null },
    { kind: 'bug.runtime', said: '3 sent', route: { spaces: ['game/bugs'], to: ['inbox', 'agents'], start: false } },
    { kind: '*', said: 'Every other kind', route: { spaces: [], to: ['inbox'], start: false } },
  ],
  spaces: [
    { path: '/', name: 'Root' },
    { path: 'game/bugs', name: 'Game › Bugs' },
    { path: 'shop', name: 'Shop' },
  ],
}

if (process.env.CONNECTED_APPS_DOM !== '1') {
  test('Settings › Connected apps, rendered in a process of its own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], { env: { ...process.env, CONNECTED_APPS_DOM: '1' }, stdout: 'pipe', stderr: 'pipe' })
    const out = `${run.stdout.toString()}${run.stderr.toString()}`
    if (run.exitCode !== 0) console.error(out)
    expect(run.exitCode).toBe(0)
    expect(out).toMatch(/\b1 pass/)
  }, 60_000)

  test('a route is the page’s alone to post', () => {
    expect(PAGE_ONLY).toContain('/host/connect/routes')
  })
} else {
  test('a row per kind, an unrouted one said so, and each control one edit', async () => {
    GlobalRegistrator.register()
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const { act, createElement } = await import('react')
    const { createRoot } = await import('react-dom/client')
    const { ConnectedAppsPage } = await import('../src/canvas/ConnectedApps.tsx')
    const posted: unknown[] = []
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        posted.push([url, JSON.parse(String(init.body))])
        return Response.json({ ok: true })
      }
      return Response.json(String(url).startsWith('/host/connect') ? { apps: [APP] } : { projects: [] })
    }) as unknown as typeof fetch
    const box = document.body.appendChild(document.createElement('div'))
    await act(async () => createRoot(box).render(createElement(ConnectedAppsPage)))
    const row = (kind: string) => box.querySelector(`[data-route="${kind}"]`)!
    const tick = (kind: string, name: string) => [...row(kind).querySelectorAll('label')].find((one) => one.textContent === name)!.querySelector('input')!
    expect(row('agent.request').textContent).toContain('agent.request · not routed')
    expect(row('*').textContent).toContain('* · its own target')
    expect(row('bug.runtime').textContent).toContain('Game › Bugs ×')
    expect(tick('agent.request', 'Agents').disabled).toBe(true)
    expect(tick('bug.runtime', 'Start when empty').disabled).toBe(false)

    const pick = async (kind: string, value: string) => {
      const select = row(kind).querySelector('select')!
      select.value = value
      await act(async () => void select.dispatchEvent(new Event('change', { bubbles: true })))
    }
    await act(async () => tick('bug.runtime', 'Start when empty').click())
    await act(async () => tick('bug.runtime', 'Inbox').click())
    await act(async () => row('bug.runtime').querySelector('button')!.click())
    await pick('bug.runtime', 'shop')
    await pick('bug.runtime', '-')
    const edit = (over: object) => ['/host/connect/routes', { app: 'storefront', kind: 'bug.runtime', ...over }]
    expect(posted).toEqual([edit({ start: true }), edit({ to: ['agents'] }), edit({ spaces: [] }), edit({ spaces: ['game/bugs', 'shop'] }), edit({ spaces: null })])
  })
}
