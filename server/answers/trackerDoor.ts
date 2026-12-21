import type { TrackerMergesParams, TrackerMergesResult, TrackerColumns, TrackerReading, TrackerRefreshResult } from 'kehikot-module-protocol'
import type { PictureDoor } from './pictureAnswers.ts'
import type { Asker, Scope, ReadOne } from '../trackers/reading.ts'
import type { ReadBy } from '../trackers/readPlan.ts'
import type { Edit, Edited } from '../trackers/edit.ts'
import type { Source } from '../trackers/sources.ts'
import type { TrackerListing } from '../../src/shared/trackerSources.ts'
import type { ReadSince } from '../../src/shared/trackerAge.ts'

/**
 * The shared tracker reading, as this file needs it. Injected for `keep`'s
 * reason — this file decides, `server/trackers/reading.ts` reads — and so a
 * test can answer with rows it wrote.
 */
export interface TrackerDoor extends PictureDoor {
  get(root: string, scope: Scope, detail: 'summary' | 'detail', asker?: Asker): TrackerReading | { refused: string }
  /** The project's own sources, which are all an agent's question may name; see `Trackers.own`. */
  own(root: string): Promise<readonly Source[]>
  /** The project's reading has been loaded from disk (`Trackers.ready`): an async question waits for it. Absent in a test's stand-in. */
  ready?(root: string): Promise<void>
  merges?(root: string, window: TrackerMergesParams): Promise<TrackerMergesResult>
  refresh(root: string, scope: Scope, by: ReadBy): Promise<TrackerRefreshResult>
  /** The one item whose text an agent asked, read now if it is not held; see `Trackers.readOne`. Absent in a test's stand-in. */
  readOne?(root: string, ref: string): Promise<ReadOne>
  /** `live.get`'s four bags for one epic, from the reading, or null when it holds nothing for it. */
  live(root: string, epic: string): Record<string, unknown> | null
  /** `tracker.columns`: the boards of the project's sources and their columns. Absent in a test's stand-in. */
  columns?(root: string): TrackerColumns
  /** The project's sources as a person is told them. Absent in a test's stand-in. */
  describe?(root: string): Promise<TrackerListing>
  /** One edit of the project's tracker sources; see `Trackers.edit`. */
  edit?(root: string, edit: Edit): Promise<Edited & { listing: TrackerListing }>
  /** When the project was last read whole, and what was read since; see `Trackers.freshness`. Absent in a test's stand-in. */
  freshness?(root: string): { fullAt: string | null; since: ReadSince[]; sinceCount: number }
}

/** The same for an agent's door, which cannot ask the reading without saying it is an agent (`Asker`). */
export type AgentTrackers = Omit<TrackerDoor, 'get' | 'live'> & {
  get(root: string, scope: Scope, detail: 'summary' | 'detail', asker: Asker & { by: 'agent' }): TrackerReading | { refused: string }
}
