import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { emptySpaceLinks, linkKey, normalLink, spaceLinksFileSchema, type SpaceLink, type SpaceLinksFile } from 'kehikot-module-protocol'

import { hostPath } from '../base/hostData.ts'
import { makeUnderRoot, projectWritable, refusedSaid } from '../base/projectRoot.ts'
import type { SpaceChange } from './spaceChanges.ts'

/**
 * A project's links between spaces (protocol 2.121.0, `space-links.ts`): `.kehikot/host/space-links.json`,
 * committed with the project like `spaces.json`, because it says how the project's work is arranged.
 *
 * ## The one writer
 *
 * `editSpaceLinks` is the only function that writes the file, and `followSpaceLinks` the only other one, for a
 * space that moved or was removed (`spaceChanged`). The door's `link_spaces`, the page's Take back and Keep and
 * nothing else reach them; a test reads the source to hold that (`space-links-store.test.ts`). An agent never
 * writes it by hand.
 *
 * ## A file that will not read
 *
 * One that is not JSON, or not this version's shape, leaves the links OFF: the map shows none and says why, and
 * nothing here writes over it, neither an edit nor a space's move. Only a person fixing or removing the file
 * brings them back. One link that does not read costs only itself (`spaceLinksFileSchema`), and is dropped at the
 * next write — the price of keeping the rest.
 */

export const SPACE_LINKS_FILE = 'space-links.json'

export type LinksRead =
  | { ok: true; file: SpaceLinksFile; exists: boolean }
  | { ok: false; why: string }

/** The words for a file that will not read. */
export const UNREADABLE_SAID = `.kehikot/host/${SPACE_LINKS_FILE} does not read, so the links between spaces are off and it is left as it is. Fix it or remove it.`

/** The project's links as the file says them; no file is no links. Never throws. */
export function readSpaceLinks(root: string | null | undefined): LinksRead {
  const path = root ? hostPath(root, SPACE_LINKS_FILE) : null
  if (!path || !existsSync(path)) return { ok: true, file: emptySpaceLinks(), exists: false }
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return { ok: false, why: UNREADABLE_SAID }
  }
  const read = spaceLinksFileSchema.safeParse(raw)
  return read.success ? { ok: true, file: read.data, exists: true } : { ok: false, why: UNREADABLE_SAID }
}

/** Write beside and rename, so a reader never finds half. Throws on failure. */
function writeLinks(root: string, file: SpaceLinksFile): void {
  const path = hostPath(root, SPACE_LINKS_FILE)
  if (!path) throw new Error('There is no project.')
  if (!existsSync(dirname(path)) && !makeUnderRoot(root, dirname(path))) throw new Error(refusedSaid(root))
  const beside = `${path}.tmp-${process.pid}`
  try {
    writeFileSync(beside, `${JSON.stringify(file, null, 2)}\n`, 'utf8')
    renameSync(beside, path)
  } catch (error) {
    try {
      unlinkSync(beside)
    } catch {
      /* Never made. */
    }
    throw error
  }
}

/** One edit: a link added, one taken away by its key, or one kept as the person's (its `by` cleared). */
export type LinkEdit = { add: SpaceLink } | { remove: string } | { keep: string }

export type LinksEdited =
  | { outcome: 'changed' | 'unchanged'; links: SpaceLink[]; link: SpaceLink | null }
  | { outcome: 'declined'; why: string }

/**
 * THE writer. One edit per call; the whole file kept, its other keys too; no change, no write. Whether a link
 * may be made is asked before (`linkRefusal`); this only refuses a project it cannot write and a file that will
 * not read.
 */
export function editSpaceLinks(root: string, edit: LinkEdit): LinksEdited {
  if (!projectWritable(root)) return { outcome: 'declined', why: `${refusedSaid(root)} No link was changed.` }
  const read = readSpaceLinks(root)
  if (!read.ok) return { outcome: 'declined', why: read.why }
  const links = [...read.file.links]
  let link: SpaceLink | null = null
  if ('add' in edit) {
    link = normalLink(edit.add)
    if (links.some((one) => linkKey(one) === linkKey(link!))) return { outcome: 'unchanged', links, link }
    links.push(link)
  } else {
    const at = links.findIndex((one) => linkKey(one) === ('remove' in edit ? edit.remove : edit.keep))
    if (at < 0) return { outcome: 'unchanged', links, link: null }
    link = links[at]!
    if ('remove' in edit) links.splice(at, 1)
    else {
      if (!link.by) return { outcome: 'unchanged', links, link }
      const { by: _gone, ...kept } = link
      link = kept
      links[at] = kept
    }
  }
  try {
    writeLinks(root, { ...read.file, links })
  } catch (error) {
    return { outcome: 'declined', why: `The links could not be written: ${(error as Error).message}` }
  }
  return { outcome: 'changed', links, link }
}

const within = (path: readonly string[], above: readonly string[]): boolean => above.length <= path.length && above.every((id, at) => path[at] === id)

/**
 * A space's edit, followed: a move rewrites every path under it, a removal drops the links at either end in it.
 * Nothing when nothing changes; nothing at all when the file will not read. Answers the keys that went
 * (`removed`) and the keys rewritten (`moved`, old → new), for the marks to follow.
 */
export function followSpaceLinks(root: string, change: SpaceChange): { removed: string[]; moved: [string, string][] } {
  const none = { removed: [], moved: [] as [string, string][] }
  const read = readSpaceLinks(root)
  if (!read.ok || !read.exists) return none
  const removed: string[] = []
  const moved: [string, string][] = []
  const kept: SpaceLink[] = []
  for (const link of read.file.links) {
    if ('removed' in change) {
      if (within(link.from, change.removed) || within(link.to, change.removed)) removed.push(linkKey(link))
      else kept.push(link)
      continue
    }
    const { from, to } = change.moved
    const move = (path: string[]): string[] => (within(path, from) ? [...to, ...path.slice(from.length)] : path)
    const next = normalLink({ ...link, from: move(link.from), to: move(link.to) })
    if (linkKey(next) !== linkKey(link)) moved.push([linkKey(link), linkKey(next)])
    kept.push(next)
  }
  if (!removed.length && !moved.length) return none
  /* A move that makes two links one, or a link to itself or its own ancestor, keeps the first and drops the rest. */
  const seen = new Set<string>()
  const links = kept.filter((one) => {
    const key = linkKey(one)
    const nested = within(one.from, one.to) || within(one.to, one.from)
    if (seen.has(key) || nested) {
      removed.push(key)
      return false
    }
    seen.add(key)
    return true
  })
  try {
    writeLinks(root, { ...read.file, links })
  } catch (error) {
    console.warn(`kehikko: the links between spaces of ${root} could not follow a change: ${(error as Error).message}`)
    return none
  }
  return { removed, moved }
}
