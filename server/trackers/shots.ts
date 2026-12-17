import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { LIMITS, type TrackerImage, type TrackerRow, type TrackerShotArchive, type TrackerShots, type TrackerShotsOpen, type TrackerShotsRefusal } from 'kehikot-module-protocol'

import type { RanBytes, Runner } from '../git/feedback.ts'
import { pressed } from '../git/githubAccount.ts'
import { clip, instant, list, obj, str } from './common.ts'
import { pictureAt, picturesIn } from './shotArchive.ts'

/**
 * The pictures a change's CI took (`tracker.shots`, `tracker.shotsOpen`, `tracker.shot`; protocol 2.191.0), out of the
 * archives its GitHub Actions run kept. Every step is a person's press in a module: nothing here runs on its own, on a
 * timer or when a detail is read.
 *
 * - **Which run is judged here.** The page names a ref and a check's address; the address must be one of that change's
 *   own checks in this host's reading, and a run of that change's own repository. Anything else is `host`, and the
 *   tracker is asked nothing.
 * - **The person's sign-in**, through their own `gh`. Reads go through the account's budget (`githubAccount.ts`) as
 *   pressed ones. A download is bytes, which that runner does not carry: it is made right after a read of the archive's
 *   own record, so a floor or a wait GitHub asked for stops it too.
 * - **At most what was agreed.** The bytes are counted as they arrive, against `most`.
 * - **Kept per commit** in the machine directory (`shotsDir`): the archive as it came, never unpacked to disk, under
 *   names this host makes. Bounded in all by `KEEP_BYTES`, the one used longest ago going first.
 */

/** How much of the disk the archives kept may take, in all. */
export const KEEP_BYTES = 200 * 1024 * 1024
/** A download that was cut off leaves its file; one older than this is swept. */
const PART_MS = 10 * 60_000
/** How many archives' lists of pictures are remembered, so that each picture asked for does not unpack them all again. */
const FOUND_MOST = 8

export interface ShotsOptions {
  /** The change as this project's reading holds it. */
  rowOf(root: string, ref: string): TrackerRow | undefined
  /** Tracker reading is off for this project. */
  off(root: string): boolean
  run: Runner
  /** Runs a program and keeps its output as bytes, at most `limit` of them. */
  bytes(argv: string[], limit: number): Promise<RanBytes>
  dir: string
  log(line: string): void
  keepBytes?: number
}

interface Asked {
  ref: string
  run: string
}

type No = { outcome: 'declined'; why: TrackerShotsRefusal }
/** A run this host may read: its change, the run's id, and where its archives are kept. */
type Where = { row: TrackerRow; id: string; folder: string }

/** The Actions run a check's address names, of the change's own repository; or why it is none this host reads. */
export function runOf(row: Pick<TrackerRow, 'tracker' | 'host' | 'repo'>, address: string): { id: string } | { why: 'host' | 'unsupported' } {
  if (row.tracker !== 'github') return { why: 'unsupported' }
  let url: URL
  try {
    url = new URL(address)
  } catch {
    return { why: 'host' }
  }
  const named = /^\/([^/]+\/[^/]+)\/actions\/runs\/(\d{1,20})(?:\/|$)/.exec(url.pathname)
  if (url.protocol !== 'https:' || url.host.toLowerCase() !== row.host.toLowerCase() || !named) return { why: 'unsupported' }
  return named[1]!.toLowerCase() === row.repo.toLowerCase() ? { id: named[2]! } : { why: 'host' }
}

/** One artifact as GitHub's API gives it, and whether it is past its time; null when it is not one. */
function archiveOf(v: unknown): (Omit<TrackerShotArchive, 'held'> & { run: string; expired: boolean }) | null {
  const a = obj(v)
  const name = clip(str(a.name), LIMITS.TRACKER_LABEL)
  const { id, size_in_bytes: bytes } = a
  if (!Number.isSafeInteger(id) || !Number.isSafeInteger(bytes) || (bytes as number) < 0 || !name) return null
  const expiresAt = instant(a.expires_at)
  return { id: String(id), name, bytes: bytes as number, run: String(obj(a.workflow_run).id ?? ''), expired: a.expired === true, ...(expiresAt ? { expiresAt } : {}) }
}

export class Shots {
  /** Downloads on their way, by file: two presses are one. */
  #opening = new Map<string, Promise<TrackerShotsOpen>>()
  /** Where the pictures of an archive are in it, by file, newest last. */
  #found = new Map<string, number[]>()

  constructor(private readonly options: ShotsOptions) {}

  /** `tracker.shots`: a run's archives, with their sizes. Reads the tracker once and writes nothing. */
  async list(root: string, asked: Asked): Promise<TrackerShots> {
    const at = this.#where(root, asked)
    if ('outcome' in at) return at
    const said = await this.#read(at.row, `actions/runs/${at.id}/artifacts?per_page=${LIMITS.TRACKER_SHOT_ARCHIVES}`)
    if (!said) return this.#no('unreadable', asked, 'the run’s archives could not be listed')
    const all = list(said.artifacts).map(archiveOf).filter((one) => one !== null)
    const live = all.filter((one) => !one.expired).slice(0, LIMITS.TRACKER_SHOT_ARCHIVES)
    if (all.length && !live.length) return this.#no('expired', asked, 'the tracker no longer keeps the run’s archives')
    return {
      outcome: 'listed',
      archives: live.map(({ run: _run, expired: _expired, ...one }) => ({ ...one, held: existsSync(this.#file(at, one.id)) })),
      clipped: typeof said.total_count === 'number' && said.total_count > all.length,
    }
  }

  /** `tracker.shotsOpen`: one archive, downloaded unless it is here, and its pictures. */
  async open(root: string, asked: Asked & { archive: string; most: number }): Promise<TrackerShotsOpen> {
    const at = this.#where(root, asked)
    if ('outcome' in at) return at
    const file = this.#file(at, asked.archive)
    const going = this.#opening.get(file)
    if (going) return going
    const opening = this.#open(at, file, asked).finally(() => this.#opening.delete(file))
    this.#opening.set(file, opening)
    return opening
  }

  /** `tracker.shot`: one picture of an archive that is here. Never asks the tracker. */
  async one(root: string, asked: Asked & { archive: string; n: number }): Promise<TrackerImage> {
    const gone = { outcome: 'declined', why: 'unreadable' } as const
    const at = this.#where(root, asked)
    if ('outcome' in at) return at.why === 'host' ? { outcome: 'declined', why: 'host' } : gone
    const file = this.#file(at, asked.archive)
    const zip = await readFile(file).catch(() => null)
    if (!zip) return gone
    const entry = (this.#found.get(file) ?? (await this.#look(file, zip))?.pictures.map((one) => one.entry))?.[asked.n]
    const picture = entry === undefined ? null : await pictureAt(zip, entry)
    return picture ? { outcome: 'image', mime: picture.mime, base64: Buffer.from(picture.bytes).toString('base64') } : gone
  }

  #no(why: TrackerShotsRefusal, { ref }: Asked, said: string): No {
    this.options.log(`tracker shots: declined (${why}) for ${ref}: ${said}`)
    return { outcome: 'declined', why }
  }

  /** The change and the run, judged against this host's own reading. */
  #where(root: string, asked: Asked): Where | No {
    const row = this.options.rowOf(root, asked.ref)
    if (!row?.detail?.checks?.some((one) => one.url === asked.run)) return this.#no('host', asked, 'the run is not one of that change’s checks in this project’s reading')
    const run = runOf(row, asked.run)
    if ('why' in run) return this.#no(run.why, asked, run.why === 'host' ? 'the run is another repository’s' : 'this host reads the archives of GitHub Actions runs only')
    if (this.options.off(root)) return this.#no('unreadable', asked, 'tracker reading is off for this project')
    const commit = row.detail.headSha?.toLowerCase() ?? ''
    if (!/^[0-9a-f]{7,64}$/.test(commit)) return this.#no('unreadable', asked, 'the reading does not say which commit the run is of')
    const repository = createHash('sha256').update(`${row.host}/${row.repo}`.toLowerCase()).digest('hex').slice(0, 16)
    return { row, id: run.id, folder: join(this.options.dir, repository, commit) }
  }

  #file(at: Where, archive: string): string {
    return join(at.folder, `${at.id}-${archive}.zip`)
  }

  #argv(row: TrackerRow, path: string): string[] {
    return ['gh', 'api', `repos/${row.repo}/${path}`, ...(row.host === 'github.com' ? [] : ['--hostname', row.host])]
  }

  async #read(row: TrackerRow, path: string): Promise<Record<string, unknown> | null> {
    const ran = await pressed(() => this.options.run(this.#argv(row, path)))
    if (ran.code !== 0) return null
    try {
      return obj(JSON.parse(ran.out))
    } catch {
      return null
    }
  }

  async #open(at: Where, file: string, asked: Asked & { archive: string; most: number }): Promise<TrackerShotsOpen> {
    const kept = await readFile(file).catch(() => null)
    const zip = kept ?? (await this.#download(at, asked))
    if ('outcome' in zip) return zip
    const found = await this.#look(file, zip)
    if (!found) return this.#no('unreadable', asked, `archive ${asked.archive} is not one this host can read`)
    if (!found.pictures.length) return this.#no('none', asked, `archive ${asked.archive} holds no picture`)
    if (kept) await utimes(file, new Date(), new Date()).catch(() => {})
    else await this.#keep(file, zip).catch((error: unknown) => this.options.log(`tracker shots: archive ${asked.archive} could not be kept: ${error instanceof Error ? error.message : String(error)}`))
    return { outcome: 'opened', pictures: found.pictures.map(({ label, mime, bytes }, n) => ({ n, label, mime, bytes: bytes.length })), clipped: found.clipped }
  }

  /** The archive's own record first, then its bytes: at most what the person agreed to, as they arrive. */
  async #download({ row, id }: Where, asked: Asked & { archive: string; most: number }): Promise<Uint8Array | No> {
    const path = `actions/artifacts/${asked.archive}`
    const said = archiveOf(await this.#read(row, path))
    if (!said) return this.#no('unreadable', asked, `archive ${asked.archive} could not be read`)
    if (said.run !== id) return this.#no('host', asked, `archive ${asked.archive} is not that run’s`)
    if (said.expired) return this.#no('expired', asked, `archive ${asked.archive} is past its time`)
    const most = Math.min(asked.most, LIMITS.TRACKER_SHOTS_BYTES)
    if (said.bytes > most) return this.#no('size', asked, `archive ${asked.archive} is ${said.bytes} bytes, over ${most}`)
    const ran = await this.options.bytes(this.#argv(row, `${path}/zip`), most)
    if (ran.tooBig) return this.#no('size', asked, `archive ${asked.archive} sent more than ${most} bytes`)
    if (ran.code === 0) return ran.bytes
    const why = /\b410\b/.test(ran.err) ? 'expired' : 'unreadable'
    return this.#no(why, asked, `archive ${asked.archive} could not be downloaded: ${ran.timedOut ? 'it took too long' : ran.err.split('\n')[0]!.slice(0, 200)}`)
  }

  async #look(file: string, zip: Uint8Array) {
    const found = await picturesIn(zip)
    this.#found.delete(file)
    if (found) this.#found.set(file, found.pictures.map((one) => one.entry))
    for (const old of [...this.#found.keys()].slice(0, -FOUND_MOST)) this.#found.delete(old)
    return found
  }

  /** Written beside and moved into place, so a half is never read; then the oldest go, until all fit. */
  async #keep(file: string, zip: Uint8Array): Promise<void> {
    await mkdir(dirname(file), { recursive: true, mode: 0o700 })
    const part = `${file}.${process.pid}.part`
    await writeFile(part, zip, { mode: 0o600 })
    await rename(part, file)
    const { dir, keepBytes = KEEP_BYTES } = this.options
    const names = (await readdir(dir, { recursive: true })).filter((one) => /\.(?:zip|part)$/.test(one))
    const files = await Promise.all(names.map(async (name) => ({ path: join(dir, name), info: await stat(join(dir, name)).catch(() => null) })))
    let total = 0
    for (const { path, info } of files.sort((a, b) => (b.info?.mtimeMs ?? 0) - (a.info?.mtimeMs ?? 0))) {
      if (!info) continue
      if (path.endsWith('.part')) {
        if (Date.now() - info.mtimeMs > PART_MS) await rm(path, { force: true })
        continue
      }
      total += info.size
      if (total > keepBytes && path !== file) {
        total -= info.size
        await rm(path, { force: true })
      }
    }
  }
}
