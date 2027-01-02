import type { TrackerRow } from 'kehikot-module-protocol'
import type { TrackerSource } from 'kehikot-module-protocol'

type Repository = Pick<TrackerSource, 'tracker' | 'repo'> & { host: string }

export const sourceKey = (source: Repository) =>
  `${source.tracker}|${source.host.toLowerCase()}|${source.repo.toLowerCase()}`

/** A row's identity: one item however it is spelled. GitHub numbers are shared by issues and PRs. */
export const identity = (s: Repository, kind: 'issue' | 'change' | null, number: number) =>
  `${sourceKey(s)}|${s.tracker === 'github' ? 'n' : (kind ?? 'issue')}|${number}`
export const rowIdentity = (row: TrackerRow) => identity(row, row.kind, row.number)
