/**
 * Makes the update feed (`server/modules/updateFeed.ts`), for `.github/workflows/update-feed.yml`.
 *
 *   bun dev/update-feed.ts ready
 *     Says `ready=true` on `$GITHUB_OUTPUT` when `UPDATE_FEED_PUBLIC_KEY` is a key (`trustedKey`), and
 *     otherwise `ready=false` with a notice saying why: until the person pastes the public key
 *     `dev/make-update-key.sh` (Jalez/kehikko-desktop) printed, nothing is built, signed or published.
 *
 *   bun dev/update-feed.ts build <payload.json>
 *     Reads every official module's releases (GitHub's API, `GITHUB_TOKEN`), each one's protocol
 *     pin (its `package.json` at the tag, from raw.githubusercontent — kept from the feed already
 *     published when that one verifies, since a tag's file never changes) and the lines its notes
 *     lead with (`noteSummaries`, the rule the Updates menu reads notes with). Writes the payload
 *     and says `changed=true` on `$GITHUB_OUTPUT` — or writes nothing and says `changed=false`
 *     when the modules are as already published (no change, no publish).
 *
 *   bun dev/update-feed.ts envelope <payload.json> <payload.json.minisig> <updates.json>
 *     The served file: the payload's exact text and its minisign signature, checked against the
 *     public key baked into the host before it is written, so a key that does not match is a
 *     failed run and never a feed every host ignores.
 *
 * Signing is minisign's own (`minisign -S`), in the workflow, with the repository secret.
 */

import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'

import { OFFICIAL } from '../server/modules/official.ts'
import { protocolPin } from '../server/modules/moduleReleases.ts'
import { verifyMinisign } from '../server/modules/minisign.ts'
import { FEED_FORMAT, MAX_LINE, MAX_LINES, MAX_RELEASES, openFeed, PUBLISHED_FEED, trustedKey, UPDATE_FEED_PUBLIC_KEY, type Feed, type FeedRelease } from '../server/modules/updateFeed.ts'
import { noteSummaries } from '../src/host/updateSummaries.ts'
import { isRelease, releasesNewestFirst } from '../src/shared/moduleReleases.ts'

const TIMEOUT_MS = 20_000
const AT_ONCE = 6

/** A release as GitHub's API lists it, the fields read. */
export interface ListedRelease {
  tag_name?: unknown
  body?: unknown
  draft?: unknown
  prerelease?: unknown
}

/** A line as the feed holds it: within the bound every host checks. */
const bounded = (line: string) => (line.length > MAX_LINE ? `${line.slice(0, MAX_LINE - 1)}…` : line)

/**
 * One module's feed entry from its listed releases: published `vX.Y.Z` releases, newest first, at
 * most `MAX_RELEASES`, each with its pin (`pinOf`) and its lines.
 */
export async function moduleEntry(listed: readonly ListedRelease[], pinOf: (tag: string) => Promise<string | null>): Promise<FeedRelease[]> {
  const byTag = new Map<string, string>()
  for (const one of listed) {
    if (one.draft === true || one.prerelease === true || !isRelease(one.tag_name)) continue
    byTag.set(one.tag_name, typeof one.body === 'string' ? one.body : '')
  }
  const tags = releasesNewestFirst([...byTag.keys()]).slice(0, MAX_RELEASES)
  return Promise.all(tags.map(async (tag) => ({ tag, protocol: await pinOf(tag), lines: noteSummaries(byTag.get(tag)!).slice(0, MAX_LINES).map(bounded) })))
}

/** The payload's text: modules by repository in a stable order, so the same releases are the same bytes. */
export function payloadText(modules: ReadonlyMap<string, FeedRelease[]>, generated: string): string {
  const sorted = Object.fromEntries([...modules.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([repo, releases]) => [repo, { releases }]))
  return `${JSON.stringify({ format: FEED_FORMAT, generated, modules: sorted }, null, 1)}\n`
}

/** Whether two feeds say the same of every module: `generated` aside. */
export function sameModules(a: ReadonlyMap<string, FeedRelease[]>, b: Feed['modules'] | null): boolean {
  if (!b || a.size !== b.size) return false
  return [...a.entries()].every(([repo, releases]) => JSON.stringify(releases) === JSON.stringify(b.get(repo.toLowerCase()) ?? null))
}

async function get(url: string, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(url, { headers: { 'user-agent': 'kehikot-update-feed', ...headers }, signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error' })
}

/** The feed already published, when it verifies; null otherwise (first run, no key yet, or anything wrong with it). */
async function published(): Promise<Feed | null> {
  const baked = trustedKey(UPDATE_FEED_PUBLIC_KEY)
  if (!('key' in baked)) return null
  try {
    const response = await get(PUBLISHED_FEED)
    return response.ok ? openFeed(await response.text(), baked.key) : null
  } catch {
    return null
  }
}

async function releasesOf(repo: string, token: string): Promise<ListedRelease[]> {
  const response = await get(`https://api.github.com/repos/${repo}/releases?per_page=${MAX_RELEASES + 10}`, {
    accept: 'application/vnd.github+json',
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  })
  if (!response.ok) throw new Error(`${repo}: GitHub answered ${response.status}`)
  const body = (await response.json()) as unknown
  if (!Array.isArray(body)) throw new Error(`${repo}: not a list of releases`)
  return body as ListedRelease[]
}

async function pinAt(repo: string, tag: string): Promise<string | null> {
  const response = await get(`https://raw.githubusercontent.com/${repo}/${tag}/package.json`)
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`${repo}@${tag}: package.json answered ${response.status}`)
  return protocolPin(await response.text())
}

async function build(out: string): Promise<void> {
  const token = process.env.GITHUB_TOKEN ?? ''
  const before = await published()
  const repos = [...new Set(OFFICIAL.map((one) => one.repo))]
  const modules = new Map<string, FeedRelease[]>()
  let next = 0
  /* A few at once; any module that cannot be read fails the run, so a feed never silently drops one. */
  const worker = async () => {
    for (; next < repos.length; ) {
      const repo = repos[next++]!
      const kept = new Map((before?.modules.get(repo.toLowerCase()) ?? []).map((one) => [one.tag, one.protocol]))
      const entry = await moduleEntry(await releasesOf(repo, token), (tag) => (kept.has(tag) ? Promise.resolve(kept.get(tag)!) : pinAt(repo, tag)))
      if (entry.length) modules.set(repo, entry)
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, worker))
  const changed = !sameModules(modules, before?.modules ?? null)
  if (changed) writeFileSync(out, payloadText(modules, new Date().toISOString()))
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `changed=${changed}\n`)
  console.log(changed ? `${modules.size} modules written to ${out}` : 'unchanged: nothing to publish')
}

/** The served file: the payload's exact text and its signature. What every host opens (`openFeed`); `dev/check-update-feed.ts` holds the two together. */
export function envelopeText(signed: string, minisig: string): string {
  return `${JSON.stringify({ signed, minisig })}\n`
}

function envelope(payloadFile: string, signatureFile: string, out: string): void {
  const signed = readFileSync(payloadFile, 'utf8')
  const minisig = readFileSync(signatureFile, 'utf8')
  const baked = trustedKey(UPDATE_FEED_PUBLIC_KEY)
  if ('why' in baked) throw new Error(`${baked.why}: hosts would ignore this feed. Put the public key in server/modules/updateFeed.ts first.`)
  if (!verifyMinisign(Buffer.from(signed, 'utf8'), minisig, baked.key)) {
    throw new Error('the signature does not verify with UPDATE_FEED_PUBLIC_KEY: the secret key and the baked-in public key are not a pair')
  }
  writeFileSync(out, envelopeText(signed, minisig))
  console.log(`${out} written and verified`)
}

/** Whether the host has a key to check a feed with; a notice saying why not when it does not. */
function ready(): void {
  const baked = trustedKey(UPDATE_FEED_PUBLIC_KEY)
  if ('why' in baked) console.log(`::notice::No update feed is built: ${baked.why}.`)
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `ready=${'key' in baked}\n`)
}

if (import.meta.main) {
  const [command, ...args] = process.argv.slice(2)
  if (command === 'ready') ready()
  else if (command === 'build' && args[0]) await build(args[0])
  else if (command === 'envelope' && args.length === 3) envelope(args[0]!, args[1]!, args[2]!)
  else {
    console.error('usage: bun dev/update-feed.ts ready | build <payload.json> | envelope <payload.json> <payload.json.minisig> <updates.json>')
    process.exit(2)
  }
}
