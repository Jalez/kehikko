/**
 * `bun dev/check-update-feed.ts` (a step of `bun run verify`): what `dev/update-feed.ts` makes is a feed every host
 * opens.
 *
 * The feed is made by one program (`dev/update-feed.ts`, in `.github/workflows/update-feed.yml`) and read by another
 * (`openFeed`, `server/modules/updateFeed.ts`, in every installed host), and a host ignores a feed it cannot open,
 * whole and without a word. So a drift between the two — the payload's format, a bound, the envelope, the signature —
 * would make every host stop reading the feed. This builds a feed with the generator's own functions from releases as
 * GitHub lists them, signs it as `minisign -S` does with a throwaway key made here, and opens it with the host's:
 *
 * - it opens, and says what was built: published `vX.Y.Z` releases newest first, at most `MAX_RELEASES`, each line
 *   within `MAX_LINE`, the repository found whatever its case, and the same feed again is "unchanged" (`sameModules`);
 * - it does not open unsigned, signed by another key, or edited after it was signed.
 *
 * The real key is the person's, a repository secret; none is in this repository.
 *
 * Replaces `update-feed.test.ts`, deleted with the unit tests (Jalez/kehikko#1092).
 */
import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto'

import { readPublicKey } from '../server/modules/minisign.ts'
import { MAX_LINE, MAX_RELEASES, openFeed, type FeedRelease } from '../server/modules/updateFeed.ts'
import { report } from './ratchet.ts'
import { envelopeText, moduleEntry, payloadText, sameModules, type ListedRelease } from './update-feed.ts'

/** A throwaway minisign keypair, and a signer that writes what `minisign -S` writes (prehashed, minisign's default). */
function keypair(id: string) {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const keyId = Buffer.from(id.padEnd(8, '_').slice(0, 8), 'latin1')
  const raw = Buffer.from(publicKey.export({ format: 'jwk' }).x!, 'base64url')
  const line = Buffer.concat([Buffer.from('Ed', 'latin1'), keyId, raw]).toString('base64')
  return { line, sign: (message: string) => minisig(privateKey, keyId, Buffer.from(message), 'kehikot update feed') }
}

function minisig(key: KeyObject, keyId: Buffer, message: Buffer, trusted: string): string {
  const sig = sign(null, createHash('blake2b512').update(message).digest(), key)
  const global = sign(null, Buffer.concat([sig, Buffer.from(trusted)]), key)
  return `untrusted comment: signature from minisign secret key\n${Buffer.concat([Buffer.from('ED', 'latin1'), keyId, sig]).toString('base64')}\ntrusted comment: ${trusted}\n${global.toString('base64')}\n`
}

const REPO = 'Jalez/kehikko-sample'
const OTHER = 'Jalez/kehikko-other'
/* As GitHub lists them: a draft, a prerelease, a tag that is not a release, more releases than a feed keeps, and notes
   whose lines are longer than a feed holds. */
const listed: ListedRelease[] = [
  { tag_name: 'v2.0.0-rc.1', prerelease: true, body: '- not yet' },
  { tag_name: 'v9.9.9', draft: true, body: '- a draft' },
  { tag_name: 'nightly', body: '- not a release' },
  ...Array.from({ length: MAX_RELEASES + 5 }, (_, i) => ({ tag_name: `v1.${i}.0`, body: `- what 1.${i}.0 changed\n- ${'a long line '.repeat(60)}` })),
]

const NEWEST = `1.${MAX_RELEASES + 4}.0`
const said: string[] = []
const key = keypair('checkkey')
const modules = new Map<string, FeedRelease[]>([
  [REPO, await moduleEntry(listed, async (tag) => (tag === 'v1.0.0' ? null : '2.100.0'))],
  [OTHER, await moduleEntry([{ tag_name: 'v0.1.0', body: '' }], async () => '2.1.0')],
])
const signed = payloadText(modules, '2026-12-18T10:00:00.000Z')
const served = envelopeText(signed, key.sign(signed))
const pub = readPublicKey(key.line)

const opened = openFeed(served, pub)
if (!opened) said.push('A feed made by dev/update-feed.ts and signed as minisign signs does not open with the host’s openFeed: every host would ignore it.')
else {
  const tags = opened.modules.get(REPO.toLowerCase())?.map((one) => one.tag) ?? []
  const want = Array.from({ length: MAX_RELEASES + 5 }, (_, i) => `v1.${i}.0`).reverse().slice(0, MAX_RELEASES)
  if (JSON.stringify(tags) !== JSON.stringify(want)) said.push(`The feed opened says ${tags.length} releases of ${REPO} (${tags.slice(0, 3).join(', ')}…), not the ${want.length} newest published ones (${want.slice(0, 3).join(', ')}…).`)
  const lines = [...opened.modules.values()].flat().flatMap((one) => one.lines)
  if (lines.some((line) => line.length > MAX_LINE)) said.push(`A line in the feed is longer than MAX_LINE (${MAX_LINE}).`)
  if (!lines.includes(`what ${NEWEST} changed`)) said.push('The feed opened has lost the lines its releases were built with.')
  if (opened.modules.get(OTHER.toLowerCase())?.[0]?.protocol !== '2.1.0') said.push('The feed opened has lost a release’s protocol pin.')
  if (!sameModules(modules, opened.modules)) said.push('The feed as built and the feed as opened differ: every run would publish it again (sameModules).')
}

const envelope = JSON.parse(served) as { signed: string; minisig: string }
if (openFeed(JSON.stringify({ signed: envelope.signed }), pub)) said.push('An unsigned feed opens.')
if (openFeed(envelopeText(signed, keypair('otherkey').sign(signed)), pub)) said.push('A feed signed by another key opens.')
if (openFeed(JSON.stringify({ ...envelope, signed: envelope.signed.replace(`v${NEWEST}`, 'v9.9.9') }), pub)) said.push('A feed edited after it was signed opens.')

process.exit(report('dev/update-feed.ts', said, 'dev/update-feed.ts: what it makes, signed as minisign signs, opens with the host’s openFeed; unsigned, another key’s or edited, it does not.'))
