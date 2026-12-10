import { describe, expect, test } from 'bun:test'
import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { readPublicKey, verifyMinisign } from '../server/modules/minisign.ts'
import { feedUrl, openFeed, PUBLISHED_FEED, readPayload, updateFeed, withFeedLines, type FeedRelease } from '../server/modules/updateFeed.ts'
import { bundleDesk } from '../server/modules/moduleBundles.ts'
import { moduleEntry, payloadText, sameModules } from '../dev/update-feed.ts'
import { forgetSummaries, knowLines, linesKnown, summariesOf } from '../src/host/summaryMemo.ts'
import type { ModuleRelease } from '../src/shared/moduleReleases.ts'

/*
 * The update feed: a minisign-signed file of every official module's releases, read with one
 * conditional request. Every key here is a THROWAWAY pair made for the test run; the real key is
 * the person's, set as a repository secret, and never in this repository.
 */

/** A throwaway minisign keypair, and a signer that writes what `minisign -S` writes. */
function keypair(id = 'testkey1') {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const keyId = Buffer.from(id.padEnd(8, '_').slice(0, 8), 'latin1')
  const raw = Buffer.from(publicKey.export({ format: 'jwk' }).x!, 'base64url')
  const line = Buffer.concat([Buffer.from('Ed', 'latin1'), keyId, raw]).toString('base64')
  return { line, pub: `untrusted comment: minisign public key\n${line}\n`, sign: (message: string | Buffer, trusted = 'kehikot update feed', prehash = true) => minisig(privateKey, keyId, Buffer.from(message), trusted, prehash) }
}

function minisig(key: KeyObject, keyId: Buffer, message: Buffer, trusted: string, prehash: boolean): string {
  const signed = prehash ? createHash('blake2b512').update(message).digest() : message
  const sig = sign(null, signed, key)
  const global = sign(null, Buffer.concat([sig, Buffer.from(trusted)]), key)
  return `untrusted comment: signature from minisign secret key\n${Buffer.concat([Buffer.from(prehash ? 'ED' : 'Ed', 'latin1'), keyId, sig]).toString('base64')}\ntrusted comment: ${trusted}\n${global.toString('base64')}\n`
}

const REPO = 'Jalez/kehikko-sample'
const release = (tag: string, protocol: string | null = '2.100.0', lines = [`in ${tag}`]): FeedRelease => ({ tag, protocol, lines })

function payload(modules: Record<string, FeedRelease[]> = { [REPO]: [release('v1.2.0'), release('v1.1.0')] }, generated = '2026-12-09T10:00:00.000Z') {
  return payloadText(new Map(Object.entries(modules)), generated)
}

function served(key: ReturnType<typeof keypair>, text = payload()) {
  return JSON.stringify({ signed: text, minisig: key.sign(text) })
}

describe('minisign', () => {
  const key = keypair()
  const pub = readPublicKey(key.pub)

  test('a signature by the key verifies, prehashed (minisign’s default) and legacy, and says its trusted comment', () => {
    expect(verifyMinisign(Buffer.from('hello'), key.sign('hello'), pub)).toEqual({ trusted: 'kehikot update feed' })
    expect(verifyMinisign(Buffer.from('hello'), key.sign('hello', 'old', false), pub)).toEqual({ trusted: 'old' })
  })

  test('another message, a changed trusted comment, another key or a mangled file is refused', () => {
    const sig = key.sign('hello')
    expect(verifyMinisign(Buffer.from('hellp'), sig, pub)).toBeNull()
    expect(verifyMinisign(Buffer.from('hello'), sig.replace('trusted comment: kehikot update feed', 'trusted comment: something else'), pub)).toBeNull()
    expect(verifyMinisign(Buffer.from('hello'), keypair('testkey1').sign('hello'), pub)).toBeNull()
    expect(verifyMinisign(Buffer.from('hello'), keypair('otherkey').sign('hello'), pub)).toBeNull()
    expect(verifyMinisign(Buffer.from('hello'), 'not a signature', pub)).toBeNull()
    expect(verifyMinisign(Buffer.from('hello'), sig.split('\n').slice(0, 2).join('\n'), pub)).toBeNull()
  })

  test('a public key reads from its line or the whole file, and anything else throws', () => {
    expect(readPublicKey(key.line).keyId.toString('latin1')).toBe('testkey1')
    expect(() => readPublicKey('')).toThrow()
    expect(() => readPublicKey('RWQ=')).toThrow()
  })
})

describe('the feed file', () => {
  const key = keypair()
  const pub = readPublicKey(key.line)

  test('a signed payload opens; unsigned, signed by another key, or edited after signing does not', () => {
    expect(openFeed(served(key), pub)?.modules.get(REPO.toLowerCase())?.map((one) => one.tag)).toEqual(['v1.2.0', 'v1.1.0'])
    expect(openFeed(JSON.stringify({ signed: payload() }), pub)).toBeNull()
    expect(openFeed(served(keypair('otherkey')), pub)).toBeNull()
    const edited = JSON.parse(served(key)) as { signed: string; minisig: string }
    expect(openFeed(JSON.stringify({ ...edited, signed: edited.signed.replace('v1.2.0', 'v9.9.9') }), pub)).toBeNull()
    expect(openFeed('not json', pub)).toBeNull()
  })

  test('a payload that does not read is refused whole, even signed', () => {
    const bad = [
      JSON.stringify({ format: 2, generated: '2026-12-09T10:00:00Z', modules: {} }),
      JSON.stringify({ format: 1, modules: {} }),
      JSON.stringify({ format: 1, generated: '2026-12-09T10:00:00Z', modules: { 'not a repo': { releases: [] } } }),
      JSON.stringify({ format: 1, generated: '2026-12-09T10:00:00Z', modules: { [REPO]: { releases: [{ tag: 'main', protocol: null, lines: [] }] } } }),
      JSON.stringify({ format: 1, generated: '2026-12-09T10:00:00Z', modules: { [REPO]: { releases: [{ tag: 'v1.0.0', protocol: '^2', lines: [] }] } } }),
      JSON.stringify({ format: 1, generated: '2026-12-09T10:00:00Z', modules: { [REPO]: { releases: [{ tag: 'v1.0.0', protocol: null, lines: ['x'.repeat(301)] }] } } }),
    ]
    for (const text of bad) {
      expect(() => readPayload(text)).toThrow()
      expect(openFeed(served(key, text), pub)).toBeNull()
    }
  })

  test('where it is read from: the published feed, a URL, or off — and off whenever the official list is', () => {
    expect(feedUrl({})).toBe(PUBLISHED_FEED)
    expect(PUBLISHED_FEED).toBe('https://jalez.github.io/kehikko/updates.json')
    expect(feedUrl({ KEHIKOT_UPDATE_FEED: 'http://127.0.0.1:9/updates.json' })).toBe('http://127.0.0.1:9/updates.json')
    expect(feedUrl({ KEHIKOT_UPDATE_FEED: 'off' })).toBeNull()
    expect(feedUrl({ KEHIKOT_UPDATE_FEED: 'file:///etc/passwd' })).toBeNull()
    expect(feedUrl({ KEHIKOT_OFFICIAL_LIST: 'off' })).toBeNull()
  })
})

/** A fake CDN: answers what `serve` says, with ETags and 304s, and records each request. */
function cdn(body: () => string | null, etag: () => string | null = () => null) {
  const asked: { headers: Record<string, string> }[] = []
  const fetch = async (_url: string, init: { headers: Record<string, string> }) => {
    asked.push({ headers: init.headers })
    const tag = etag()
    if (tag && init.headers['if-none-match'] === tag) return new Response(null, { status: 304 })
    const text = body()
    return text === null ? new Response('gone', { status: 404 }) : new Response(text, { status: 200, headers: tag ? { etag: tag } : {} })
  }
  return { asked, fetch }
}

describe('reading the feed', () => {
  const key = keypair()
  const scratch = () => join(mkdtempSync(join(tmpdir(), 'update-feed-')), 'update-feed.json')

  test('a good feed is taken and kept; the next check asks conditionally, and a 304 keeps what it has', async () => {
    const cache = scratch()
    let now = 0
    const fake = cdn(() => served(key), () => '"v1"')
    const feed = updateFeed({ url: 'https://cdn.test/updates.json', publicKey: key.line, cache, fetch: fake.fetch, now: () => now })
    await feed.refresh()
    expect(feed.releasesOf('jalez/KEHIKKO-sample')?.map((one) => one.tag)).toEqual(['v1.2.0', 'v1.1.0'])
    expect(existsSync(cache)).toBe(true)
    now += 61_000
    await feed.refresh()
    expect(fake.asked.map((one) => one.headers['if-none-match'] ?? null)).toEqual([null, '"v1"'])
    expect(feed.releasesOf(REPO)?.length).toBe(2)
    /* A start with no network reads the kept one, signature and all. */
    const again = updateFeed({ url: 'https://cdn.test/updates.json', publicKey: key.line, cache, fetch: async () => { throw new Error('offline') } })
    expect(again.releasesOf(REPO)?.length).toBe(2)
    rmSync(join(cache, '..'), { recursive: true, force: true })
  })

  test('an unsigned feed, one by another key, or a 404 is ignored whole and nothing is kept', async () => {
    for (const body of [JSON.stringify({ signed: payload() }), served(keypair('otherkey')), null]) {
      const cache = scratch()
      const feed = updateFeed({ url: 'https://cdn.test/updates.json', publicKey: key.line, cache, fetch: cdn(() => body).fetch })
      await feed.refresh()
      expect(feed.releasesOf(REPO)).toBeNull()
      expect(existsSync(cache)).toBe(false)
      rmSync(join(cache, '..'), { recursive: true, force: true })
    }
  })

  test('an older feed than the one held (a replay) is refused, and the held one stays', async () => {
    let now = 0
    let text = served(key, payload({ [REPO]: [release('v1.3.0')] }, '2026-12-09T12:00:00.000Z'))
    const cache = scratch()
    const feed = updateFeed({ url: 'https://cdn.test/updates.json', publicKey: key.line, cache, fetch: cdn(() => text).fetch, now: () => now })
    await feed.refresh()
    text = served(key, payload({ [REPO]: [release('v1.2.0')] }, '2026-12-09T11:00:00.000Z'))
    now += 61_000
    await feed.refresh()
    expect(feed.releasesOf(REPO)?.map((one) => one.tag)).toEqual(['v1.3.0'])
    rmSync(join(cache, '..'), { recursive: true, force: true })
  })

  test('the same feed answered again without an ETag is not written again', async () => {
    let now = 0
    const cache = scratch()
    const text = served(key)
    const feed = updateFeed({ url: 'https://cdn.test/updates.json', publicKey: key.line, cache, fetch: cdn(() => text).fetch, now: () => now })
    await feed.refresh()
    rmSync(cache)
    now += 61_000
    await feed.refresh()
    expect(existsSync(cache)).toBe(false)
    rmSync(join(cache, '..'), { recursive: true, force: true })
  })

  test('with no public key baked in, or no URL, nothing is asked at all', async () => {
    const fake = cdn(() => served(key))
    await updateFeed({ url: 'https://cdn.test/updates.json', publicKey: '', cache: scratch(), fetch: fake.fetch }).refresh()
    await updateFeed({ url: null, publicKey: key.line, cache: scratch(), fetch: fake.fetch }).refresh()
    expect(fake.asked).toEqual([])
  })

  test('a feed that never answers is given up on in time, and the host has what it had', async () => {
    const feed = updateFeed({
      url: 'https://cdn.test/updates.json',
      publicKey: key.line,
      cache: scratch(),
      timeoutMs: 50,
      fetch: (_url, init) => new Promise((_, refuse) => init.signal.addEventListener('abort', () => refuse(new Error('aborted')))),
    })
    const started = Date.now()
    await feed.refresh()
    expect(Date.now() - started).toBeLessThan(1_000)
    expect(feed.releasesOf(REPO)).toBeNull()
  })
})

describe('what the feed fills in', () => {
  const fed = { releasesOf: (repo: string) => (repo.toLowerCase() === REPO.toLowerCase() ? [release('v1.2.0', '2.100.0', ['two']), release('v1.1.0', null, ['one'])] : null) }

  test('a row’s lines, for the releases it shows and only those; a repository the feed lacks is as it was', () => {
    const base: ModuleRelease = { follows: 'release', installed: 'v1.0.0', newest: 'v1.2.0', target: 'v1.2.0', notes: ['v1.2.0', 'v1.1.0'], needsNewer: null, repo: REPO, error: null }
    expect(withFeedLines(base, fed).lines).toEqual({ 'v1.2.0': ['two'], 'v1.1.0': ['one'] })
    expect(withFeedLines({ ...base, notes: ['v1.0.0'] }, fed)).toEqual({ ...base, notes: ['v1.0.0'] })
    expect(withFeedLines({ ...base, repo: 'Someone/else' }, fed).lines).toBeUndefined()
    expect(withFeedLines({ ...base, repo: null }, fed).lines).toBeUndefined()
  })

  test('a bundled copy’s releases and pins come from the feed: no ls-remote, no package.json asked', async () => {
    const asked: string[] = []
    const bundles = bundleDesk({
      root: mkdtempSync(join(tmpdir(), 'update-feed-bundles-')),
      repoOf: () => REPO,
      have: '2.100.0',
      feed: fed,
      tags: { tags: async (url) => (asked.push(url), { ok: false as const, why: 'not to be asked', at: 0 }) },
      fetch: async (url) => (asked.push(String(url)), new Response('', { status: 500 })),
    })
    expect(await bundles.newestFor({ id: 'kehikot.sample', repo: REPO })).toEqual({ tag: 'v1.2.0', needsNewer: null, error: null })
    expect(asked).toEqual([])
  })

  test('without the feed the same read asks the remote, as before', async () => {
    const asked: string[] = []
    const bundles = bundleDesk({
      root: mkdtempSync(join(tmpdir(), 'update-feed-bundles-')),
      repoOf: () => REPO,
      have: '2.100.0',
      feed: { releasesOf: () => null },
      tags: { tags: async (url) => (asked.push(url), { ok: true as const, tags: ['v1.2.0'], at: 0 }) },
      fetch: async (url) => (asked.push(String(url)), new Response('{"dependencies":{"kehikot-module-protocol":"2.100.0"}}')),
    })
    expect((await bundles.newestFor({ id: 'kehikot.sample', repo: REPO })).tag).toBe('v1.2.0')
    expect(asked.length).toBe(2)
  })
})

describe('the page’s lines', () => {
  test('lines a check carried are in hand at once, and summariesOf asks nothing for them', async () => {
    forgetSummaries()
    knowLines({ repo: REPO, lines: { 'v1.2.0': ['two'] } })
    expect(linesKnown(REPO, 'v1.2.0')).toEqual(['two'])
    expect(linesKnown(REPO, 'v1.1.0')).toBeUndefined()
    let loads = 0
    expect(await summariesOf(REPO, 'v1.2.0', async () => (loads++, { repo: REPO, tag: 'v1.2.0', name: null, body: '', url: '', publishedAt: null, prerelease: false }))).toEqual(['two'])
    expect(loads).toBe(0)
    forgetSummaries()
  })
})

describe('making the feed (dev/update-feed.ts)', () => {
  test('published vX.Y.Z releases only, newest first, each with its pin and its notes’ lines', async () => {
    const entry = await moduleEntry(
      [
        { tag_name: 'v1.1.0', body: "### What's new\n- **One thing.** More.\n\n<sub>Built from abc</sub>" },
        { tag_name: 'v1.10.0', body: "### What's new\n- Ten." },
        { tag_name: 'v2.0.0-beta.1', body: 'pre', prerelease: true },
        { tag_name: 'v3.0.0', body: 'draft', draft: true },
        { tag_name: 'nightly', body: 'no' },
      ],
      async (tag) => (tag === 'v1.10.0' ? '2.100.0' : null),
    )
    expect(entry).toEqual([
      { tag: 'v1.10.0', protocol: '2.100.0', lines: ['Ten.'] },
      { tag: 'v1.1.0', protocol: null, lines: ['One thing.'] },
    ])
  })

  test('the same releases are the same bytes, whatever order they were read in, and an unchanged feed is not published', () => {
    const a = new Map([[REPO, [release('v1.0.0')]], ['Jalez/kehikko-alpha', [release('v2.0.0')]]])
    const b = new Map([...a.entries()].reverse())
    expect(payloadText(a, 'T')).toBe(payloadText(b, 'T'))
    const published = readPayload(payloadText(a, '2026-12-09T10:00:00.000Z')).modules
    expect(sameModules(b, published)).toBe(true)
    expect(sameModules(new Map([[REPO, [release('v1.0.1')]]]), published)).toBe(false)
    expect(sameModules(a, null)).toBe(false)
  })

  test('what it makes is what a host reads', () => {
    const key = keypair()
    const text = payload()
    expect(openFeed(JSON.stringify({ signed: text, minisig: key.sign(text) }), readPublicKey(key.line))?.generated).toBe('2026-12-09T10:00:00.000Z')
    expect(readFileSync(join(import.meta.dir, '..', '.github', 'workflows', 'update-feed.yml'), 'utf8')).toContain('secrets.UPDATE_FEED_MINISIGN_KEY')
  })
})
