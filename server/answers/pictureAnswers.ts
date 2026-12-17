import type { TrackerImage } from 'kehikot-module-protocol'

import type { Shots } from '../trackers/shots.ts'

/**
 * The calls answered with pictures a tracker holds: `tracker.image` (protocol 2.101.0), and `tracker.shots`,
 * `.shotsOpen` and `.shot` (2.191.0). Fetched with the person's sign-in, which only this process holds, so `answerCall`
 * waits for them. What cannot be fetched is declined in the protocol's own words, never an error.
 */

const PICTURES = ['tracker.image', 'tracker.shots', 'tracker.shotsOpen', 'tracker.shot'] as const
export type PictureMethod = (typeof PICTURES)[number]
export const isPictureMethod = (method: string): method is PictureMethod => (PICTURES as readonly string[]).includes(method)

/** What fetches them. Absent in a test's stand-in. */
export interface PictureDoor {
  /** One picture of an item's text. */
  image?(root: string, ref: string, url: string): Promise<TrackerImage>
  /** The pictures a change's CI took. */
  shots?: Pick<Shots, 'list' | 'open' | 'one'>
}

type Open = Parameters<Shots['open']>[1]
type One = Parameters<Shots['one']>[1]

/** The answer to a call whose grant and params were checked already, or why this host has none. */
export async function pictureAnswer(method: PictureMethod, asked: unknown, root: string | null, door: PictureDoor | null): Promise<object | string> {
  const { image, shots } = { image: door?.image?.bind(door), shots: door?.shots }
  if (method === 'tracker.image' ? !image : !shots) return 'This host was not given a tracker reading to fetch a picture through.'
  if (!root) return { outcome: 'declined', why: 'host' }
  if (method === 'tracker.image') {
    const { ref, url } = asked as { ref: string; url: string }
    return image!(root, ref, url)
  }
  if (method === 'tracker.shots') return shots!.list(root, asked as Open)
  return method === 'tracker.shotsOpen' ? shots!.open(root, asked as Open) : shots!.one(root, asked as One)
}
