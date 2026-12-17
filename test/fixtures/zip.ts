import { deflateRawSync } from 'node:zlib'

/** One entry of a made-up archive. `claims`: the unpacked size its directory says, when it lies; `method`: how it is kept. */
export interface ZipEntry {
  name: string
  bytes: Uint8Array
  method?: number
  claims?: number
  encrypted?: boolean
}

/** A zip archive as GitHub Actions writes one: local headers, the entries, the central directory and its end. */
export function zipOf(entries: readonly ZipEntry[]): Uint8Array {
  const parts: Buffer[] = []
  const directory: Buffer[] = []
  let at = 0
  for (const { name, bytes, method = 8, claims = bytes.length, encrypted = false } of entries) {
    const label = Buffer.from(name)
    const data = method === 8 ? deflateRawSync(bytes) : Buffer.from(bytes)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(method, 8)
    local.writeUInt16LE(label.length, 26)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(encrypted ? 1 : 0, 8)
    central.writeUInt16LE(method, 10)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(claims, 24)
    central.writeUInt16LE(label.length, 28)
    central.writeUInt32LE(at, 42)
    parts.push(local, label, data)
    directory.push(central, label)
    at += local.length + label.length + data.length
  }
  const listed = Buffer.concat(directory)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(listed.length, 12)
  end.writeUInt32LE(at, 16)
  return new Uint8Array(Buffer.concat([...parts, listed, end]))
}
