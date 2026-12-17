import { Database } from 'bun:sqlite'
import { expect } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { Room } from '../server/git/githubRoom.ts'
import { probeStore } from '../server/trackers/keptProbes.ts'
import { Trackers } from '../server/trackers/reading.ts'
import { fixtureTracker, type Fixture } from '../test/trackerFixture.ts'
import { and, feature, given, then, when, type World } from './dsl.ts'

const START = Date.parse('2026-12-17T10:00:00.000Z')
const MIN = 60_000
/** An open issue of the repository. */
const ISSUE = 594

/** A project whose repository is on a GitHub that answers here, read by the host's own reader on a clock the steps move. */
class Tracked implements World {
  readonly #folder = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-behaviour-tracker-')))
  readonly #db = new Database(':memory:')
  readonly #log: string[] = []
  readonly github: Fixture = fixtureTracker({ tracker: 'github', host: 'github.com', repo: 'acme/widgets', size: 600, now: START })
  clock = START
  room: Room = { ok: true }
  #reader = this.#start()

  constructor() {
    mkdirSync(join(this.#folder, '.git'))
    writeFileSync(join(this.#folder, '.git', 'config'), '[remote "origin"]\n')
  }

  #start(): Trackers {
    return new Trackers({
      run: (argv, options) => this.github.run(argv, options),
      now: () => new Date(this.clock),
      log: (line) => this.#log.push(line),
      room: () => this.room,
      probes: probeStore(this.#db),
    })
  }

  async read(): Promise<void> {
    this.clock += 15 * MIN
    await this.#reader.refresh(this.#folder, { space: [] }, 'schedule')
  }
  async restart(): Promise<void> {
    this.#reader.flush()
    this.#reader = this.#start()
    await this.#reader.ready(this.#folder)
  }
  close(issue: number): void {
    const at = new Date(this.clock + MIN).toISOString()
    this.github.touch(issue, at, { state: 'closed', closedAt: at })
  }
  /** What was asked of GitHub's GraphQL limit since the last time this was asked. */
  spent(): string[] {
    const asked = this.github.asked.filter((argv) => argv.includes('graphql')).map((argv) => argv.join(' '))
    this.github.reset()
    return asked
  }
  stateOf(issue: number): string | undefined {
    return this.#reader.rowsHeld(this.#folder).find((row) => row.number === issue)?.state
  }
  listing() {
    return this.#reader.describe(this.#folder)
  }
  waits(): string[] {
    return this.#log.filter((line) => line.includes('wait'))
  }

  problems(): string[] {
    return []
  }
  async end(): Promise<void> {
    this.#db.close()
    rmSync(this.#folder, { recursive: true, force: true })
  }
}

feature(
  'My issues stay current without using up my GitHub limit',
  {
    file: import.meta.path,
    about: [
      'GitHub gives me one hourly limit for everything I and my agents do. Kehikot spends its part of it on what changed, never to read the same thing again, and when its part is used it waits without calling that an error.',
    ],
    world: async () => new Tracked(),
  },
  ({ scenario }) => {
    const followed = given<Tracked>('a project whose GitHub issues were read', async (w) => {
      await w.read()
      expect(w.stateOf(ISSUE)).toBe('open')
      w.spent()
    })

    scenario('Only what changed is read, after a restart too', { covers: ['UC-TRACK-1'] }, [
      followed,
      when<Tracked>('the app restarts and reads again, with nothing new on GitHub', async (w) => {
        await w.restart()
        await w.read()
      }),
      then<Tracked>('none of my limit is spent', (w) => expect(w.spent()).toEqual([])),
      when<Tracked>('somebody closes an issue and the app reads again', async (w) => {
        w.close(ISSUE)
        await w.read()
      }),
      then<Tracked>('the issue shows as closed', (w) => expect(w.stateOf(ISSUE)).toBe('closed')),
      and<Tracked>('that one issue is all that was asked for', (w) => {
        const asked = w.spent()
        expect(asked).toHaveLength(1)
        expect(asked[0]!.match(/n\d+: /g)).toEqual([`n${ISSUE}: `])
      }),
    ])

    scenario('When Kehikot’s part of the limit is used, it waits and says so once', { covers: ['UC-TRACK-1'] }, [
      followed,
      when<Tracked>('its part of the limit is used, an issue is closed, and the app would read three times', async (w) => {
        w.room = { ok: false, until: START + 120 * MIN, why: 'Kehikot’s share of your GitHub GraphQL limit is used' }
        w.close(ISSUE)
        for (let n = 0; n < 3; n += 1) await w.read()
      }),
      then<Tracked>('nothing is spent', (w) => expect(w.spent()).toEqual([])),
      and<Tracked>('no source is called failed, and the Trackers menu says why it waits', async (w) => {
        const listing = await w.listing()
        expect(listing.sources.map((one) => one.error)).toEqual([null])
        expect(listing.paused).toContain('is used')
      }),
      and<Tracked>('the log says it once', (w) => expect(w.waits()).toHaveLength(1)),
      when<Tracked>('the limit starts again', async (w) => {
        w.room = { ok: true }
        await w.read()
      }),
      then<Tracked>('the issue shows as closed, and the menu says nothing', async (w) => {
        expect(w.stateOf(ISSUE)).toBe('closed')
        expect((await w.listing()).paused).toBeNull()
      }),
    ])
  },
)
