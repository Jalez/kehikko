import type { TrackerImage, TrackerImageRefusal, TrackerRow } from 'kehikot-module-protocol'

import { shotsDir } from '../base/machineDirs.ts'
import { spawnBytes, type Runner } from '../git/feedback.ts'
import { cliToken, githubHtml } from './cliReads.ts'
import { fetchTrackerImage, glabBytes, shownAddress, type ImageFetch } from './images.ts'
import { Shots } from './shots.ts'

/**
 * The pictures of the items a project's reading holds, fetched with the person's sign-in: those in an item's text
 * (`tracker.image`, `images.ts`) and those its CI took (`tracker.shots` and the two after it, `shots.ts`).
 */

/** How long an archive of CI pictures may take to arrive: under what a module waits (`TRACKER_SHOTS_WITHIN_MS`). */
const DOWNLOAD_MS = 100_000
/** How long a picture of an item's text is answered from memory, how many, and how much of them (as base64). */
const IMAGE_MS = 10 * 60_000
const IMAGES_MOST = 64
const IMAGES_BYTES = 48 * 1024 * 1024

export interface PicturesOptions {
  /** The item as this project's reading holds it. */
  rowOf(root: string, ref: string): TrackerRow | undefined
  /** Tracker reading is off for this project. */
  off(root: string): boolean
  run: Runner
  now(): Date
  log(line: string): void
  /** How a picture is fetched and whose token signs it; real `fetch` and the person's CLIs unless a test says. */
  images?: Partial<ImageFetch>
}

const bytesOf = (image: TrackerImage) => (image.outcome === 'image' ? image.base64.length : 0)

export class Pictures {
  readonly shots: Shots
  #fetch: ImageFetch
  /** Pictures already fetched, by tracker host and address, newest last; bounded by count and bytes. */
  #kept = new Map<string, { image: TrackerImage; at: number }>()

  constructor(private readonly options: PicturesOptions) {
    const { run, images } = options
    this.#fetch = {
      token: images?.token ?? ((tracker, host) => cliToken(run, tracker, host)),
      fetch: images?.fetch ?? ((url, init) => fetch(url, init)),
      gitlabApi: images ? images.gitlabApi : glabBytes,
      githubHtml: images ? images.githubHtml : (host, repo, number) => githubHtml(run, host, repo, number),
    }
    this.shots = new Shots({ ...options, bytes: (argv, limit) => spawnBytes(argv, limit, DOWNLOAD_MS), dir: shotsDir() })
  }

  /**
   * `tracker.image`: one picture from the text of a ref this project's reading holds. A ref the
   * reading does not hold is declined as `host`: it names no tracker to fetch from. Answers for ten
   * minutes from a bounded cache; only an image is cached, so a failure is tried again.
   */
  async image(root: string, ref: string, address: string): Promise<TrackerImage> {
    const { rowOf, off, now, log } = this.options
    const declined = (why: TrackerImageRefusal, said: string): TrackerImage => {
      log(`tracker image: declined (${why}) for ${ref}: ${said}`)
      return { outcome: 'declined', why }
    }
    const row = rowOf(root, ref)
    if (!row) return declined('host', `${shownAddress(address)}: the reading of this project does not hold ${ref}, so there is no tracker to fetch it from`)
    const key = `${row.tracker}|${row.host}|${address}`
    const hit = this.#kept.get(key)
    if (hit && now().getTime() - hit.at < IMAGE_MS) return hit.image
    if (off(root)) return declined('unreadable', `${shownAddress(address)}: tracker reading is off for this project`)
    const { image, said } = await fetchTrackerImage(row, address, this.#fetch)
    if (image.outcome === 'declined') return declined(image.why, said)
    if (image.outcome === 'image') this.#keep(key, image)
    return image
  }

  #keep(key: string, image: TrackerImage): void {
    this.#kept.delete(key)
    this.#kept.set(key, { image, at: this.options.now().getTime() })
    let bytes = 0
    for (const one of this.#kept.values()) bytes += bytesOf(one.image)
    for (const [old, one] of [...this.#kept]) {
      if (this.#kept.size <= IMAGES_MOST && bytes <= IMAGES_BYTES) break
      bytes -= bytesOf(one.image)
      this.#kept.delete(old)
    }
  }
}
