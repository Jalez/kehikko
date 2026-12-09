import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { QUIET_ENV } from '../base/quietEnv.ts'

/**
 * A release's notes as an installed copy already has them, so what an update
 * brings can be said without asking GitHub.
 *
 * A module keeps one file per release, `notes/<version>.md` (its release
 * workflow refuses to publish without one, and puts that file on the release
 * page). A copy has every file up to the release it is on, on disk; and once
 * its tags are fetched — the update check does that when a tag is new — the
 * file of a newer release is in its git, at that tag. Nothing here goes over
 * the network, and nothing is run in-line.
 *
 * The file holds the bullets only; GitHub's page adds a heading and a line
 * about which Kehikot it works with. What is returned is the file under the
 * same "What's new" heading, which is everything the lines under an update's
 * row are read from (`noteSummaries`). The notes dialog still reads GitHub's
 * page, whole.
 */

const VERSION_TAG = /^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/

/** The file as its release page has it: comments and a leading "What's new" heading dropped, under one heading. */
export function asReleaseBody(text: string): string {
  const bullets = text
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/^\s*#+\s*What.s new\s*\n/i, '')
    .trim()
  return `### What's new\n${bullets}\n`
}

/** Runs `git -C dir …` and gives its output, or null. Made from `Bun.spawn` when not given. */
export type GitOut = (dir: string, args: string[]) => Promise<string | null>

const gitOut: GitOut = async (dir, args) => {
  try {
    const child = Bun.spawn(['git', '-C', dir, ...args], { env: QUIET_ENV, stdout: 'pipe', stderr: 'ignore', stdin: 'ignore', timeout: 5_000 })
    const [out, code] = await Promise.all([new Response(child.stdout).text(), child.exited])
    return code === 0 ? out : null
  } catch {
    return null
  }
}

/** The release body for `tag` from the copy at `dir`, or null when the copy does not have its notes. */
export async function notesInCopy(dir: string, tag: string, git: GitOut = gitOut): Promise<string | null> {
  const version = VERSION_TAG.exec(tag)?.[1]
  if (!version) return null
  const file = join(dir, 'notes', `${version}.md`)
  const onDisk = Bun.file(file)
  if (await onDisk.exists()) {
    const text = await onDisk.text().catch(() => '')
    if (text.trim()) return asReleaseBody(text)
  }
  if (!existsSync(join(dir, '.git'))) return null
  const atTag = await git(dir, ['show', `refs/tags/${tag}:notes/${version}.md`])
  return atTag?.trim() ? asReleaseBody(atTag) : null
}
