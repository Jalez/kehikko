/** The world of `@world:tracked`: a project on a GitHub that answers here, read by the host's own reader. */
import { Database } from 'bun:sqlite'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { GherkinWorld as World } from 'kehikot-module-protocol/testing/gherkin'

import type { Room } from '../../server/git/githubRoom.ts'
import { probeStore } from '../../server/trackers/keptProbes.ts'
import { Trackers } from '../../server/trackers/reading.ts'
import { fixtureTracker, type Fixture } from '../../test/trackerFixture.ts'

export const START = Date.parse('2026-12-17T10:00:00.000Z')
export const MIN = 60_000
/** An open issue of the repository. */
export const ISSUE = 594

/** A project whose repository is on a GitHub that answers here, read by the host's own reader on a clock the steps move. */
export class Tracked implements World {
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

  history?: import('../steps/mergeHistory.ts').HistoryFixture
  get folder() { return this.#folder }
  get reader() { return this.#reader }

  #start(): Trackers {
    return new Trackers({
      run: (argv, options) => this.history ? Promise.resolve(this.history.reply(argv)) : this.github.run(argv, options),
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

export const tracked = async () => new Tracked()
