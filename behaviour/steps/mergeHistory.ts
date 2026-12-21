import { expect } from 'bun:test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { LIMITS, trackerMergesResult } from 'kehikot-module-protocol'
import { answerCall } from '../../server/answers/answers.ts'
import { configFile } from '../../server/trackers/sources.ts'
import type { Tracked } from '../harness/tracked.ts'

const range = { from: '2025-09-30T21:00:00Z', until: '2025-11-29T22:00:00Z' }
const both = ['trackers:read', 'trackers:refresh']
const ask = (w: Tracked, window = range, permissions = both) => answerCall('report', 'tracker.merges', window, {
  root: w.folder, knownModule: () => true, trackers: w.reader,
  grants: { may: (_, capability) => permissions.includes(capability) },
})

export class HistoryFixture {
  result: Awaited<ReturnType<typeof sources>> = []
  calls: string[] = []
  fault = ''

  reply(argv: string[]) {
    const query = argv.at(-1)!
    this.calls.push(query)
    if (argv[0] === 'git' && this.fault === 'origin') {
      return { code: 0, out: 'origin\thttps://github.com/acme/widgets.git (fetch)\n', err: '' }
    }
    if (argv[0] === 'git') return { code: 1, out: '', err: 'unavailable' }
    const second = query.includes('after: "next"')
    const github = argv[0] === 'gh'
    const node = (n: number, mergedAt: string) => ({
      ...(github ? { number: n, url: 'https://github.com/acme/widgets/pull/' + n } : { iid: String(n), webUrl: 'https://gitlab.com/group/api/-/merge_requests/' + n }),
      state: 'merged', title: 'Change ' + n, updatedAt: range.until, mergedAt,
    })
    const nodes = second ? [node(101, range.from), node(102, '2025-09-30T20:59:59Z')]
      : Array.from({ length: 100 }, (_, i) => node(i + 1, i ? range.until : range.from))
    if (second && this.fault === 'date') nodes[0]!.mergedAt = '2025-02-31T00:00:00Z'
    if (second && this.fault === 'repeat') nodes[0] = node(1, range.from)
    const changes = {
      nodes, totalCount: 102,
      pageInfo: { hasNextPage: !second && this.fault !== 'gap', endCursor: this.fault === 'cursor' ? null : second && this.fault !== 'loop' ? 'last' : 'next' },
    }
    if (this.fault === 'limit') {
      const offset = Number(query.match(/after: "(\d+)"/)?.[1] ?? 0)
      changes.nodes = Array.from({ length: 100 }, (_, i) => node(offset + i + 1, range.from))
      changes.totalCount = LIMITS.TRACKER_ROWS + 1
      changes.pageInfo = { hasNextPage: true, endCursor: String(offset + 100) }
    }
    const data = { [github ? 'repository' : 'project']: { changes } }
    return { code: second && this.fault === 'failed' ? 1 : 0, out: JSON.stringify({ data }), err: '' }
  }
}

export function configure(w: Tracked) {
  const file = configFile(w.folder)!
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify({
    version: 1, remotes: false,
    sources: [{ tracker: 'github', repo: 'acme/widgets' }, { tracker: 'gitlab', repo: 'group/api' }],
    owners: [{ tracker: 'github', repo: 'acme/*' }],
  }))
  w.history = new HistoryFixture()
}

export async function grants(w: Tracked) {
  for (const grant of both) expect((await ask(w, range, [grant])).ok).toBe(false)
  expect(w.history!.calls).toEqual([])
}

export async function limits(w: Tracked) {
  for (const window of [
    { ...range, from: '2025-09-29T21:59:59Z' },
    { from: '2099-01-01T00:00:00Z', until: '2099-01-02T00:00:00Z' },
    { ...range, until: range.from },
  ]) expect((await ask(w, window)).ok).toBe(false)
  expect(w.history!.calls).toEqual([])
}

async function sources(w: Tracked) {
  const answer = await ask(w)
  if (!answer.ok) throw new Error(answer.error)
  return trackerMergesResult.parse(answer.data).sources
}

export async function pages(w: Tracked) {
  w.history!.result = await sources(w)
}

export function boundaries(w: Tracked) {
  const result = w.history!.result
  expect(w.history!.calls).toHaveLength(4)
  expect(w.history!.calls[0]).toContain('pullRequests(states: [MERGED]')
  expect(w.history!.calls[2]).toContain('mergedAfter: "2025-09-30T20:59:59.000Z", mergedBefore: "2025-11-29T22:00:00Z"')
  expect(result.map(s => s.complete)).toEqual([true, true, false])
  expect(result[2]!.repo).toBe('acme/*')
  for (const source of result.slice(0, 2)) expect(source.rows.map(row => row.number)).toEqual([1, 101])
}

export async function incomplete(w: Tracked) {
  for (const fault of ['gap', 'cursor', 'date', 'repeat', 'failed', 'loop']) {
    w.history!.fault = fault
    const result = await sources(w)
    expect(result.map(s => s.complete)).toEqual([false, false, false])
    expect(result[0]!.rows).toHaveLength(fault === 'loop' ? 2 : 1)
  }
  w.history!.fault = 'limit'
  const limited = await sources(w)
  expect(limited[0]!.complete).toBe(false)
  expect(limited[0]!.rows).toHaveLength(LIMITS.TRACKER_ROWS)
}

export async function discovery(w: Tracked) {
  for (const raw of ['{', '{"version":1}', '{"version":1,"reading":"off","remotes":false}']) {
    writeFileSync(configFile(w.folder)!, raw)
    expect((await ask(w)).ok).toBe(false)
  }
}

export async function origin(w: Tracked) {
  w.history = new HistoryFixture()
  w.history.fault = 'origin'
  const result = await sources(w)
  expect(result.map(s => [s.repo, s.complete])).toEqual([['acme/widgets', true]])
}
