import { expect } from 'bun:test'

import { AutoUpdates } from '../server/modules/autoUpdates.ts'
import type { Checkout } from '../server/modules/updatePlaces.ts'
import { FrameUses } from '../src/host/frameUse.ts'
import { spareSays } from '../src/host/unsaved.ts'
import { waitSaid } from '../src/shared/autoUpdates.ts'
import { LEFT_ALONE_MS } from '../src/shared/pageSpare.ts'
import { feature, given, then, when, type World } from './dsl.ts'

const ID = 'kehikot.sample'

/** A module without sessions, on the kehikko I have open, and its update found by a check. */
class OnScreen implements World {
  now = Date.parse('2026-12-17T12:00:00Z')
  /** What its page says a reload would lose; null when it does not say. */
  unsaved: boolean | null = null
  updated = false
  readonly uses = new FrameUses(() => this.now)
  readonly auto = new AutoUpdates({
    on: () => true,
    facts: () => ({ name: 'Sample', installed: true, pinned: [], running: true, onScreen: true, holdsShells: false, kept: false, busy: false }),
    page: () =>
      spareSays(
        () => ({ ...this.uses.of(ID), focused: false, large: false, running: false, sinceMs: this.uses.sinceMs(ID), away: false }),
        async () => this.unsaved,
      ),
    apply: async () => {
      this.updated = true
      return { ok: true, checkout: null }
    },
    changed: () => {},
    log: () => {},
    now: () => this.now,
  })

  constructor() {
    this.uses.fresh(ID, false)
    this.uses.greeted(ID)
  }

  use(): void {
    this.uses.entered(ID)
    this.uses.left()
  }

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
  }
}

feature(
  'Updating a module I have on screen',
  {
    file: import.meta.path,
    about: ['A module on screen is updated by itself once I leave it alone, and never when that would lose something I typed in it.'],
    world: async () => new OnScreen(),
  },
  ({ scenario }) => {
    const onScreen = given<OnScreen>('the module Sample on my screen', () => {})
    const check = when<OnScreen>('Kehikot finds a new version of it', (w) => w.found())
    const leave = when<OnScreen>('I leave it alone for a few minutes, and Kehikot looks again', async (w) => {
      w.now += LEFT_ALONE_MS
      await w.auto.look()
    })
    const updated = then<OnScreen>('it is updated', (w) => void expect(w.updated).toBe(true))

    scenario('A module I have not touched is updated at once', { covers: ['UC-MOD-4'] }, [onScreen, check, updated])

    scenario('A module I just used is updated when I have left it alone', { covers: ['UC-MOD-4'] }, [
      onScreen,
      given<OnScreen>('I have just used it, and it holds nothing unsaved', (w) => {
        w.use()
        w.unsaved = false
      }),
      check,
      then<OnScreen>('it is not updated, and I am told when it will be', (w) => {
        expect(w.updated).toBe(false)
        expect(waitSaid('Sample', w.auto.waiting(ID)!)).toBe('Sample updates once you have left it alone for a few minutes')
      }),
      leave,
      updated,
    ])

    const kept = then<OnScreen>('it is not updated, and I am told why', (w) => {
      expect(w.updated).toBe(false)
      expect(waitSaid('Sample', w.auto.waiting(ID)!)).toBe('Sample updates when you leave its kehikko: its page may hold something you have not saved')
    })
    scenario('A module holding text I have not saved is not updated', { covers: ['UC-MOD-4'] }, [
      onScreen,
      given<OnScreen>('I have typed in it and not saved', (w) => {
        w.use()
        w.unsaved = true
      }),
      check,
      leave,
      kept,
    ])

    scenario('A module I have used that cannot say whether anything is unsaved is not updated', { covers: ['UC-MOD-4'] }, [
      onScreen,
      given<OnScreen>('I have used it, and it does not say what it holds', (w) => w.use()),
      check,
      leave,
      kept,
    ])
  },
)
