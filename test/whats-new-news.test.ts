import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'

import { personDesk, type PersonRouteDeps } from '../server/settings/personRoutes.ts'
import { withModule, type InstalledModule, type WhatsNewAnswer } from '../src/shared/whatsNew.ts'

/*
 * What's new while modules update: a "Preparing…" row fills in when the host says that module's
 * update ended, and then that module's copy alone is read — never every copy, never on a timer.
 * The host keeps nothing for it: no record, no POST (the news tracking is gone).
 */

const at = (release: string) => ({ release, commit: null })
const module = (id: string, release: string): InstalledModule => ({ id, name: id, repo: `o/${id}`, follows: 'release', position: at(release), works: {} })

describe('GET /host/whats-new', () => {
  function desk(asked: (string | undefined)[]) {
    const copies = ['kehikot.a', 'kehikot.b', 'kehikot.c'].map((id) => ({ place: { id, name: id, dir: `/x/${id}` }, release: undefined, commit: 'abc' }))
    const deps = {
      db: new Database(':memory:'),
      intros: { introFor: async () => ({}) },
      installedCopies: async (_signal?: AbortSignal, only?: string) => {
        asked.push(only)
        return copies.filter((one) => only === undefined || one.place.id === only)
      },
      follower: { worksFor: async () => ({}) },
      progress: new Map([['kehikot.b', 'updating']]),
      mentions: { check: async () => ({ told: 0, rev: null }) },
      wakes: { inboxChanged: () => {} },
    } as unknown as PersonRouteDeps
    return personDesk(deps)
  }

  const call = async (method: string, path: string, asked: (string | undefined)[]) => {
    const url = new URL(`http://h${path}`)
    return desk(asked).route(new Request(url, { method, ...(method === 'POST' ? { body: '{"show":false}' } : {}) }), url)
  }

  test('?module= reads that module’s copy alone, and still says what is updating', async () => {
    const asked: (string | undefined)[] = []
    const one = (await (await call('GET', '/host/whats-new?module=kehikot.a', asked))!.json()) as WhatsNewAnswer
    expect(asked).toEqual(['kehikot.a'])
    expect(one).toEqual({ modules: [{ id: 'kehikot.a', name: 'kehikot.a', repo: null, follows: 'main', position: { release: null, commit: 'abc' }, works: {} }], updating: ['kehikot.b'] })
  })

  test('without it, every copy; and there is nothing to POST to any more', async () => {
    const asked: (string | undefined)[] = []
    const all = (await (await call('GET', '/host/whats-new', asked))!.json()) as WhatsNewAnswer
    expect(asked).toEqual([undefined])
    expect(all.modules.map((m) => m.id)).toEqual(['kehikot.a', 'kehikot.b', 'kehikot.c'])
    expect(Object.keys(all).sort()).toEqual(['modules', 'updating'])
    const posted = await call('POST', '/host/whats-new', asked)
    expect(posted === null || posted.status === 404 || posted.status === 405).toBe(true)
  })
})

describe('withModule', () => {
  const held: WhatsNewAnswer = { modules: [module('kehikot.a', 'v1.0.0'), module('kehikot.b', 'v1.0.0')], updating: ['kehikot.a', 'kehikot.b'] }

  test('replaces that module’s row in place and takes what is updating from the newer read', () => {
    const merged = withModule(held, { modules: [module('kehikot.a', 'v1.1.0')], updating: ['kehikot.b'] }, 'kehikot.a')
    expect(merged.modules).toEqual([module('kehikot.a', 'v1.1.0'), module('kehikot.b', 'v1.0.0')])
    expect(merged.updating).toEqual(['kehikot.b'])
  })

  test('adds a module it did not hold, and drops one whose copy is gone', () => {
    expect(withModule(held, { ...held, modules: [module('kehikot.c', 'v2.0.0')] }, 'kehikot.c').modules.map((m) => m.id)).toEqual(['kehikot.a', 'kehikot.b', 'kehikot.c'])
    expect(withModule(held, { ...held, modules: [] }, 'kehikot.b').modules.map((m) => m.id)).toEqual(['kehikot.a'])
  })
})
