import { existsSync } from 'node:fs'

import { nodeAt, spaceIdsSchema } from 'kehikot-module-protocol'
import { z } from 'zod'

import { ownsHeld, type HeldNode } from '../../src/shared/spaceHeld.ts'
import { deletePreviewSaid, purgePreviewSaid, type PreviewKind, type SpacePreview } from '../../src/shared/spaceLifecycle.ts'
import { keyOf } from '../../src/shared/spaces.ts'
import { json, routes, type Desk, type RouteTable } from '../base/routes.ts'
import { epicsIn, readEpics } from './holdings.ts'
import type { Project } from './projects.ts'
import { deletedSpaces, keptTree, type SpaceEdited, type SpaceLifeEdit } from './spaces.ts'

/**
 * Delete as a restorable mark, and what goes with a space (`src/shared/spaceLifecycle.ts` has the words).
 *
 * "Delete space…" marks a space deleted (`editSpaces` remove with confirm): it leaves the tree and the picker and folds
 * under Deleted, keeping its id, its files and its kehikko, and Restore puts it back with one press. Delete permanently
 * is the person's only, from Deleted, after the same preview: the space and its epic files go, and what keeps something
 * of it by path follows. In a project on the tree (protocol 2.136.0) the space's folder goes too, with everything every
 * module filed for it and the spaces under it (`inFolder` in the preview): that is "drop what you filed", for every
 * module at once, with no method. A module still keeping its flat folder from before the tree is named as keeping its
 * files.
 *
 *  - `GET  /host/spaces/deleted?project=` — the deleted spaces, newest first.
 *  - `GET  /host/spaces/preview?project=&path=a/b` — what is filed under a space and its sub-spaces, counted per kind.
 *  - `POST /host/spaces/restore` — `{ project, path }`: a deleted space back (`PAGE_ONLY`).
 *  - `POST /host/spaces/purge` — `{ project, path }`: a deleted space gone for good (`PAGE_ONLY`).
 */

export const SPACE_LIFE_ROUTES = {
  deleted: { method: 'GET', path: '/host/spaces/deleted' },
  preview: { method: 'GET', path: '/host/spaces/preview' },
  restore: { method: 'POST', path: '/host/spaces/restore', pageOnly: true },
  purge: { method: 'POST', path: '/host/spaces/purge', pageOnly: true },
} as const satisfies RouteTable

export interface PreviewDeps {
  /** The live conversations in one space (not under it): `orchestration.liveIn`. */
  liveIn(project: number, space: readonly string[]): readonly { module: string; session: string }[]
  /** The worktrees Kehikot made for the project's spaces (`space_checkouts`). */
  checkouts(project: Project): readonly { space: string | null; folder: string }[]
  /** The modules that keep their own files in the project outside the tree (their flat folder), by name. */
  keepers(project: Project): string[]
  /** Protocol 2.136.0: what each module filed in a space's folder and those under it, by name (`filedUnder`). Absent: none. */
  filed?(project: Project, path: readonly string[]): { name: string; files: number }[]
  /** Every tracker ref an epic names, its parts' and steps' too (`epicRefs` in `trackers/reading.ts`). */
  epicRefs(root: string, slug: string): readonly string[]
}

const isThere = (folder: string): boolean => {
  try {
    return existsSync(folder)
  } catch {
    return false
  }
}

/**
 * What is filed under a space and every space under it (deleted ones too), counted per kind, from the host's own data:
 * the spaces, the tracker items and steps and documents of the epics and parts they hold, the live conversations in
 * them, the worktrees made for them; and the modules keeping their own files. Null for no such space.
 */
export function previewOf(deps: PreviewDeps, project: Project, path: readonly string[], tree: readonly HeldNode[] = keptTree(project.path)): SpacePreview | null {
  const node = nodeAt(tree, path) as HeldNode | null
  if (!node) return null
  const dir = epicsIn(project.path)
  const epics = new Map((dir ? readEpics(dir) : []).map((one) => [one.summary.slug, one]))
  const refs = new Set<string>()
  const documents = new Set<string>()
  const conversations = new Set<string>()
  const owned: { epic: string; part?: string }[] = []
  let spaces = 0
  let steps = 0
  const walk = (ids: string[], one: HeldNode): void => {
    if (ids.length > path.length) spaces += 1
    const key = ownsHeld(tree, ids)
    if (key) owned.push(key)
    for (const live of deps.liveIn(project.id, ids)) conversations.add(`${live.module}\n${live.session}`)
    for (const child of one.children) walk([...ids, child.id], child)
  }
  walk([...path], node)
  const whole = new Set(owned.filter((key) => key.part === undefined).map((key) => key.epic))
  for (const key of owned) {
    const epic = epics.get(key.epic)
    if (!epic) continue
    if (key.part === undefined) {
      for (const ref of deps.epicRefs(project.path, key.epic)) refs.add(ref)
      steps += epic.summary.sizeParts?.steps ?? 0
      for (const part of epic.summary.parts ?? []) for (const doc of [...(part.documents ?? []), ...(part.files ?? [])]) documents.add(doc)
      continue
    }
    const part = epic.summary.parts?.find((one) => one.id === key.part)
    if (!part) continue
    for (const ref of part.refs) refs.add(ref)
    for (const doc of [...(part.documents ?? []), ...(part.files ?? [])]) documents.add(doc)
    /* Its epic's whole count already holds its steps when the epic's space is in what goes. */
    if (!whole.has(key.epic)) steps += part.steps
  }
  const here = keyOf(path)
  const worktrees = deps.checkouts(project).filter((row) => row.space !== null && (row.space === here || row.space.startsWith(`${here}/`)) && isThere(row.folder)).length
  const kinds: PreviewKind[] = [
    { kind: 'spaces', count: spaces },
    { kind: 'tracker items', count: refs.size },
    { kind: 'steps', count: steps },
    { kind: 'documents', count: documents.size },
    { kind: 'conversations', count: conversations.size },
    { kind: 'worktrees', count: worktrees },
  ]
  const inFolder = deps.filed?.(project, path) ?? []
  return { name: node.name || node.id, kinds, keeping: deps.keepers(project), ...(inFolder.length ? { inFolder } : {}) }
}

export interface LifeDeps extends PreviewDeps {
  projectById(id: number): Project | null
  /** The one writer, made and told (the server's `spacesEdited` for these two). */
  edited(project: Project, edit: SpaceLifeEdit): SpaceEdited
}

const asked = z.object({ project: z.number().int().positive(), path: spaceIdsSchema }).strict()

export function spaceLifeDesk(deps: LifeDeps): Desk {
  const projectOf = (url: URL): Project | null => {
    const id = Number(url.searchParams.get('project') ?? '')
    return Number.isInteger(id) && id > 0 ? deps.projectById(id) : null
  }
  const write = async (request: Request, make: (path: string[]) => SpaceLifeEdit): Promise<Response> => {
    const got = asked.safeParse(await request.json().catch(() => null))
    if (!got.success) return json({ error: 'Name one project and the path of one of its deleted spaces.' }, 400)
    const project = deps.projectById(got.data.project)
    if (!project) return json({ error: 'There is no project with that id.' }, 404)
    return json(deps.edited(project, make(got.data.path)))
  }
  return routes(SPACE_LIFE_ROUTES, {
    deleted: (_request, url) => {
      const project = projectOf(url)
      if (!project) return json({ error: 'Which project: ?project=<id>.' }, 400)
      return json({ deleted: deletedSpaces(project.path) })
    },
    preview: (_request, url) => {
      const project = projectOf(url)
      if (!project) return json({ error: 'Which project: ?project=<id>.' }, 400)
      const path = (url.searchParams.get('path') ?? '').split('/').filter(Boolean)
      const parsed = spaceIdsSchema.safeParse(path)
      const preview = parsed.success && path.length ? previewOf(deps, project, parsed.data) : null
      if (!preview) return json({ error: 'There is no such space in this project.' }, 404)
      return json({ preview, delete: deletePreviewSaid(preview), purge: purgePreviewSaid(preview) })
    },
    restore: (request) => write(request, (path) => ({ restore: { path } })),
    purge: (request) => write(request, (path) => ({ purge: { path } })),
  })
}
