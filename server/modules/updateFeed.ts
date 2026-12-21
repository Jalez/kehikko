import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { isRelease, type ModuleRelease } from '../../src/shared/moduleReleases.ts'
import { because } from '../base/traffic.ts'
import { readPublicKey, verifyMinisign, type PublicKey } from './minisign.ts'
import { HOST_REPO } from './official.ts'
import { bounded } from './officialSource.ts'

/**
 * The update feed: every official module's recent releases, what each needs and the lines its notes
 * lead with, in ONE signed file — so a check for updates is one conditional request instead of a
 * `git ls-remote` per module, a `package.json` per new tag and a GitHub API call per row's notes.
 *
 * ## Who makes it
 *
 * `.github/workflows/update-feed.yml` in this repository, on a schedule, when a module is released
 * (kehikko-desktop's `module-release.yml` starts it with its GitHub App's token) and by hand. It runs `dev/update-feed.ts`,
 * which reads each official module's releases with the workflow's own token, signs the result with
 * minisign (the key is the repository secret `UPDATE_FEED_MINISIGN_KEY`) and publishes it on this
 * repository's GitHub Pages site, behind GitHub's CDN. Nothing is published when nothing changed.
 *
 * ## The file
 *
 * `{ "signed": "<payload>", "minisig": "<a minisign signature of the payload's UTF-8 bytes>" }`,
 * the payload being JSON: `{ format: 1, generated, modules: { "<owner/repo>": { releases: [
 * { tag, protocol, lines } ] } } }`, releases newest first. The signature is over the exact text,
 * so nothing is re-serialised before it is checked.
 *
 * ## What is trusted
 *
 * Only a feed signed by the key baked in here (`UPDATE_FEED_PUBLIC_KEY`). One that is unsigned,
 * signed by another key, malformed, too big, older than the one held (a replayed feed) or slow is
 * ignored WHOLE: the host carries on with what it had, and with none it reads releases the way it
 * did before the feed (`moduleBundles.ts`). The feed only ever speaks for a repository the official
 * list already names — it is looked up by the list entry's `repo` — so it can never add a module,
 * change where one is installed from, or reach a module somebody made themselves.
 *
 * Until the person makes the keypair (`dev/make-update-key.sh` in Jalez/kehikko-desktop), the key is
 * `UPDATE_FEED_KEY_PLACEHOLDER` and the feed is off: nothing is asked, and the host says why once.
 *
 * ## When it asks
 *
 * When somebody checks for updates (the page's own check and Check now), at most once a minute,
 * with `If-None-Match`: an unchanged feed is a 304 of a few hundred bytes. Never on a timer. The
 * last good feed is kept in the machine directory (`updateFeedFile`) with its ETag, written only
 * when it changed, so a start with no network still knows what it last read.
 */

/** The published feed: this repository's GitHub Pages site. See the PR that added it for why not raw.githubusercontent. */
export const PUBLISHED_FEED = `https://${HOST_REPO.split('/')[0]!.toLowerCase()}.github.io/${HOST_REPO.split('/')[1]}/updates.json`

/**
 * What `UPDATE_FEED_PUBLIC_KEY` holds until the person has made the keypair. Not a key: while it is
 * there no feed is trusted, the host asks for none and says so, and the workflow publishes none.
 */
export const UPDATE_FEED_KEY_PLACEHOLDER = 'PLACEHOLDER-run-make-update-key.sh-in-kehikko-desktop-and-paste-the-public-key-here'

/**
 * The minisign public key the feed must be signed with: the second line of `minisign.pub`
 * (`RWQ…`), as `bash dev/make-update-key.sh` in Jalez/kehikko-desktop prints it. The placeholder
 * until then; while it is the placeholder the feed is off (`trustedKey`).
 */
export const UPDATE_FEED_PUBLIC_KEY: string = UPDATE_FEED_KEY_PLACEHOLDER

/** The key a feed must be signed with, or why there is none: the placeholder, nothing, or a line that is not a key. */
export function trustedKey(line: string): { key: PublicKey } | { why: string } {
  if (!line.trim()) return { why: 'no public key is baked into this host (UPDATE_FEED_PUBLIC_KEY is empty)' }
  if (line.trim() === UPDATE_FEED_KEY_PLACEHOLDER) {
    return { why: 'UPDATE_FEED_PUBLIC_KEY is still the placeholder: the feed\'s keypair has not been made (dev/make-update-key.sh in Jalez/kehikko-desktop)' }
  }
  try {
    return { key: readPublicKey(line) }
  } catch {
    return { why: 'UPDATE_FEED_PUBLIC_KEY is not a minisign public key' }
  }
}

export const FEED_FORMAT = 1
export const MAX_BYTES = 512 * 1024
export const MAX_MODULES = 200
export const MAX_RELEASES = 30
export const MAX_LINES = 20
export const MAX_LINE = 300
export const FETCH_TIMEOUT_MS = 5_000
/** How long an answer stands before the next ask, and how long a failed one does. */
export const REFRESH_EVERY_MS = 60_000
export const RETRY_AFTER_MS = 30_000

const REPO = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,38}\/[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/
const VERSION = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/

export interface FeedRelease {
  tag: string
  /** The protocol package the release pins; null when it pins none anybody can name. */
  protocol: string | null
  /** The lines its notes lead with (`noteSummaries`), as the Updates menu shows them. */
  lines: string[]
}

export interface Feed {
  generated: string
  /** By `owner/repo`, lower-cased; releases newest first. */
  modules: Map<string, FeedRelease[]>
}

/**
 * Where to read the feed from: `KEHIKOT_UPDATE_FEED` — a URL, or `off` — and otherwise the
 * published feed, unless `KEHIKOT_OFFICIAL_LIST` is off: a host that asks nobody for the list
 * asks nobody for the feed either. Null means off.
 */
export function feedUrl(env: Record<string, string | undefined> = process.env): string | null {
  const set = env.KEHIKOT_UPDATE_FEED?.trim()
  const off = /^(off|none|0|false)$/i
  if (!set) return off.test(env.KEHIKOT_OFFICIAL_LIST?.trim() ?? '') ? null : PUBLISHED_FEED
  if (off.test(set)) return null
  try {
    const url = new URL(set)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null
  } catch {
    return null
  }
}

/** One release of the payload; throws when it does not read. */
function readRelease(raw: unknown): FeedRelease {
  const one = (raw ?? {}) as Record<string, unknown>
  if (!isRelease(one.tag)) throw new Error('a release without a vX.Y.Z tag')
  if (one.protocol !== null && (typeof one.protocol !== 'string' || !VERSION.test(one.protocol))) throw new Error(`${one.tag}: protocol is not X.Y.Z or null`)
  const lines = one.lines
  if (!Array.isArray(lines) || lines.length > MAX_LINES || !lines.every((line) => typeof line === 'string' && line.length <= MAX_LINE)) {
    throw new Error(`${one.tag}: lines are not at most ${MAX_LINES} strings of at most ${MAX_LINE} characters`)
  }
  return { tag: one.tag, protocol: one.protocol, lines: [...lines] as string[] }
}

/** The payload's JSON text, read; throws on anything it does not expect. */
export function readPayload(text: string): Feed {
  const raw = JSON.parse(text) as Record<string, unknown>
  if (raw.format !== FEED_FORMAT) throw new Error(`format ${String(raw.format)}, not ${FEED_FORMAT}`)
  if (typeof raw.generated !== 'string' || Number.isNaN(Date.parse(raw.generated))) throw new Error('no generated time')
  if (!raw.modules || typeof raw.modules !== 'object' || Array.isArray(raw.modules)) throw new Error('no modules')
  const entries = Object.entries(raw.modules as Record<string, unknown>)
  if (entries.length > MAX_MODULES) throw new Error(`${entries.length} modules, more than ${MAX_MODULES}`)
  const modules = new Map<string, FeedRelease[]>()
  for (const [repo, module] of entries) {
    if (!REPO.test(repo)) throw new Error(`${repo} is not owner/name`)
    const releases = (module as { releases?: unknown } | null)?.releases
    if (!Array.isArray(releases) || releases.length > MAX_RELEASES) throw new Error(`${repo}: releases are not a list of at most ${MAX_RELEASES}`)
    modules.set(repo.toLowerCase(), releases.map(readRelease))
  }
  return { generated: raw.generated, modules }
}

/**
 * The served file: its payload when `key` signed it, and otherwise why it is refused — unsigned, signed by
 * anyone else (or edited after it was signed), or not a feed at all. Never a payload that did not verify.
 */
export function checkFeed(text: string, key: PublicKey): { feed: Feed } | { refused: string } {
  let envelope: { signed?: unknown; minisig?: unknown }
  try {
    envelope = JSON.parse(text) as typeof envelope
  } catch {
    return { refused: 'it is not JSON' }
  }
  if (!envelope || typeof envelope.signed !== 'string') return { refused: 'it holds no signed payload' }
  if (typeof envelope.minisig !== 'string' || !envelope.minisig.trim()) return { refused: 'it is not signed' }
  if (!verifyMinisign(Buffer.from(envelope.signed, 'utf8'), envelope.minisig, key)) return { refused: 'its signature is not by the key this host trusts' }
  try {
    return { feed: readPayload(envelope.signed) }
  } catch (error) {
    return { refused: `it does not read: ${(error as Error).message}` }
  }
}

/** The served file: its payload when `key` signed it, null for anything else (`checkFeed` says why). */
export function openFeed(text: string, key: PublicKey): Feed | null {
  const checked = checkFeed(text, key)
  return 'feed' in checked ? checked.feed : null
}

/**
 * A release reading with the feed's lines for the releases its row shows (`notes`), whatever kind
 * of copy it is — a bundle or a git checkout — so every official row opens with its lines in hand.
 * As it was when the feed has none of them.
 */
export function withFeedLines(release: ModuleRelease, feed: { releasesOf(repo: string): readonly FeedRelease[] | null }): ModuleRelease {
  const fed = release.repo ? feed.releasesOf(release.repo) : null
  if (!fed) return release
  const byTag = new Map(fed.map((one) => [one.tag, one.lines]))
  const lines = Object.fromEntries(release.notes.flatMap((tag) => (byTag.has(tag) ? [[tag, byTag.get(tag)!]] : [])))
  return Object.keys(lines).length ? { ...release, lines } : release
}

export interface FeedDeps {
  /** Null turns the feed off. */
  url: string | null
  /** The public key's line; empty, the placeholder or not a key turns the feed off. Default `UPDATE_FEED_PUBLIC_KEY`. */
  publicKey?: string
  /** Where the last good feed is kept. See `updateFeedFile`. */
  cache: string
  fetch?: (url: string, init: { signal: AbortSignal; redirect: 'error'; headers: Record<string, string> }) => Promise<Response>
  now?: () => number
  timeoutMs?: number
  log?: (line: string) => void
}

export function updateFeed(deps: FeedDeps) {
  const source = feedSource(deps)
  const { now, timeoutMs, ask, key, url } = source
  let { feed, etag, keptBody } = source
  let notBefore = 0
  let inFlight: Promise<void> | null = null
  function keep(from: string, body: string, tag: string | null): void {
    if (body === keptBody) return
    try {
      mkdirSync(dirname(deps.cache), { recursive: true })
      const tmp = `${deps.cache}.writing-${process.pid}`
      writeFileSync(tmp, `${JSON.stringify({ from, etag: tag, body })}\n`)
      renameSync(tmp, deps.cache)
      keptBody = body
    } catch (error) {
      deps.log?.(`the update feed could not be kept at ${deps.cache}: ${(error as Error).message}`)
    }
  }

  async function once(from: string, trusted: PublicKey): Promise<void> {
    const abort = new AbortController()
    const timer = setTimeout(() => abort.abort(new Error(`no answer within ${timeoutMs} ms`)), timeoutMs)
    try {
      const headers: Record<string, string> = { accept: 'application/json', ...(etag && feed ? { 'if-none-match': etag } : {}) }
      const response = await ask(from, { signal: abort.signal, redirect: 'error', headers })
      if (response.status === 304 && feed) {
        await response.body?.cancel()
      } else {
        if (!response.ok) throw new Error(`answered ${response.status}`)
        const body = await bounded(response, MAX_BYTES)
        const checked = checkFeed(body, trusted)
        if ('refused' in checked) throw new Error(checked.refused)
        const opened = checked.feed
        if (feed && Date.parse(opened.generated) < Date.parse(feed.generated)) throw new Error(`it is older (${opened.generated}) than the one held (${feed.generated})`)
        const tag = response.headers.get('etag')
        feed = opened
        etag = tag
        /* No change, no write: the same feed answered again (a CDN that sent no ETag) is not written again. */
        keep(from, body, tag)
      }
      notBefore = now() + REFRESH_EVERY_MS
    } catch (error) {
      notBefore = now() + RETRY_AFTER_MS
      deps.log?.(`the update feed at ${from} was not used: ${(error as Error).message}`)
    } finally {
      clearTimeout(timer)
    }
  }

  /** Ask again, unless it was asked a moment ago or is being asked now. Never rejects. */
  function refresh(): Promise<void> {
    if (!url || !key) return Promise.resolve()
    if (inFlight) return inFlight
    if (now() < notBefore) return Promise.resolve()
    inFlight = once(url, key).finally(() => {
      inFlight = null
    })
    return inFlight
  }

  return {
    refresh,
    /** A repository's releases as the feed has them, newest first; null when the feed has nothing for it. */
    releasesOf(repo: string): readonly FeedRelease[] | null {
      return feed?.modules.get(repo.toLowerCase()) ?? null
    },
    /** When the feed in use was made; null when there is none. */
    generated: (): string | null => feed?.generated ?? null,
  }
}

export type UpdateFeed = ReturnType<typeof updateFeed>

function feedSource(deps: FeedDeps) {
  const now = deps.now ?? Date.now
  const timeoutMs = deps.timeoutMs ?? FETCH_TIMEOUT_MS
  const ask: NonNullable<FeedDeps['fetch']> = (url, init) => because('the update feed', () => (deps.fetch ?? fetch)(url, init))
  const baked = trustedKey(deps.publicKey ?? UPDATE_FEED_PUBLIC_KEY)
  const key: PublicKey | null = 'key' in baked ? baked.key : null
  /* Asked for nowhere, said once: a feed somebody points this host at is refused before it is fetched. */
  if (deps.url && 'why' in baked) deps.log?.(`the update feed is off: ${baked.why}`)
  const url = key ? deps.url : null
  let feed: Feed | null = null
  let etag: string | null = null
  /** The file as last kept: the same one answered again is not written again. */
  let keptBody: string | null = null
  /* The last good feed, read again as if it had just been fetched: signature and all. */
  if (url && key) {
    try {
      const kept = JSON.parse(readFileSync(deps.cache, 'utf8')) as { from?: unknown; etag?: unknown; body?: unknown }
      const opened = kept.from === url && typeof kept.body === 'string' ? openFeed(kept.body, key) : null
      if (opened) {
        feed = opened
        etag = typeof kept.etag === 'string' ? kept.etag : null
        keptBody = kept.body as string
      }
    } catch {
      /* No cache, or not one this host can use. */
    }
  }
  return { now, timeoutMs, ask, key, url, feed, etag, keptBody }
}
