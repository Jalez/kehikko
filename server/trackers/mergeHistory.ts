import { LIMITS, trackerMergesParams, type TrackerMergeSource, type TrackerMergesParams, type TrackerMergesResult } from 'kehikot-module-protocol'
import { z } from 'zod'
import type { Runner } from '../git/feedback.ts'
import { obj } from './common.ts'
import { pullRow } from './github.ts'
import { mergeRow } from './gitlab.ts'
import { historySources, type Source } from './sources.ts'

const PAGE = 100
const timestamp = z.string().datetime({ offset: true })

// Neither creation order nor the last update is the merge date. Walk merged
// changes by descending update time, stopping only once even updates are too old.
function request(source: Source, after: string | null, window: TrackerMergesParams): string[] {
  const [owner, name] = source.repo.split('/')
  const github = source.tracker === 'github'
  const args = `first: ${PAGE}, after: ${JSON.stringify(after)}`
  const info = 'pageInfo { hasNextPage endCursor }'
  // Overlap GitLab's lower bound by a second so an exclusive filter or
  // a truncated fractional second cannot lose a merge exactly at midnight.
  const since = new Date(Date.parse(window.from) - 1000).toISOString()
  const query = github
    ? `query { repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) {
        changes: pullRequests(states: [MERGED], orderBy: {field: UPDATED_AT, direction: DESC}, ${args}) {
          totalCount ${info}
          nodes { number state title url createdAt updatedAt closedAt mergedAt author { login } headRefName baseRefName }
        } } }`
    : `query { project(fullPath: ${JSON.stringify(source.repo)}) {
        changes: mergeRequests(state: merged, sort: UPDATED_DESC, mergedAfter: "${since}", mergedBefore: "${window.until}", ${args}) {
          totalCount: count ${info}
          nodes { iid state title webUrl createdAt updatedAt closedAt mergedAt author { username } sourceBranch targetBranch }
        } } }`
  return [github ? 'gh' : 'glab', 'api', '--hostname', source.host, 'graphql', '-f', `query=${query}`]
}

async function fetchPage(source: Source, window: TrackerMergesParams, run: Runner, after: string | null, deadline: number) {
  const { tracker } = source
  const remaining = Math.floor(deadline - performance.now())
  if (remaining <= 0) return 'Reached the time limit for this merge history request.'
  const ran = await run(request(source, after, window), { timeout: Math.min(30_000, remaining) })
  if (ran.code !== 0 || ran.timedOut) return 'Could not read merged changes. Check the tracker login and connection.'
  const answer = obj(JSON.parse(ran.out))
  if (answer.errors && !(Array.isArray(answer.errors) && !answer.errors.length)) return 'The tracker refused the merge history query.'
  const data = obj(answer.data)
  return obj(obj(tracker === 'github' ? data.repository : data.project).changes)
}

async function readSource(source: Source, window: TrackerMergesParams, run: Runner, now: string, deadline: number): Promise<TrackerMergeSource> {
  const { tracker, host, repo } = source
  const rows: TrackerMergeSource['rows'] = []
  const partial = (error: string) => ({ tracker, host, repo, rows, complete: false, error })
  if (source.wide) return partial('Choose individual repositories to read owner-wide merge history.')
  if (tracker === 'github' && repo.split('/').length !== 2) return partial('Expected an owner and repository.')
  const start = Date.parse(window.from)
  const end = Date.parse(window.until)
  const seen = new Set<string>()
  const cursors = new Set<string>()
  let after: string | null = null
  let total: number | undefined
  let last = Infinity
  const gap = 'Could not verify consecutive pages of merged changes.'
  try {
    for (;;) {
      const changes = await fetchPage(source, window, run, after, deadline)
      if (typeof changes === 'string') return partial(changes)
      const { nodes, totalCount } = changes
      const { hasNextPage, endCursor } = obj(changes.pageInfo)
      if (!Array.isArray(nodes) || nodes.length > PAGE || typeof totalCount !== 'number' || !Number.isSafeInteger(totalCount)
        || (total !== undefined && total !== totalCount)) return partial(gap)
      total = totalCount
      for (const raw of nodes) {
        const node = obj(raw)
        if (!timestamp.safeParse(node.mergedAt).success || !timestamp.safeParse(node.updatedAt).success) {
          return partial('Missing or invalid merge or update time.')
        }
        const row = (tracker === 'github' ? pullRow : mergeRow)(source, node, now)
        if (!row?.mergedAt || !row.updatedAt || row.state !== 'merged') return partial('Invalid merged change.')
        const updated = Date.parse(row.updatedAt)
        const merged = Date.parse(row.mergedAt)
        if (updated > last || updated < merged || seen.has(row.ref)) return partial(gap)
        seen.add(row.ref)
        last = updated
        if (merged >= start && merged < end) rows.push(row)
      }
      if (seen.size > total || hasNextPage !== (seen.size < total)) return partial(gap)
      if (!nodes.length) {
        if (hasNextPage || endCursor !== null) return partial(gap)
        break
      }
      if (typeof endCursor !== 'string' || !endCursor.trim() || cursors.has(endCursor)) return partial(gap)
      if (!hasNextPage) break
      if (nodes.length !== PAGE) return partial(gap)
      if (last < start) break
      if (seen.size >= LIMITS.TRACKER_ROWS) return partial('Reached the merge history scan limit.')
      cursors.add(endCursor)
      after = endCursor
    }
    return { tracker, host, repo, rows, complete: true, error: null }
  } catch {
    return partial('Could not read a page of merged changes.')
  }
}

/** Explicit requests only. No shared reading, scheduled work or persisted state. */
export async function mergeHistory(root: string, window: TrackerMergesParams, run: Runner, now: Date): Promise<TrackerMergesResult> {
  // Leave time for serialization and delivery within the caller's two minutes.
  const deadline = performance.now() + 100_000
  const range = trackerMergesParams.parse(window)
  if (Date.parse(range.until) > now.getTime()) throw new Error('Merge history cannot end in the future.')
  const sources: TrackerMergeSource[] = []
  for (const source of await historySources(root, run)) sources.push(await readSource(source, range, run, now.toISOString(), deadline))
  return { ...range, sources }
}
