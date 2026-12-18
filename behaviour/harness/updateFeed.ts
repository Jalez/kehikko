/**
 * The world of `features/update-feed.feature` (`@world:update-feed`): the host's own update feed reader
 * (`updateFeed`, `server/modules/updateFeed.ts`) against a feed address that serves what the scenario says, with no
 * host running. "Kehikot's key" is a throwaway Ed25519 keypair made in this run, in memory, and signed with as
 * `minisign -S` signs; the feed's cache is in a temporary folder of its own. The real key is the person's: it is a
 * repository secret, and none is in this repository.
 */
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { GherkinWorld as World } from 'kehikot-module-protocol/testing/gherkin'

import type { ModuleRelease } from '../../src/shared/moduleReleases.ts'
import { envelopeText, payloadText } from '../../dev/update-feed.ts'
import { UPDATE_FEED_KEY_PLACEHOLDER, updateFeed, withFeedLines, type UpdateFeed } from '../../server/modules/updateFeed.ts'

/** A throwaway minisign keypair: its public key line (`RW…`), and a signer that writes what `minisign -S` writes (prehashed, its default). */
export function throwawayKey(keyId: string) {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const id = Buffer.from(keyId.padEnd(8, '_').slice(0, 8), 'latin1')
  const raw = Buffer.from(publicKey.export({ format: 'jwk' }).x!, 'base64url')
  return {
    line: Buffer.concat([Buffer.from('Ed', 'latin1'), id, raw]).toString('base64'),
    sign(message: string, trusted = 'kehikot update feed'): string {
      const sig = sign(null, createHash('blake2b512').update(Buffer.from(message)).digest(), privateKey)
      const global = sign(null, Buffer.concat([sig, Buffer.from(trusted)]), privateKey)
      const line = Buffer.concat([Buffer.from('ED', 'latin1'), id, sig]).toString('base64')
      return `untrusted comment: signature from minisign secret key\n${line}\ntrusted comment: ${trusted}\n${global.toString('base64')}\n`
    },
  }
}

export const REPO = 'someone/kehikko-sample'
const KEY_ID = 'kehikot1'
const ADDRESS = 'https://feed.example.test/updates.json'

export class FeedWorld implements World {
  readonly dir = mkdtempSync(join(tmpdir(), 'kehikot-update-feed-'))
  /** The key this host trusts: what `UPDATE_FEED_PUBLIC_KEY` would hold. */
  readonly kehikot = throwawayKey(KEY_ID)
  /** The line baked into the host this scenario plays: Kehikot's key, unless a step says otherwise. */
  baked = this.kehikot.line
  /** What the feed's address answers with. */
  served = ''
  asked = 0
  readonly said: string[] = []
  #feed: UpdateFeed | null = null

  /** The feed's payload saying one release of Sample with one line, as the workflow writes it. */
  payload(version: string, line: string): string {
    return payloadText(new Map([[REPO, [{ tag: `v${version}`, protocol: '2.102.0', lines: [line] }]]]), '2026-12-18T10:00:00.000Z')
  }

  serve(signed: string, minisig: string | null): void {
    this.served = minisig === null ? `${JSON.stringify({ signed })}\n` : envelopeText(signed, minisig)
  }

  /** Another key, made here, that names Kehikot's key id: all an impostor needs to copy from a real signature. */
  impostor() {
    return throwawayKey(KEY_ID)
  }

  placeholder(): void {
    this.baked = UPDATE_FEED_KEY_PLACEHOLDER
  }

  /** A check for updates: the reader is made the way the host makes it at start, then asked. */
  async check(): Promise<void> {
    this.#feed ??= updateFeed({
      url: ADDRESS,
      publicKey: this.baked,
      cache: join(this.dir, 'update-feed.json'),
      fetch: async () => {
        this.asked++
        return new Response(this.served, { headers: { etag: '"one"' } })
      },
      log: (line) => this.said.push(line),
    })
    await this.#feed.refresh()
  }

  /** The lines the Updates menu shows under one of Sample's releases, from the feed: what `withFeedLines` hands the row. */
  linesUnder(version: string): readonly string[] | null {
    const release: ModuleRelease = { follows: 'release', installed: 'v1.0.0', newest: `v${version}`, target: `v${version}`, notes: [`v${version}`], needsNewer: null, repo: REPO, error: null }
    const read = this.#feed ? withFeedLines(release, this.#feed) : release
    return read.lines?.[`v${version}`] ?? null
  }

  problems(): string[] {
    return []
  }

  async end(): Promise<void> {
    rmSync(this.dir, { recursive: true, force: true })
  }
}

export const updateFeedWorld = async () => new FeedWorld()
