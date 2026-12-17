import { expect } from 'bun:test'

import { AutoUpdates } from '../server/modules/autoUpdates.ts'
import { HELD_PATH, liveSessions } from '../server/modules/liveSessions.ts'
import type { Checkout } from '../server/modules/updatePlaces.ts'
import { waitSaid } from '../src/shared/autoUpdates.ts'
import { feature, given, then, when, type World } from './dsl.ts'

const ID = 'kehikot.sample'

/** An agent module on the kehikko I have open, answering over HTTP, and its update found by a check. */
class AgentModule implements World {
  held: { sessions: number; busy: number } | null = { sessions: 0, busy: 0 }
  updated = false
  readonly #server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: (request) => (this.held && new URL(request.url).pathname === HELD_PATH ? Response.json(this.held) : new Response('no', { status: 404 })),
  })
  readonly auto = new AutoUpdates({
    on: () => true,
    facts: () => ({ name: 'Sample', installed: true, pinned: [], running: true, onScreen: true, holdsShells: true, kept: false, busy: false }),
    live: () => liveSessions({ url: this.#server.url.href, pid: null }),
    apply: async () => {
      this.updated = true
      return { ok: true, checkout: null }
    },
    changed: () => {},
    log: () => {},
  })

  async found(): Promise<void> {
    const release = { follows: 'release', installed: 'v1.0.0', newest: 'v1.1.0', target: 'v1.1.0', notes: [], needsNewer: null, repo: 'someone/kehikko-sample', error: null } as const
    const copy: Checkout = {
      id: ID, name: 'Sample', dir: '/scratch', branch: null, commit: 'abc1234', dirty: false, upstream: 'v1.1.0',
      behind: 1, ahead: 0, incoming: [], fetchFailed: null, blocked: null, release: { ...release, notes: [] },
    }
    await this.auto.found([copy])
  }

  problems(): string[] {
    return []
  }

  async end(): Promise<void> {
    await this.auto.turned(false)
    await this.#server.stop(true)
  }
}

feature(
  'Updating a module that runs agent sessions',
  {
    file: import.meta.path,
    about: ['An agent module is on screen all day. Its update goes in by itself as soon as nothing in it is under way, and never in the middle of a turn.'],
    world: async () => new AgentModule(),
  },
  ({ scenario }) => {
    const check = when<AgentModule>('Kehikot finds a new version of it', (w) => w.found())
    const updated = then<AgentModule>('it is updated', (w) => void expect(w.updated).toBe(true))

    scenario('An agent module with no session running is updated at once', { covers: ['UC-MOD-4'] }, [
      given<AgentModule>('the agent module Sample on my screen, with no session in it', () => {}),
      check,
      updated,
    ])

    scenario('An agent module is updated when none of its sessions is busy', { covers: ['UC-MOD-4'] }, [
      given<AgentModule>('the agent module Sample on my screen, with 2 sessions, 1 of them in the middle of a turn', (w) => void (w.held = { sessions: 2, busy: 1 })),
      check,
      then<AgentModule>('it is not updated, and I am told it waits for 1 of 2 sessions', (w) => {
        expect(w.updated).toBe(false)
        expect(waitSaid('Sample', w.auto.waiting(ID)!)).toBe('Sample updates as soon as its sessions are idle: 1 of 2 busy now')
      }),
      when<AgentModule>('that turn ends, and Kehikot looks again', async (w) => {
        w.held = { sessions: 2, busy: 0 }
        await w.auto.look()
      }),
      updated,
    ])
  },
)
