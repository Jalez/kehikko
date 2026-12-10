import { createHash, createPublicKey, verify } from 'node:crypto'

/**
 * Minisign signatures, verified (https://jedisct1.github.io/minisign/ — the format the desktop app's
 * updater already uses). Pure: nothing is read from disk or the network, nothing is signed.
 *
 * A public key is the second line of a `minisign.pub` file: base64 of `Ed` (2 bytes), the key id
 * (8) and the Ed25519 key (32). A signature file is four lines:
 *
 *   untrusted comment: …
 *   base64(algorithm (2) · key id (8) · signature (64))
 *   trusted comment: …
 *   base64(global signature (64))
 *
 * `ED` signs the BLAKE2b-512 of the message (what minisign makes by default), `Ed` the message
 * itself (legacy). The global signature covers the signature and the trusted comment, so the
 * trusted comment cannot be swapped either. Anything that does not read is refused, never guessed.
 */

export interface PublicKey {
  keyId: Buffer
  key: ReturnType<typeof createPublicKey>
}

/** A public key from its base64 line (or a whole `minisign.pub`, comment line and all); throws when it does not read. */
export function readPublicKey(text: string): PublicKey {
  const line = text
    .split('\n')
    .map((one) => one.trim())
    .filter((one) => one && !one.startsWith('untrusted comment:'))[0]
  const raw = Buffer.from(line ?? '', 'base64')
  if (raw.length !== 42 || raw.subarray(0, 2).toString('latin1') !== 'Ed') throw new Error('not a minisign public key')
  const x = raw.subarray(10).toString('base64url')
  return { keyId: raw.subarray(2, 10), key: createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x }, format: 'jwk' }) }
}

/** What a signature says once it verified: its trusted comment. */
export interface Verified {
  trusted: string
}

/**
 * Whether `signature` (a whole `.minisig` file) is `key`'s signature of `message`: its trusted
 * comment when it is, null for anything else — another key, another message, a changed comment,
 * a file that does not read.
 */
export function verifyMinisign(message: Uint8Array, signature: string, key: PublicKey): Verified | null {
  const lines = signature.replace(/\r/g, '').split('\n')
  if (lines.length < 4 || !lines[0]!.startsWith('untrusted comment:') || !lines[2]!.startsWith('trusted comment: ')) return null
  const sig = Buffer.from(lines[1]!.trim(), 'base64')
  const global = Buffer.from(lines[3]!.trim(), 'base64')
  if (sig.length !== 74 || global.length !== 64) return null
  const algorithm = sig.subarray(0, 2).toString('latin1')
  if (algorithm !== 'ED' && algorithm !== 'Ed') return null
  if (!sig.subarray(2, 10).equals(key.keyId)) return null
  const signed = algorithm === 'ED' ? createHash('blake2b512').update(message).digest() : Buffer.from(message)
  const trusted = lines[2]!.slice('trusted comment: '.length)
  try {
    if (!verify(null, signed, key.key, sig.subarray(10))) return null
    if (!verify(null, Buffer.concat([sig.subarray(10), Buffer.from(trusted, 'utf8')]), key.key, global)) return null
  } catch {
    return null
  }
  return { trusted }
}
