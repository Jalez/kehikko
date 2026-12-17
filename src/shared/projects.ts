import { LIMITS, PROJECT_ID, type TrackerSource, type SpaceNode } from 'kehikot-module-protocol'
import { partSchema } from './parts.ts'
import type { ReadSince } from './trackerAge.ts'
import type { TrackerListing } from './trackerSources.ts'
import { z } from 'zod'

/**
 * The page's side of the projects, the folder browser, and one project's epics.
 *
 * The shapes are declared here rather than imported from `server/projects/projects.ts`,
 * for the reason `canvases.ts` and `registry.ts` both give: the page and the
 * server are two programs that share a repository, what crosses between them is
 * JSON, and typing that JSON as the server's own interface lets a change on one
 * side become a wrong belief on the other with nothing failing in between.
 */

export const projectSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  /** Absolute, and what the filesystem resolved it to. This is what modules are told. */
  path: z.string(),
  /**
   * Whether this project brings its own `.kehikot/host/epics`.
   *
   * The field the header depends on. A project with no epics directory and a
   * project whose epics directory is empty both produce an empty list, and only
   * one of them should make the picker say there are none to pick — an empty
   * dropdown and a project that has none look identical otherwise, and the
   * first looks broken.
   */
  epics: z.boolean(),
  /**
   * Whether this folder has a git history at all.
   *
   * What decides between a checkbox and a sentence. A project that is not a
   * repository has nothing to keep out of a history, and a disabled control
   * with no explanation is worse than a line of prose saying why.
   */
  git: z.boolean(),
  /**
   * Whether this project's `.kehikot/` goes into its history rather than being
   * ignored.
   *
   * Read from the project's own `.gitignore` on every list, never stored — see
   * `sharesKehikot` in `server/projects/projects.ts`. The file is the truth, because it
   * is a file the person can edit themselves.
   */
  shared: z.boolean(),
  /**
   * Whether the folder is gone — moved, renamed or deleted since it was added.
   * The page shows it as such and opens no canvas on it; the host writes nothing
   * under it. Absent from an older host, which never said; absent is not missing.
   */
  missing: z.boolean().optional(),
  /**
   * The project's permanent id (protocol 2.1.0), kept in its own
   * `.kehikot/project.json`: what `context.projectId` and a pick carry. Null for
   * a project the host has not met in its folder yet; absent from an older host.
   */
  uid: z.string().nullable().optional(),
  /**
   * Where the folder was before the host followed it to `path` by itself — a
   * rename or a move it found through the folder's bookmark — until the page
   * has said so once. Null otherwise; absent from an older host.
   */
  followed: z.string().nullable().optional(),
  /**
   * The person's home folder — what a fresh host opens before anybody has
   * picked a project. Absent otherwise, and from an older host.
   */
  home: z.boolean().optional(),
  /**
   * The branch agents start their work from and updates are pulled from: the
   * one the project's settings name, else origin's default. Null when neither
   * says; absent from an older host.
   */
  baseBranch: z.string().nullable().optional(),
  /**
   * Protocol 2.136.0: `'tree'` once the project's `.kehikot/` mirrors the tree of spaces
   * (`server/base/hostTree.ts`); absent before, and from an older host. Told to modules as `context.storage`.
   */
  storage: z.literal('tree').optional().catch(undefined),
})
export type Project = z.infer<typeof projectSchema>

/**
 * The one sentence said about a project the host followed to where its folder
 * went: "<name> was moved to <path>." Null for a project it did not follow.
 */
export function followedSaid(project: Pick<Project, 'name' | 'path' | 'followed'>): string | null {
  return project.followed ? `${project.name} was moved to ${project.path}. Kehikot followed it.` : null
}

/**
 * A project as `projects.pick` hands it to a module: its path and name, and its
 * permanent `id` (2.1.0) when the host has one the protocol takes.
 */
export function pickedFrom(project: Pick<Project, 'path' | 'name' | 'uid'>): { path: string; name: string; id?: string } {
  const id = typeof project.uid === 'string' && PROJECT_ID.test(project.uid) ? project.uid : undefined
  return { path: project.path, name: project.name, ...(id ? { id } : {}) }
}

/** What became of a "Locate…": the project, found, or the host's sentence and whether it offers "anyway". */
export type Located = { ok: true; project: Project } | { ok: false; why: string; anyway: boolean }

const entrySchema = z.object({
  name: z.string(),
  path: z.string(),
  git: z.boolean(),
  worktree: z.boolean(),
  epics: z.boolean(),
})
export type Entry = z.infer<typeof entrySchema>

export const listingSchema = z.object({
  path: z.string(),
  parent: z.string().nullable(),
  entries: z.array(entrySchema),
  more: z.number().int(),
})
export type Listing = z.infer<typeof listingSchema>

/** One epic, as much of it as a picker needs. The spine the host reads off disk. */
export const epicSchema = z.object({
  slug: z.string(),
  title: z.string().optional(),
  project: z.string().optional(),
  lede: z.string().optional(),
  size: z.number().optional(),
  /* What `size` adds up, present exactly when it is. `catch` so that an odd
     value costs the tooltip and not the list. */
  sizeParts: z
    .object({ parts: z.number(), steps: z.number(), exists: z.number(), open: z.number() })
    .optional()
    .catch(undefined),
  /* The parts the epic is divided into. Empty for an epic with none and for a
     server from before parts were read — both mean there is nothing to focus
     on, and the picker is not drawn. `catch` rather than a refusal: parts that
     will not read must not cost the page its list of epics. */
  parts: z.array(partSchema).max(LIMITS.PARTS).catch([]).default([]),
})
export type Epic = z.infer<typeof epicSchema>

export interface Epics {
  /** Whether the project has a `.kehikot/host/epics` at all. See `projectSchema.epics`. */
  holds: boolean
  epics: Epic[]
  /**
   * The project's tree of spaces (protocol 2.89.0): the epics and their parts as its top two levels,
   * and every space deeper. `[]` from a server before spaces, which the picker then builds from `epics`
   * (`treeOf`).
   */
  spaces?: SpaceNode[]
  /** The sentence for a `spaces.json` that will not read (`server/projects/spacesFile.ts`): then there is no tree to show. */
  unread?: string
}

/**
 * The tree the picker shows: the server's, or one built from the epics for a server before spaces. None when the
 * server said its file will not read: not the tree the epics alone would make.
 */
export function treeOf(held: Epics | null): SpaceNode[] {
  if (!held || held.unread) return []
  if (held.spaces && held.spaces.length) return held.spaces
  return held.epics.map((epic) => ({
    id: epic.slug,
    name: epic.title ?? epic.slug,
    children: epic.parts.map((part) => ({ id: part.id, name: part.heading || part.id, children: [] })),
  }))
}

/**
 * The open project's tracker reading, as the bar shows it: `context.tracker`'s
 * two facts and how each source fared. Asking counts as somebody looking — the
 * server starts the project's first read on it, and keeps its schedule going.
 */
export interface TrackerState {
  at: string | null
  /** When what the reading holds last changed (protocol 2.185.0): what modules re-ask on. Absent from a host that does not say. */
  changedAt?: string | null
  /** When the project was last read whole; the strip's age (`trackerAge.ts`). Absent from a host that does not say. */
  fullAt?: string | null
  /** Items read after that whole read, newest first, at most `SINCE_SHOWN`; `sinceCount` counts them all. */
  since?: ReadSince[]
  sinceCount?: number
  refreshing: boolean
  sources: TrackerSource[]
  /** Which project this is, for the panel's edits. Absent until the first read of it. */
  project?: number
  /** The sources as a person is told them (`trackerSources.ts`). Absent from a host that does not say. */
  listing?: TrackerListing
}

/** What a base branch is, in the one sentence Settings says. */
export const BASE_BRANCH_SAID = 'The branch agents start their work from and updates are pulled from.'

export const baseBranchSchema = z.object({
  /** What the project's settings name, or null: origin's default is in force. */
  set: z.string().nullable(),
  /** Origin's default branch, or null when the project's git cannot say. */
  origin: z.string().nullable(),
  /** The one in force. */
  branch: z.string().nullable(),
})
export type BaseBranch = z.infer<typeof baseBranchSchema>

export type BaseBranchSet = { ok: true; said: string; base: BaseBranch } | { ok: false; why: string }

/** Which project this browser had open, for the reason the open kehikko is local. */
export const OPEN_PROJECT_KEY = 'kehikot.frame.project.v1'

/**
 * Which project was open, remembered per browser rather than per person.
 *
 * The same decision `readOpen` makes about the kehikko and for the same reason:
 * two windows on two screens showing two projects is a reasonable thing to do,
 * and a server that stored "the current project" would make them fight over it.
 */
export function readOpenProject(storage: Pick<Storage, 'getItem'>): number | null {
  try {
    const raw = storage.getItem(OPEN_PROJECT_KEY)
    if (raw === null) return null
    const id = Number(raw)
    return Number.isInteger(id) && id > 0 ? id : null
  } catch {
    return null
  }
}

export function writeOpenProject(storage: Pick<Storage, 'setItem'>, id: number): void {
  try {
    storage.setItem(OPEN_PROJECT_KEY, String(id))
  } catch {
    /* Private browsing, or storage refused. It opens on the first project next
       time, which is a smaller loss than an exception in a click handler. */
  }
}

/**
 * Which project to open, given what is stored and what exists.
 *
 * A remembered project that has since been removed falls back to the first.
 * Null only when there are none at all, which is a state the header has to be
 * able to draw — `adopt()` seeds one at startup, and a seed that could not be
 * added is a host that starts anyway rather than one that refuses to serve.
 */
export function chooseProject(projects: readonly Project[], remembered: number | null): number | null {
  if (remembered !== null && projects.some((project) => project.id === remembered)) return remembered
  return projects[0]?.id ?? null
}

/**
 * The tooltip and label for an epic's number: only the non-zero parts, in
 * words. An epic with no parts yet says so first, because its number is then
 * its steps and not the count the parts menu shows.
 */
export function sizeWords(parts: { parts: number; steps: number; exists: number; open: number }): string {
  const said: string[] = []
  if (parts.parts) said.push(`${parts.parts} ${parts.parts === 1 ? 'part' : 'parts'}`)
  else said.push('no parts yet')
  if (parts.steps) said.push(`${parts.steps} ${parts.steps === 1 ? 'step' : 'steps'}`)
  if (parts.exists) said.push(`${parts.exists} already in place`)
  if (parts.open) said.push(`${parts.open} open ${parts.open === 1 ? 'question' : 'questions'}`)
  return said.join(' · ')
}
