import type { TrackerRow } from 'kehikot-module-protocol'
export { identity, rowIdentity } from '../../src/shared/trackerIdentity.ts'

/** An open change whose CI was still running when it was read: its checks finishing moves no `updatedAt`. */
export const checking = (row: TrackerRow): boolean =>
  row.kind === 'change' && row.state === 'open' && (row.pipeline === 'running' || row.pipeline === 'pending')
