import { isOwnerWide } from '../../src/shared/trackerSources.ts'
import type { HttpGet } from './common.ts'
import type { Source } from './sources.ts'

/**
 * Whether a tracker has anything new, asked about once a minute while somebody is actually looking, at no cost
 * (CONNECTORS, `docs/connectors.md`).
 *
 * ## Why not the schedule's probe
 *
 * The schedule's read probes first (`Adapter.changed`), and that probe is a `gh` or `glab` process: about 46 MB and
 * 30 ms of CPU for a 304. Once a minute that would be sixty processes an hour. A peek is one conditional HTTP request
 * made in this process: the `ETag` the tracker gave last time goes back as `If-None-Match`, and a tracker with nothing
 * new answers 304 with no body, free against its rate limit. Only when it answers with something new does the
 * tracker read (`Trackers.peek`), the same read the schedule makes, sooner.
 *
 * ## The token
 *
 * The person's own, from their CLI's keyring login (`gh auth token`, `glab config get token`), asked once per host
 * and held in this process's memory only: never written, never logged, never sent to a page or a module. A 401 lets
 * it go, and it is asked again no sooner than `TOKEN_AGAIN_MS` later.
 *
 * ## What counts as new
 *
 * The first answer for an address is the baseline, not news: it says nothing about what the last read saw. After that,
 * a 200 is news. A tracker's `X-Poll-Interval` (GitHub) is taken as the least time between peeks of that host. A
 * failure of any kind (offline, a timeout, a 5xx) is no news: the schedule still reads as it did.
 */

/** How long a token the tracker refused is let go before the CLI is asked again. */
export const TOKEN_AGAIN_MS = 10 * 60_000
/** How long one peek may take. */
export const PEEK_TIMEOUT_MS = 10_000

export type Fetch = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<{
  status: number
  headers: { get(name: string): string | null }
  text(): Promise<string>
}>

export interface PeekOptions {
  /** The person's token for a host, from their CLI. Asked once per host. */
  token: (tracker: Source['tracker'], host: string) => Promise<string | null>
  fetch?: Fetch
  now?: () => number
}

interface Kept {
  token: string | null
  /** When a missing or refused token may be asked for again. */
  again: number
}

/** Where a tracker host's REST API is: github.com's own host, an Enterprise Server's `/api/v3`, GitLab's `/api/v4`. */
export const apiBase = (tracker: Source['tracker'], host: string): string =>
  tracker === 'github' ? (host === 'github.com' ? 'https://api.github.com' : `https://${host}/api/v3`) : `https://${host}/api/v4`

/** The API addresses a source's newest updated item is asked at, or none when it cannot be peeked. */
export function peekAddresses(source: Source): string[] {
  if (isOwnerWide(source.repo)) return []
  if (source.tracker === 'github') {
    if (source.repo.split('/').length !== 2) return []
    return [`${apiBase('github', source.host)}/repos/${source.repo}/issues?state=all&sort=updated&direction=desc&per_page=1`]
  }
  const api = `${apiBase('gitlab', source.host)}/projects/${encodeURIComponent(source.repo)}`
  return ['issues', 'merge_requests'].map((what) => `${api}/${what}?state=all&order_by=updated_at&sort=desc&per_page=1`)
}

export class Peeks {
  #token: PeekOptions['token']
  #fetch: Fetch
  #now: () => number
  #tokens = new Map<string, Kept>()
  #etags = new Map<string, string>()
  /** Per host: not before this instant (`X-Poll-Interval`). */
  #floor = new Map<string, number>()
  /** How many requests were made, for the measurements in `docs/connectors.md`. */
  asked = 0

  constructor(options: PeekOptions) {
    this.#token = options.token
    this.#fetch = options.fetch ?? ((url, init) => fetch(url, init))
    this.#now = options.now ?? (() => Date.now())
  }

  /**
   * Whether this source has something new since the last peek: true, false, or null when it could not be told (the
   * first peek, a host asked too soon, no token, a failure).
   */
  async changed(source: Source): Promise<boolean | null> {
    const addresses = peekAddresses(source)
    if (!addresses.length) return null
    const now = this.#now()
    if ((this.#floor.get(source.host) ?? 0) > now) return null
    const token = await this.#tokenFor(source, now)
    if (!token) return null
    const said = await Promise.all(addresses.map((url) => this.#ask(source, url, token)))
    if (said.some((one) => one === true)) return true
    return said.every((one) => one === false) ? false : null
  }

  async #ask(source: Source, url: string, token: string): Promise<boolean | null> {
    const was = this.#etags.get(url)
    const got = await this.#request(source.tracker, source.host, url, token, was)
    if (!got) return null
    if (got.status === 304) return was ? false : null
    if (got.status !== 200 || !got.etag) return null
    this.#etags.set(url, got.etag)
    if (!was) return null
    return got.etag !== was
  }

  /**
   * The schedule's probe (`etags` in `common.ts`, through each adapter), made here rather than by a `gh` or `glab`
   * process: one conditional GET of `path` on the host's API, with the person's token. Null when it cannot be made, and
   * the CLI is asked as before: nothing is lost when there is no token or no network.
   */
  readonly get: HttpGet = async (tool, host, path, etag) => {
    const tracker = tool === 'gh' ? 'github' : 'gitlab'
    const token = await this.#tokenFor({ tracker, host }, this.#now())
    if (!token) return null
    return this.#request(tracker, host, `${apiBase(tracker, host)}/${path.replace(/^\//, '')}`, token, etag, true)
  }

  async #request(tracker: Source['tracker'], host: string, url: string, token: string, etag: string | undefined, body = false) {
    const headers: Record<string, string> =
      tracker === 'github'
        ? { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }
        : { 'PRIVATE-TOKEN': token }
    if (etag) headers['If-None-Match'] = etag
    this.asked += 1
    try {
      const got = await this.#fetch(url, { headers, signal: AbortSignal.timeout(PEEK_TIMEOUT_MS) })
      const poll = Number(got.headers.get('x-poll-interval'))
      if (Number.isFinite(poll) && poll > 0) this.#floor.set(host, this.#now() + poll * 1000)
      if (got.status === 401) {
        this.#tokens.set(`${tracker}|${host}`, { token: null, again: this.#now() + TOKEN_AGAIN_MS })
        return null
      }
      if (got.status !== 200 && got.status !== 304) return null
      return { status: got.status, etag: got.headers.get('etag'), body: body && got.status === 200 ? await got.text() : '' }
    } catch {
      return null
    }
  }

  async #tokenFor(source: Pick<Source, 'tracker' | 'host'>, now: number): Promise<string | null> {
    const key = `${source.tracker}|${source.host}`
    const kept = this.#tokens.get(key)
    if (kept && (kept.token || kept.again > now)) return kept.token
    const token = await this.#token(source.tracker, source.host).catch(() => null)
    this.#tokens.set(key, { token, again: now + TOKEN_AGAIN_MS })
    return token
  }
}

/** Whether any listed source of a project has something new; a source that could not be told is no news. */
export async function changedAny(peeks: Peeks, sources: readonly Source[]): Promise<boolean> {
  const said = await Promise.all(sources.filter((source) => source.listed).map((source) => peeks.changed(source).catch(() => null)))
  return said.includes(true)
}
