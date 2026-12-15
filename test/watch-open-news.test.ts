import { describe, expect, test } from 'bun:test'

import { hostDesk } from '../server/page/hostRoutes.ts'
import type { Standing } from '../server/modules/lifecycle.ts'

/*
 * A page's stream opening is a report of what it has open, so the host starts what that kehikko has (`watch` in
 * `server/page/hostRoutes.ts`). That sweep races the page's own `POST /host/open` to start the same modules. When the
 * stream's sweep started something, its news was a bare "look again": a page whose POST also answered "started" looked
 * a third time, and `test/cold-start.test.ts` ("reads the modules twice") failed whenever the stream won the race on CI.
 * The news carries the reading instead, which the page takes as a look's answer (`registryIn`, `src/host/registry.ts`).
 */
describe('the stream a page opens', () => {
  test('starting what its kehikko has, it tells the pages with the reading, so no page looks again for it', async () => {
    const told: unknown[] = []
    const reading = { presences: [], said: 'the reading' }
    const toStart: Standing = { id: 'kehikot.slow', needed: true, answering: false, startable: true, starting: false, failed: false, ours: false } as Standing
    let governed = 0
    const desk = hostDesk({
      hostVersion: '0.0.0',
      port: 1,
      bundled: false,
      addresses: false,
      startup: { list: () => [], mark: () => {} },
      registered: new Map(),
      manifests: { read: async () => ({}) as never },
      sweep: async () => ({ presences: [] }),
      govern: () => void (governed += 1),
      standings: () => [toStart],
      pageView: async () => reading,
      wakes: { registryChanged: (modules?: unknown) => void told.push(modules), listen: () => () => {}, resting: () => {} },
      versionRuns: { all: () => [] },
      moduleProxy: { answer: async () => null } as never,
      openness: { reported: () => {}, streamed: () => {}, closed: () => {} } as never,
      headers: { held: { forget: () => {} } },
      arranging: { forget: () => {} },
      patient: () => {},
      watchOpenProjects: () => {},
    })
    const url = new URL('http://127.0.0.1:1/host/watch?page=the-page&kehikko=7')
    const response = await desk.route(new Request(url), url)
    const reader = response!.body!.getReader()
    await reader.read()
    for (let turn = 0; turn < 50 && told.length === 0; turn += 1) await Bun.sleep(0)
    await reader.cancel()
    expect(governed).toBe(1)
    expect(told).toEqual([reading])
  })
})
