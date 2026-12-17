import { inflateRaw } from 'node:zlib'

import { LIMITS, TRACKER_SHOT_TYPES, type TrackerShotType } from 'kehikot-module-protocol'

import { sniffImage } from './images.ts'

/**
 * The pictures in an archive a CI run kept (`tracker.shotsOpen`, protocol 2.191.0). The archive is a file a stranger's
 * branch made, so nothing it says of itself is relied on:
 * - unpacking is stopped by the bytes that come out (`LIMITS.TRACKER_IMAGE_BYTES` an entry, `TRACKER_SHOTS_UNPACKED` in
 *   all), whatever size its directory gives, and after `TRACKER_SHOTS_ENTRIES` entries;
 * - a picture is one by its first bytes, never by its name, and never SVG;
 * - a name is text for a person. It names no file here: nothing is unpacked to disk.
 *
 * Pure but for the CPU, and it unpacks off the loop. Reads what GitHub writes: entries kept or deflated, in one file.
 */

export interface ArchivePicture {
  /** Where it is in the archive's directory: what `pictureAt` finds it by. */
  entry: number
  label: string
  mime: TrackerShotType
  bytes: Uint8Array
}

interface Entry {
  name: string
  method: number
  packed: number
  /** Its unpacked size as the directory says: only ever a reason to skip it sooner. */
  claims: number
  at: number
  locked: boolean
}

const END = 0x06054b50
const CENTRAL = 0x02014b50
const LOCAL = 0x04034b50
/** The end record's own length, and the longest comment that may follow it. */
const END_BYTES = 22
const COMMENT_MOST = 0xffff
const NAMED_A_PICTURE = /\.(?:png|jpe?g|gif|webp)$/i

const viewOf = (zip: Uint8Array) => Buffer.from(zip.buffer, zip.byteOffset, zip.byteLength)

/** The archive's entries, at most `TRACKER_SHOTS_ENTRIES`, and whether it says it has more; null when it is no archive. */
function entriesOf(zip: Buffer): { entries: Entry[]; more: boolean } | null {
  let end = zip.length - END_BYTES
  const first = Math.max(0, end - COMMENT_MOST)
  while (end >= first && zip.readUInt32LE(end) !== END) end -= 1
  if (end < first) return null
  const count = zip.readUInt16LE(end + 10)
  let at = zip.readUInt32LE(end + 16)
  const entries: Entry[] = []
  while (entries.length < Math.min(count, LIMITS.TRACKER_SHOTS_ENTRIES)) {
    if (at + 46 > end || zip.readUInt32LE(at) !== CENTRAL) break
    const name = zip.readUInt16LE(at + 28)
    entries.push({
      name: zip.toString('utf8', at + 46, Math.min(end, at + 46 + name)),
      locked: (zip.readUInt16LE(at + 8) & 1) === 1,
      method: zip.readUInt16LE(at + 10),
      packed: zip.readUInt32LE(at + 20),
      claims: zip.readUInt32LE(at + 24),
      at: zip.readUInt32LE(at + 42),
    })
    at += 46 + name + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32)
  }
  return { entries, more: count > entries.length }
}

type Unpacked = { bytes: Uint8Array } | { over: true } | { unreadable: true }

/** One entry's bytes, at most `most`: `over` when more come out, `unreadable` when it is broken, locked or kept another way. */
async function unpack(zip: Buffer, entry: Entry, most: number): Promise<Unpacked> {
  if (entry.locked || entry.at + 30 > zip.length || zip.readUInt32LE(entry.at) !== LOCAL) return { unreadable: true }
  const from = entry.at + 30 + zip.readUInt16LE(entry.at + 26) + zip.readUInt16LE(entry.at + 28)
  if (from + entry.packed > zip.length) return { unreadable: true }
  const data = zip.subarray(from, from + entry.packed)
  if (entry.method === 0) return data.length > most ? { over: true } : { bytes: new Uint8Array(data) }
  if (entry.method !== 8) return { unreadable: true }
  return new Promise((done) => {
    inflateRaw(data, { maxOutputLength: most }, (error, out) => {
      if (!error) done({ bytes: new Uint8Array(out) })
      else done((error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE' ? { over: true } : { unreadable: true })
    })
  })
}

/** A raster image type by the first bytes, or null. */
function typeOf(bytes: Uint8Array): TrackerShotType | null {
  const mime = sniffImage(bytes)
  return TRACKER_SHOT_TYPES.find((one) => one === mime) ?? null
}

/** The last part of a name, as a person reads it: no control or direction characters, cut to fit. */
const labelOf = (name: string) => (name.split(/[\\/]/).at(-1) ?? '').replace(/\p{C}/gu, '').slice(0, LIMITS.TRACKER_LABEL)

/** Every picture of an archive, in its order, and whether it holds more than was taken out; null when it is no archive. */
export async function picturesIn(archive: Uint8Array): Promise<{ pictures: ArchivePicture[]; clipped: boolean } | null> {
  const zip = viewOf(archive)
  const read = entriesOf(zip)
  if (!read) return null
  const pictures: ArchivePicture[] = []
  let clipped = read.more
  let left = LIMITS.TRACKER_SHOTS_UNPACKED
  for (const [at, entry] of read.entries.entries()) {
    if (/[\\/]$/.test(entry.name)) continue
    if (left <= 0 || pictures.length >= LIMITS.TRACKER_SHOTS) return { pictures, clipped: true }
    if (entry.claims > LIMITS.TRACKER_IMAGE_BYTES) {
      /* Too large to show, or no picture: its name is only a hint of which. */
      if (NAMED_A_PICTURE.test(entry.name)) clipped = true
      continue
    }
    const most = Math.min(left, LIMITS.TRACKER_IMAGE_BYTES)
    const got = await unpack(zip, entry, most)
    if ('over' in got) {
      left -= most
      clipped = true
    } else if ('bytes' in got) {
      left -= got.bytes.length
      const mime = typeOf(got.bytes)
      if (mime) pictures.push({ entry: at, label: labelOf(entry.name), mime, bytes: got.bytes })
    }
  }
  return { pictures, clipped }
}

/** One picture found before, by its place in the directory: only it is unpacked. Null when it is not there. */
export async function pictureAt(archive: Uint8Array, at: number): Promise<Pick<ArchivePicture, 'mime' | 'bytes'> | null> {
  const zip = viewOf(archive)
  const entry = entriesOf(zip)?.entries[at]
  if (!entry) return null
  const got = await unpack(zip, entry, LIMITS.TRACKER_IMAGE_BYTES)
  const mime = 'bytes' in got ? typeOf(got.bytes) : null
  return mime && 'bytes' in got ? { mime, bytes: got.bytes } : null
}
