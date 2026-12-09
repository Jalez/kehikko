import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'

import { personDesk, type PersonRouteDeps } from '../server/settings/personRoutes.ts'
import { ensureWhatsNew } from '../server/settings/whatsNew.ts'
import { withModule, type InstalledModule, type WhatsNewAnswer } from '../src/shared/whatsNew.ts'

/*
 * What's new while modules update: a "Preparing…" row fills in when the host says that module's
 * update ended, and then that module's copy alone is read — never every copy, never on a timer.
 * (The page's side, that nothing is asked without news, is in `whats-new-dom.test.tsx`.)
 */

const at = (release: string) => ({ release, commit: null })
const module = (id: string, release: string): InstalledModule => ({ id, name: id, repo: `o/${id}`, follows: 'release', position: at(release), range: [], works: {} })

describe('GET /host/whats-new?module=', () => {
  function desk(asked: (string | undefined)[]) {
    const db = new Database(':memory:')
    ensureWhatsNew(db)
    const copies = ['kehikot.a', 'kehikot.b', 'kehikot.c'].map((id) => ({ place: { id, name: id, dir: `/x/${id}` }, release: undefined, commit: 'abc' }))
    const deps = {
      db,
      intros: { introFor: async () => ({}) },
      installedCopies: async (_signal?: AbortSignal, only?: string) => {
        asked.push(only)
        return copies.filter((one) => only === undefined || one.place.id === only)
      },
      follower: { local: async () => [], worksFor: async () => ({}) },
      progress: new Map([['kehikot.b', 'updating']]),
      auto: { said: () => ({ updated: [] }) },
      mentions: { check: async () => ({ told: 0, rev: null }) },
      wakes: { inboxChanged: () => {} },
    } as unknown as PersonRouteDeps
    return personDesk(deps)
  }

  const get = async (path: string, asked: (string | undefined)[]) => {
    const url = new URL(`http://h${path}`)
    return (await (await desk(asked).route(new Request(url), url))!.json()) as WhatsNewAnswer
  }

  test('reads that module’s copy alone, and still says what is updating', async () => {
    const asked: (string | undefined)[] = []
    const one = await get('/host/whats-new?module=kehikot.a', asked)
    expect(asked).toEqual(['kehikot.a'])
    expect(one.modules.map((m) => m.id)).toEqual(['kehikot.a'])
    expect(one.updating).toEqual(['kehikot.b'])
  })

  test('without it, every copy, as before', async () => {
    const asked: (string | undefined)[] = []
    const all = await get('/host/whats-new', asked)
    expect(asked).toEqual([undefined])
    expect(all.modules.map((m) => m.id)).toEqual(['kehikot.a', 'kehikot.b', 'kehikot.c'])
  })
})

describe('withModule', () => {
  const held: WhatsNewAnswer = {
    record: { app: '0.1.0', modules: {}, show: true },
    modules: [module('kehikot.a', 'v1.0.0'), module('kehikot.b', 'v1.0.0')],
    updating: ['kehikot.a', 'kehikot.b'],
    notes: [],
    auto: [],
  }

  test('replaces that module’s row in place and takes the host’s whole state from the newer read', () => {
    const fresh: WhatsNewAnswer = { ...held, record: { ...held.record!, show: false }, modules: [module('kehikot.a', 'v1.1.0')], updating: ['kehikot.b'] }
    const merged = withModule(held, fresh, 'kehikot.a')
    expect(merged.modules).toEqual([module('kehikot.a', 'v1.1.0'), module('kehikot.b', 'v1.0.0')])
    expect(merged.updating).toEqual(['kehikot.b'])
    expect(merged.record!.show).toBe(false)
  })

  test('adds a module it did not hold, and drops one whose copy is gone', () => {
    expect(withModule(held, { ...held, modules: [module('kehikot.c', 'v2.0.0')] }, 'kehikot.c').modules.map((m) => m.id)).toEqual(['kehikot.a', 'kehikot.b', 'kehikot.c'])
    expect(withModule(held, { ...held, modules: [] }, 'kehikot.b').modules.map((m) => m.id)).toEqual(['kehikot.a'])
  })
})
