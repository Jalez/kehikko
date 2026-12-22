import { readTrackerRef } from 'kehikot-module-protocol'

import type { Runner } from '../git/feedback.ts'
import type { HttpGet } from './common.ts'
import { runsPath, workflowRuns, type WorkflowRun } from './headRun.ts'
import { refAt, type Source } from './sources.ts'

/**
 * Which watched changes may have CI news (`server/answers/refWatches.ts`), asked once a minute with conditional
 * requests: the pull request, then its commit's check suites and statuses. Nothing new is a 304, free of GitHub's
 * limit, and only a change that answered something new is read, at a GraphQL point.
 *
 * A change is read once when first watched; again a minute after news, since the checks' REST answer can be ahead of
 * the query's; and every `ANYWAY_MS` whatever is said. What cannot be told (another tracker, no token, offline) is read
 * as before.
 */
export const ANYWAY_MS = 20 * 60_000

interface Seen {
  etags: Map<string, string>
  sha: string | null
  readAt: number
  again: boolean
}

export class CiMoved {
  readonly #seen = new Map<string, Seen>()

  constructor(
    private readonly get: HttpGet | undefined,
    private readonly now: () => number,
    private readonly run: Runner,
  ) {}

  /** GitHub's workflow runs on a commit, newest first: one request, for a report about to be said. Null when it did not answer. */
  async runs(own: readonly Source[], ref: string, sha: string): Promise<WorkflowRun[] | null> {
    const at = refAt(own, ref)?.at
    if (at?.tracker !== 'github') return null
    const path = runsPath(at.repo, sha)
    if (this.get) {
      const got = await this.get('gh', at.host, path, undefined)
      return got?.status === 200 ? workflowRuns(got.body, at.host) : null
    }
    const ran = await this.run(['gh', 'api', path, ...(at.host === 'github.com' ? [] : ['--hostname', at.host])])
    return ran.code === 0 ? workflowRuns(ran.out, at.host) : null
  }

  /** Of `refs`, those to read now; `landed` is called once they were, so news a failed read missed is asked for again. */
  async of(own: readonly Source[], refs: readonly string[]): Promise<{ refs: string[]; landed(): void }> {
    const keep: Array<() => void> = []
    const asked = await Promise.all(
      refs.map(async (ref) => {
        const at = refAt(own, ref)?.at
        const number = readTrackerRef(ref)?.number
        if (!this.get || !number || at?.tracker !== 'github') return ref
        const said = await this.#moved(at.host, at.repo, number)
        if (said.keep) keep.push(said.keep)
        return said.moved ? ref : null
      }),
    )
    return { refs: asked.filter((ref): ref is string => ref !== null), landed: () => keep.forEach((one) => one()) }
  }

  async #moved(host: string, repo: string, number: number): Promise<{ moved: boolean; keep?: () => void }> {
    const key = `${host}|${repo.toLowerCase()}|${number}`
    const was = this.#seen.get(key)
    const etags = new Map<string, string>()
    let news = false
    let told = true
    const ask = async (path: string): Promise<string | null> => {
      const before = was?.etags.get(path)
      const got = await this.get!('gh', host, path, before).catch(() => null)
      if (!got) told = false
      else if (got.status === 304 && before) etags.set(path, before)
      else {
        news = true
        if (got.etag) etags.set(path, got.etag)
        return got.body
      }
      return null
    }
    const pull = await ask(`repos/${repo}/pulls/${number}`)
    const sha = pull === null ? (was?.sha ?? null) : shaOf(pull)
    if (sha) await Promise.all([ask(`repos/${repo}/commits/${sha}/check-suites?per_page=100`), ask(`repos/${repo}/commits/${sha}/status`)])
    if (!told) return { moved: true }
    const due = !was || was.again || this.now() - was.readAt >= ANYWAY_MS
    if (!news && !due) return { moved: false }
    return { moved: true, keep: () => void this.#seen.set(key, { etags, sha, readAt: this.now(), again: news && was !== undefined }) }
  }
}

function shaOf(body: string): string | null {
  try {
    const sha = (JSON.parse(body) as { head?: { sha?: unknown } }).head?.sha
    return typeof sha === 'string' && /^[0-9a-f]{40,64}$/.test(sha) ? sha : null
  } catch {
    return null
  }
}
