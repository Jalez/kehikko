import { LIMITS, dispositionSchema, mapSpaces, nodeAt, summaryRead, trackerRefreshResult, trackerSourceSchema, type Disposition, type SpaceNode, type TrackerRefreshResult, spaceTreeSchema } from 'kehikot-module-protocol'
import type { TrackerEdit } from '../shared/pageEdits.ts'
import { trackerEditedSchema, trackerListingSchema, type TrackerEdited } from '../shared/trackerSources.ts'
import { z } from 'zod'
import { readSinceSchema, SINCE_SHOWN } from '../shared/trackerAge.ts'
import { baseBranchSchema, epicSchema, listingSchema, projectSchema, type BaseBranch, type BaseBranchSet, type Epics, type Listing, type Located, type Project, type TrackerState } from '../shared/projects.ts'

/** The page's requests about projects, their spaces and what their trackers hold. The shapes are `projects.ts`. */

/** Tell the host the person has been told a project was followed, so it is not said again. */
export async function sayFollowed(id: number): Promise<void> {
  await fetch('/host/projects/followed', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id }),
  }).catch(() => undefined)
}

/**
 * Point a project whose folder is gone at where it went. The host checks that
 * the folder carries the project's own id; `anyway` is the person's second step
 * for a project that never had one, and only when the host offered it.
 */
export async function locateProject(id: number, path: string, anyway = false): Promise<Located> {
  const response = await fetch('/host/projects/locate', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id, path, anyway }),
  })
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: unknown; anyway?: unknown } | null
    return {
      ok: false,
      why: typeof body?.error === 'string' ? body.error : `Kehikot answered with error ${response.status}`,
      anyway: body?.anyway === true,
    }
  }
  return { ok: true, project: z.object({ project: projectSchema }).parse(await response.json()).project }
}

/**
 * Put a project's `.kehikot/` into its history, or take it out again.
 *
 * The whole project comes back, re-read from disk, so a caller replaces its row
 * rather than patching the field it just sent. See the route.
 */
export async function shareProject(id: number, shared: boolean): Promise<Project> {
  const response = await fetch('/host/projects', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id, shared }),
  })
  if (!response.ok) throw new Error(await reason(response))
  return z.object({ project: projectSchema }).parse(await response.json()).project
}

export async function fetchProjects(signal?: AbortSignal): Promise<Project[]> {
  const response = await fetch('/host/projects', { signal, cache: 'no-store' })
  if (!response.ok) throw new Error(await reason(response))
  return z.object({ projects: z.array(projectSchema) }).parse(await response.json()).projects
}

/**
 * Stop holding a folder as a project. Nothing on disk is touched.
 *
 * The count that comes back is how many kehikot went with it — the one thing
 * this does destroy, and the reason the control is armed rather than pressed.
 * See `forgetProject` on the server, and the paragraph there about why erasing
 * `.kehikot/` is deliberately not what this word does now that papers are in it.
 */
export async function forgetProject(id: number): Promise<{ project: Project; canvases: number }> {
  const response = await fetch('/host/projects', {
    method: 'DELETE',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id }),
  })
  if (!response.ok) throw new Error(await reason(response))
  return z.object({ project: projectSchema, canvases: z.number().int() }).parse(await response.json())
}

/** Add a folder as a project. The server decides whether the folder is one. */
export async function addProject(path: string, name?: string): Promise<Project> {
  const response = await fetch('/host/projects', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ path, name }),
  })
  if (!response.ok) throw new Error(await reason(response))
  return z.object({ project: projectSchema }).parse(await response.json()).project
}

/**
 * What is inside one folder.
 *
 * `path` is what the person walked to and is sent back verbatim; the server
 * resolves it, contains it, and refuses it if it leaves the roots. The page
 * never decides where it may look — see the four rules in `server/projects/folders.ts`.
 */
export async function fetchFolders(path: string | null, signal?: AbortSignal): Promise<Listing> {
  const where = path ? `?path=${encodeURIComponent(path)}` : ''
  const response = await fetch(`/host/folders${where}`, { signal, cache: 'no-store' })
  if (!response.ok) throw new Error(await reason(response))
  return z.object({ listing: listingSchema }).parse(await response.json()).listing
}

/** One edit of the project's spaces (`POST /host/spaces`): the server's answer, a refusal included. */
export async function editSpaces(
  project: number,
  edit: object,
): Promise<{ outcome: string; why: string; path: string[] | null; kehikko?: { id: number; key: string; name: string } | null }> {
  const response = await fetch('/host/spaces', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ project, ...edit }),
  })
  if (!response.ok) throw new Error(await reason(response))
  return z
    .object({
      outcome: z.string(),
      why: z.string().default(''),
      path: z.array(z.string()).nullable().default(null),
      /* A new space's own kehikko (`server/projects/newSpaceKehikko.ts`). */
      kehikko: z.object({ id: z.number(), key: z.string(), name: z.string() }).nullable().optional().catch(null),
    })
    .parse(await response.json())
}

export async function fetchEpics(project: number, signal?: AbortSignal): Promise<Epics> {
  const response = await fetch(`/host/epics?project=${project}`, { signal, cache: 'no-store' })
  if (!response.ok) throw new Error(await reason(response))
  const raw: unknown = await response.json()
  const read = z
    .object({ holds: z.boolean(), epics: z.array(epicSchema), spaces: spaceTreeSchema.optional().catch(undefined), unread: z.string().optional().catch(undefined) })
    .parse(raw)
  /* Protocol 2.159.0: each space's summary, which the tree's schema does not carry, read leniently off the same node. */
  const said = (raw as { spaces?: unknown }).spaces
  if (!read.spaces || !Array.isArray(said)) return read
  const spaces = mapSpaces(read.spaces, (node, path, children: SpaceNode[]): SpaceNode => {
    const summary = summaryRead((nodeAt(said as SpaceNode[], path) as { summary?: unknown } | null)?.summary)
    return { id: node.id, name: node.name, ...(summary ? { summary } : {}), children }
  })
  return { ...read, spaces }
}

/**
 * The marks people have put on a project's refs — `context.dispositions`.
 *
 * Parsed with the protocol's own schema, so what reaches the context is what a
 * module is promised. Not cached, for `fetchEpics`' reason: a file somebody can
 * edit by hand is read when the page has a reason to read it, which is a
 * project switch or the server saying a mark changed.
 */
export async function fetchDispositions(project: number, signal?: AbortSignal): Promise<Disposition[]> {
  const response = await fetch(`/host/dispositions?project=${project}`, { signal, cache: 'no-store' })
  if (!response.ok) throw new Error(await reason(response))
  return z
    .object({ dispositions: z.array(dispositionSchema).max(LIMITS.DISPOSITIONS) })
    .parse(await response.json()).dispositions
}

export async function fetchTracker(project: number, signal?: AbortSignal): Promise<TrackerState> {
  const response = await fetch(`/host/tracker?project=${project}`, { signal, cache: 'no-store' })
  if (!response.ok) throw new Error(await reason(response))
  const read = z
    .object({
      at: z.string().datetime({ offset: true }).nullable(),
      /* Protocol 2.185.0: when what the reading holds last changed. Dropped, not fatal, when it does not read. */
      changedAt: z.string().datetime({ offset: true }).nullable().optional().catch(undefined),
      fullAt: z.string().datetime({ offset: true }).nullable().optional(),
      since: z.array(readSinceSchema).max(SINCE_SHOWN).optional(),
      sinceCount: z.number().int().min(0).optional(),
      refreshing: z.boolean(),
      sources: z.array(trackerSourceSchema).max(LIMITS.TRACKER_SOURCES),
      listing: trackerListingSchema.optional(),
    })
    .parse(await response.json())
  return { ...read, project }
}

/** One project's base branch: what is set, origin's default, and the one in force. */
export async function fetchBaseBranch(project: number, signal?: AbortSignal): Promise<BaseBranch> {
  const response = await fetch(`/host/base-branch?project=${project}`, { signal, cache: 'no-store' })
  if (!response.ok) throw new Error(await reason(response))
  return baseBranchSchema.parse(await response.json())
}

/**
 * Set one project's base branch, or with null go back to origin's default.
 * The host checks the branch is on origin first; a refusal is its sentence.
 */
export async function setBaseBranch(project: number, branch: string | null): Promise<BaseBranchSet> {
  const response = await fetch('/host/base-branch', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ project, branch }),
  })
  if (!response.ok) throw new Error(await reason(response))
  const body = z
    .union([
      baseBranchSchema.extend({ ok: z.literal(true), said: z.string() }),
      z.object({ ok: z.literal(false), why: z.string() }),
    ])
    .parse(await response.json())
  if (!body.ok) return body
  return { ok: true, said: body.said, base: { set: body.set, origin: body.origin, branch: body.branch } }
}

/**
 * One edit of the project's tracker sources, or a "Check" of one before it is
 * added. Answered with a sentence, and the sources as they now stand.
 */
export async function editTrackers(project: number, edit: TrackerEdit): Promise<TrackerEdited> {
  const response = await fetch('/host/trackers', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ project, edit }),
  })
  if (!response.ok) throw new Error(await reason(response))
  return trackerEditedSchema.parse(await response.json())
}

/** "Refresh all": read every source of the project again. Answers when the read lands. */
export async function refreshTracker(project: number): Promise<TrackerRefreshResult> {
  const response = await fetch('/host/tracker/refresh', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ project }),
  })
  if (!response.ok) throw new Error(await reason(response))
  return trackerRefreshResult.parse(await response.json())
}

async function reason(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null
  if (body && typeof body.error === 'string') return body.error
  return `Kehikot answered with error ${response.status}`
}
