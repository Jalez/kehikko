import { existsSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { emptySpaceLinks, linkKey, normalLink, spaceLinksFileSchema, type SpaceLink, type SpaceLinksFile } from 'kehikot-module-protocol'

import { hostPath } from '../base/hostData.ts'
import { spaceStore } from '../base/spaceStore.ts'
import { SPACE_LINKS_FILE } from '../base/treeReading.ts'
import { makeUnderRoot, projectWritable, refusedSaid } from '../base/projectRoot.ts'
import type { SpaceChange } from './spaceChanges.ts'

/**
 * A project's links between spaces (protocol 2.121.0, `space-links.ts`): `.kehikot/host/space-links.json`,
 * committed with the project like `spaces.json`, because it says how the project's work is arranged.
 *
 * ## The one writer
 *
 * `editSpaceLinks` is the only function that writes the file, and `followSpaceLinks` the only other one, for a
 * space that moved or was removed (`spaceChanged`). The protocol's `spaces.link` (`answers/spaceMap.ts`: a module's page for
 * the person, a module's server for an agent's conversation) and nothing else reaches them; a test reads the source to hold that (`space-links-store.test.ts`). An agent never
 * writes it by hand.
 *
 * ## A file that will not read
 *
 * One that is not JSON, or not this version's shape, leaves the links OFF: the map shows none and says why, and
 * nothing here writes over it, neither an edit nor a space's move. Only a person fixing or removing the file
 * brings them back. One link that does not read costs only itself (`spaceLinksFileSchema`), and is dropped at the
 * next write — the price of keeping the rest.
 */

export { SPACE_LINKS_FILE }

export type LinksRead =
  | { ok: true; file: SpaceLinksFile; exists: boolean }
  | { ok: false; why: string }

/** The words for a file that will not read. */
export const UNREADABLE_SAID = `.kehikot/host/${SPACE_LINKS_FILE} does not read, so the links between spaces are off and it is left as it is. Fix it or remove it.`

/**
 * The project's links as the file says them; no file is no links. Never throws. Read once per version of the project
 * (`spaceStore.ts`: the writer below says what it wrote, and the watch of `.kehikot/` hears a hand edit); the caller's
 * own copy.
 */
export function readSpaceLinks(root: string | null | undefined): LinksRead {
  return structuredClone(readSpaceLinksView(root))
}

/**
 * The same read, shared by every reader of this version of the project: for a reader that only looks. Never change
 * what this returns; `readSpaceLinks` is the caller's own copy. The orchestrator's view and the spaces' states read
 * the links on every request, and a copy each was a tenth of the host's time on a big project (#611).
 */
export function readSpaceLinksView(root: string | null | undefined): Readonly<LinksRead> {
  return root ? spaceStore.derive(root, 'links', () => readLinksFile(root)) : readLinksFile(null)
}

function readLinksFile(root: string | null): LinksRead {
  /* The store keeps the file (one of its flat files): read from there inside its `derive`, never off the disk. */
  const text = root ? (spaceStore.textAt(hostPath(root, SPACE_LINKS_FILE)!)?.text ?? null) : null
  if (text === null) return { ok: true, file: emptySpaceLinks(), exists: false }
  let raw: unknown
  try {
    raw = JSON.parse(text)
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
    const text = `${JSON.stringify(file, null, 2)}\n`
    writeFileSync(beside, text, 'utf8')
    renameSync(beside, path)
    spaceStore.wrote(path, text)
  } catch (error) {
    try {
      unlinkSync(beside)
    } catch {
      /* Never made. */
    }
    throw error
  }
}

/**
 * Stacked starts (host slice H2): the blocks links marked "start on an unmerged branch", by their keys, in the file's
 * own `stacked` list beside `links` — kept with the links, committed with them, and off by default. A host from before
 * this keeps the list as it is (the file's other keys are kept whole) and starts nothing stacked. A key that names no
 * blocks link of the file counts for nothing and is dropped at the next write.
 */
export function stackedOf(file: SpaceLinksFile): Set<string> {
  const raw = (file as Record<string, unknown>).stacked
  const keys = new Set(Array.isArray(raw) ? raw.filter((one): one is string => typeof one === 'string') : [])
  return new Set(file.links.filter((one) => one.kind === 'blocks' && keys.has(linkKey(one))).map((one) => linkKey(one)))
}

/** The file with its stacked list as given, only for blocks links it has: none, and the key goes. */
function withStacked(file: SpaceLinksFile, links: SpaceLink[], stacked: ReadonlySet<string>): SpaceLinksFile {
  const { stacked: _was, ...rest } = file as SpaceLinksFile & { stacked?: unknown }
  const kept = links.filter((one) => one.kind === 'blocks' && stacked.has(linkKey(one))).map((one) => linkKey(one))
  return { ...rest, links, ...(kept.length ? { stacked: kept } : {}) } as SpaceLinksFile
}

/** One edit: a link added, one taken away by its key, one kept as the person's (its `by` cleared), or a blocks link's stacked mark set. */
export type LinkEdit = { add: SpaceLink; stacked?: boolean } | { remove: string } | { keep: string } | { stack: string; on: boolean }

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
  const stacked = stackedOf(read.file)
  let link: SpaceLink | null = null
  if ('stack' in edit) {
    link = links.find((one) => linkKey(one) === edit.stack) ?? null
    if (!link || link.kind !== 'blocks' || stacked.has(edit.stack) === edit.on) return { outcome: 'unchanged', links, link }
    if (edit.on) stacked.add(edit.stack)
    else stacked.delete(edit.stack)
  } else if ('add' in edit) {
    link = normalLink(edit.add)
    const key = linkKey(link)
    const had = links.some((one) => linkKey(one) === key)
    if (had && (edit.stacked === undefined || link.kind !== 'blocks' || stacked.has(key) === edit.stacked)) return { outcome: 'unchanged', links, link }
    if (!had) links.push(link)
    if (edit.stacked === true && link.kind === 'blocks') stacked.add(key)
    else if (edit.stacked === false) stacked.delete(key)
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
    writeLinks(root, withStacked(read.file, links, stacked))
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
  /* A stacked mark follows its link's move, and goes with it. */
  const stacked = stackedOf(read.file)
  for (const [was, now] of moved) if (stacked.delete(was)) stacked.add(now)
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
    writeLinks(root, withStacked(read.file, links, stacked))
  } catch (error) {
    console.warn(`kehikko: the links between spaces of ${root} could not follow a change: ${(error as Error).message}`)
    return none
  }
  return { removed, moved }
}
